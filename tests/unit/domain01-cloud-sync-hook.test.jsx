import { test, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const { client } = vi.hoisted(() => ({ client: { rpc: vi.fn(), from: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() } }));
vi.mock('../../src/services/supabaseClient.js', () => ({ supabase: client }));
import { useCloudSync } from '../../src/features/sync/useCloudSync.js';

const userId = '00000000-0000-4000-8000-000000000001';
const hid = '00000000-0000-4000-8000-000000000002';
const category = { id: 'cat:1', kind: 'cat', seq: 1, data: { id: 'cat:1', name: 'Fictional category' } };
const batch = { id: 'batch:1', kind: 'cooked_batch', seq: 2, data: { id: 'batch:1', medium: 2 } };
const stock = { id: 'stock:1', kind: 'stock', seq: 2, data: { id: 'stock:1', closed: 3 } };
const KINDS = { categories: 'cat', stock: 'stock', cookedBatches: 'cooked_batch' };
const KEY_BY_KIND = Object.fromEntries(Object.entries(KINDS).map(([key, kind]) => [kind, key]));
const emptyData = () => ({ categories: [], stock: [], cookedBatches: [] });
const fromRows = rows => {
  const data = emptyData();
  for (const row of rows) data[KEY_BY_KIND[row.kind]].push(row.data);
  return data;
};

function fixture(version, initialRows) {
  vi.clearAllMocks();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fictional.example');
  let domainVersion = version;
  let rows = initialRows;
  let onChange;
  let onStatus;
  const channel = {
    on: vi.fn((_, filter, callback) => {
      if (filter.event === '*') onChange = callback;
      return channel;
    }),
    subscribe: vi.fn(callback => { onStatus = callback; callback('SUBSCRIBED'); return channel; })
  };
  client.channel.mockReturnValue(channel);
  client.rpc.mockImplementation(async () => ({ data: { householdId: hid, domainVersion }, error: null }));
  const write = vi.fn(async () => ({ error: null }));
  client.from.mockImplementation(table => {
    expect(table).toBe('household_items');
    let cursor = null;
    const query = {
      select: () => query, eq: () => query, limit: () => query,
      gt: (_, value) => { cursor = value; return query; },
      order: async () => ({ data: cursor === null ? rows : [], error: null }),
      upsert: write
    };
    return query;
  });
  const dataRef = { current: emptyData() };
  const cacheKeyRef = { current: null };
  const commit = vi.fn(next => { dataRef.current = next; });
  const props = {
    activeUserRef: { current: userId }, sessionEpochRef: { current: 1 },
    isCurrentSession: (user, epoch) => user === userId && epoch === 1,
    cacheKeyRef, dataRef, adjustmentReadRef: { current: null }, resetHouseholdUi: vi.fn(),
    setMessage: vi.fn(), commit, normalize: value => value, emptyData, defaultCategories: () => [category.data],
    toRows: vi.fn(), fromRows, KINDS, KEY_BY_KIND, CLIENT_ID: 'fictional-client', versionedReadsEnabled: true
  };
  return {
    props, write, commit, cacheKeyRef,
    disconnect() { onStatus('CLOSED'); },
    cutover() {
      domainVersion = 2;
      rows = [category, batch];
      onChange({ eventType: 'INSERT', new: { ...batch, household_id: hid } });
    }
  };
}

test('v2 startup does not import historical rows or seed default categories', async () => {
  const f = fixture(2, []);
  const { result, unmount } = renderHook(() => useCloudSync(f.props));
  try {
    await act(async () => { await result.current.loadCloud(hid, userId); });
    expect(result.current.getVersionedSnapshot()).toEqual({ domainVersion: 2, rows: [] });
    expect(result.current.versionedView).toMatchObject({ householdId: hid, userId, snapshot: { domainVersion: 2, rows: [] } });
    expect(result.current.versionedView.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result.current.cloudReady).toBe(false);
    expect(f.cacheKeyRef.current).toBeNull();
    expect(f.props.toRows).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(client.from.mock.calls.every(([table]) => table === 'household_items')).toBe(true);
  } finally {
    act(() => result.current.removeRealtimeChannel());
    unmount();
    vi.unstubAllEnvs();
  }
});

test('a Realtime cutover disables legacy writes and stages a complete v2 snapshot', async () => {
  const f = fixture(1, [category, stock]);
  const { result, unmount } = renderHook(() => useCloudSync(f.props));
  try {
    await act(async () => { await result.current.loadCloud(hid, userId); });
    expect(result.current.cloudReady).toBe(true);
    expect(result.current.versionedView).toBeNull();
    expect(f.props.dataRef.current.stock).toEqual([stock.data]);
    act(() => f.cutover());
    await waitFor(() => expect(result.current.versionedView?.snapshot).toEqual({ domainVersion: 2, rows: [category, batch] }));
    expect(result.current.getVersionedSnapshot()).toEqual({ domainVersion: 2, rows: [category, batch] });
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.versionedView).toMatchObject({ householdId: hid, userId, snapshot: { domainVersion: 2, rows: [category, batch] } });
    expect(f.cacheKeyRef.current).toBeNull();
    expect(f.props.dataRef.current.cookedBatches).toEqual([]);
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    act(() => result.current.removeRealtimeChannel());
    unmount();
    vi.unstubAllEnvs();
  }
});


test('disconnect hides a known v2 snapshot instead of showing stale legacy controls', async () => {
  const f = fixture(2, [category, batch]);
  const { result, unmount } = renderHook(() => useCloudSync(f.props));
  try {
    await act(async () => { await result.current.loadCloud(hid, userId); });
    expect(result.current.versionedView?.snapshot?.rows).toEqual([category, batch]);
    act(() => f.disconnect());
    expect(result.current.versionedView).toMatchObject({ householdId: hid, userId, snapshot: null });
    expect(result.current.getVersionedSnapshot()).toBeNull();
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.offlineReady).toBe(false);
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    act(() => result.current.removeRealtimeChannel());
    unmount();
    vi.unstubAllEnvs();
  }
});

test('v2 reconciliation has a separate scoped revision and cannot publish after disconnect', async () => {
  const f = fixture(2, []);
  const { result, unmount } = renderHook(() => useCloudSync(f.props));
  try {
    await act(async () => { await result.current.loadCloud(hid, userId); });
    const scope = result.current.captureScope();
    expect(Number.isSafeInteger(result.current.getVersionedRevision(scope))).toBe(true);
    expect(result.current.getRealtimeRevision()).toBeNull();
    expect(result.current.getVersionedRevision({ ...scope, epoch: 2 })).toBeNull();
    act(() => { expect(result.current.commitVersionedSnapshot(scope, { domainVersion: 2, rows: [category] })).toBe(true); });
    expect(result.current.getVersionedSnapshot().rows).toEqual([category]);
    expect(result.current.cloudReady).toBe(false);
    expect(f.cacheKeyRef.current).toBeNull();
    act(() => f.disconnect());
    expect(result.current.getVersionedRevision(scope)).toBeNull();
    expect(result.current.commitVersionedSnapshot(scope, { domainVersion: 2, rows: [category] })).toBe(false);
  } finally {
    act(() => result.current.removeRealtimeChannel());
    unmount();
    vi.unstubAllEnvs();
  }
});
