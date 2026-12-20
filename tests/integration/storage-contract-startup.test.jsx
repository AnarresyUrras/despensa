import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useCloudSync } from '../../src/features/sync/useCloudSync.js';
import { defaultCategories, emptyData, fromRows, KINDS, KEY_BY_KIND, normalize, toRows } from '../../src/domain/householdData.js';
import { getHouseholdCacheKey } from '../../src/services/localCache.js';

const { client } = vi.hoisted(() => ({ client: { rpc: vi.fn(), from: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() } }));
vi.mock('../../src/services/supabaseClient.js', () => ({ supabase: client }));
const householdId = 'fictional-household';
const userId = 'fictional-user';
const key = getHouseholdCacheKey(userId, householdId);
const ready = { data: { version: 1, writesPaused: false }, error: null };
const paused = { data: { version: 1, writesPaused: true }, error: null };
const upgraded = { data: { version: 2, writesPaused: false }, error: null };
const categories = defaultCategories();
const otherHousehold = 'other-fictional-household';
const loc = 'loc-11111111-1111-4111-8111-111111111111';
const product = 'product-22222222-2222-4222-8222-222222222222';
const v2Rows = [
  { id: loc, kind: 'location', data: { id: loc, type: 'cabinet', number: 2, customName: null }, seq: 1 },
  { id: product, kind: 'product', data: { id: product, name: 'Fictional beans', ean: '',
    categoryId: null, defaultLocationId: loc, stockUnit: 'cans', packSize: 400, packUnit: 'g' }, seq: 2 },
  { id: 'stock-v2', kind: 'stock', data: { id: 'stock-v2', productId: product, locationId: loc,
    closed: 3, opened: 1, openedRemaining: 150, min: 2 }, seq: 3 }
].map(row => ({ ...row, household_id: otherHousehold }));
let pageRead, itemUpsert, legacyUpsert, legacyRead, callbacks, statusCallback;

function setup(gate = true, normalizedStorageEnabled = false, mixedStorageEnabled = false) {
  const ref = current => ({ current });
  const deps = {
    activeUserRef: ref(userId), sessionEpochRef: ref(1),
    isCurrentSession: (id, epoch) => id === userId && epoch === 1,
    cacheKeyRef: ref(null), dataRef: ref(emptyData()), adjustmentReadRef: ref(null),
    resetHouseholdUi: vi.fn(), setMessage: vi.fn(),
    normalize, emptyData, defaultCategories, toRows, fromRows, KINDS, KEY_BY_KIND, CLIENT_ID: 'fictional-client',
    storageContractGateEnabled: gate, normalizedStorageEnabled, mixedStorageEnabled,
    commit: vi.fn(data => { deps.dataRef.current = data; return true; })
  };
  const hook = renderHook(() => useCloudSync(deps));
  return { ...hook, deps, load: (hid = householdId) => act(async () => { await hook.result.current.loadCloud(hid, userId); }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  client.rpc.mockReset().mockResolvedValue(ready);
  pageRead = vi.fn(async cursor => ({
    data: categories.map((data, i) => ({ id: data.id, kind: 'cat', data, seq: i + 1 }))
      .filter(row => !cursor || row.id > cursor).sort((a,b) => a.id < b.id ? -1 : 1),
    error: null
  }));
  itemUpsert = vi.fn(async () => ({ error: null }));
  legacyUpsert = vi.fn(async () => ({ error: null }));
  legacyRead = vi.fn(async () => ({ data: { data: {} }, error: null }));
  callbacks = {};
  client.from.mockImplementation(table => {
    let cursor = null;
    let hid;
    const query = {
      select: () => query, eq: (_key, value) => { hid = value; return query; }, gt: (_key, value) => { cursor = value; return query; },
      limit: () => query, order: () => pageRead(cursor, hid),
      maybeSingle: legacyRead,
      upsert: table === 'household_items' ? itemUpsert : legacyUpsert
    };
    return query;
  });
  client.channel.mockImplementation(() => {
    const channel = {
      on: (_name, filter, callback) => { callbacks[filter.event] = callback; return channel; },
      subscribe: callback => { statusCallback = callback; callback('SUBSCRIBED'); return channel; }
    };
    return channel;
  });
});

describe('BUG-143 gated cloud bootstrap and compatibility', () => {
  test.each([paused, upgraded, { data: null, error: { code: 'PGRST202' } }])('does not load or initialize incompatible/unverified storage: %j', async response => {
    client.rpc.mockResolvedValue(response);
    const cached = JSON.stringify(normalize({ stock: [{ id: 'old', name: 'Fictional cached stock', location: 'Schrank 1' }] }));
    localStorage.setItem(key, cached);
    const { result, deps, load } = setup();
    await load();
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.offlineReady).toBe(false);
    expect(result.current.cloudLoading).toBe(false);
    expect(deps.cacheKeyRef.current).toBeNull();
    expect(deps.dataRef.current.stock).toEqual([]);
    expect(localStorage.getItem(key)).toBe(cached);
    expect(client.from).not.toHaveBeenCalled();
    expect(client.channel).not.toHaveBeenCalled();
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  test('allows a verified active legacy household without modifying its rows', async () => {
    const { result, deps, load } = setup();
    await load();
    expect(result.current.cloudReady).toBe(true);
    expect(result.current.isCurrentScope(result.current.captureScope())).toBe(true);
    expect(deps.cacheKeyRef.current).toBe(key);
    expect(client.rpc).toHaveBeenCalledWith('get_household_storage_contract', { p_household_id: householdId });
    expect(client.rpc.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  test('rechecks after pagination before creating defaults or reading the legacy archive', async () => {
    pageRead.mockResolvedValue({ data: [], error: null });
    client.rpc.mockResolvedValueOnce(ready).mockResolvedValue(paused);
    const { result, load } = setup();
    await load();
    expect(result.current.cloudReady).toBe(false);
    expect(pageRead).toHaveBeenCalled();
    expect(legacyRead).not.toHaveBeenCalled();
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  test('a normalized realtime row invalidates the legacy write scope even before the gate is enabled', async () => {
    const { result, deps, load } = setup(false);
    await load();
    expect(result.current.cloudReady).toBe(true);
    expect(client.rpc).not.toHaveBeenCalled();
    const scope = result.current.captureScope();
    const commits = deps.commit.mock.calls.length;
    await act(async () => {
      callbacks['*']({ eventType: 'UPDATE', new: {
        household_id: householdId, kind: 'stock', id: 'stock-1', data: { id: 'stock-1', productId: 'product-1', locationId: 'loc-1', closed: 3, opened: 0 }
      } });
    });
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.isCurrentScope(scope)).toBe(false);
    expect(deps.cacheKeyRef.current).toBeNull();
    expect(deps.commit.mock.calls.length).toBe(commits);
    expect(deps.setMessage).toHaveBeenLastCalledWith(expect.stringContaining('neueres Speicherformat'));
  });

  test.each(['UPDATE', 'DELETE'])('keeps the active tab when a normalized remote %s reloads the household', async eventType => {
    client.rpc.mockResolvedValue(upgraded);
    pageRead.mockResolvedValue({ data: [], error: null });
    const { result, deps, load } = setup(true, true);
    await load();
    expect(result.current.cloudReady).toBe(true);
    expect(deps.resetHouseholdUi).toHaveBeenLastCalledWith({ preserveTab: false });
    await act(async () => {
      const row = { household_id: householdId, id: 'stock-1' };
      if (eventType === 'DELETE') callbacks.DELETE({ eventType, old: row });
      else callbacks['*']({ eventType, new: row });
    });
    await waitFor(() => expect(result.current.cloudReady).toBe(true));
    expect(deps.resetHouseholdUi).toHaveBeenLastCalledWith({ preserveTab: true });
    expect(client.rpc.mock.calls.length).toBeGreaterThan(3);
  });

  test('mixed mode pins the server format per household and does not reuse the v1 cache for v2', async () => {
    const readLegacy = pageRead.getMockImplementation();
    pageRead.mockImplementation((cursor, hid) => hid === otherHousehold
      ? Promise.resolve({ data: v2Rows.filter(row => !cursor || row.id > cursor), error: null })
      : readLegacy(cursor));
    client.rpc.mockImplementation(async (_name, args) => args.p_household_id === otherHousehold ? upgraded : ready);
    const v2LegacyKey = getHouseholdCacheKey(userId, otherHousehold);
    const untouched = JSON.stringify(normalize({ stock: [{ id: 'legacy', name: 'Legacy only' }] }));
    localStorage.setItem(v2LegacyKey, untouched);

    // Mixed mode requires the gate even if it wasn't separately enabled.
    const { result, deps, load } = setup(false, false, true);
    await load();
    expect(result.current.cloudReady).toBe(true);
    expect(deps.dataRef.current.categories.length).toBeGreaterThan(0);
    expect(deps.cacheKeyRef.current).toBe(key);
    const oldScope = result.current.captureScope();

    await load(otherHousehold);
    expect(result.current.cloudReady).toBe(true);
    expect(result.current.isCurrentScope(oldScope)).toBe(false);
    expect(deps.dataRef.current.storageVersion).toBe(2);
    expect(deps.dataRef.current.stock).toEqual([v2Rows[2].data]);
    expect(deps.cacheKeyRef.current).toBeNull();
    expect(localStorage.getItem(v2LegacyKey)).toBe(untouched);

    await load();
    expect(result.current.cloudReady).toBe(true);
    expect(deps.dataRef.current.storageVersion).not.toBe(2);
    expect(deps.dataRef.current.stock).toEqual([]);
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  test('mixed mode stops on a format change during a load rather than migrating empty legacy rows', async () => {
    pageRead.mockResolvedValue({ data: [], error: null });
    client.rpc.mockResolvedValueOnce(ready).mockResolvedValue(upgraded);
    const { result, deps, load } = setup(true, false, true);
    await load();
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.isCurrentScope(result.current.captureScope())).toBe(false);
    expect(deps.cacheKeyRef.current).toBeNull();
    expect(deps.setMessage).toHaveBeenLastCalledWith(expect.stringContaining('während des Ladens geändert'));
    expect(legacyRead).not.toHaveBeenCalled();
    expect(itemUpsert).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  test.each([
    { data: { version: 2, writesPaused: true }, error: null },
    { data: { version: 3, writesPaused: false }, error: null },
    { data: null, error: { code: 'PGRST202' } }
  ])('mixed mode does not admit writes with an unverified contract: %j', async response => {
    client.rpc.mockResolvedValue(response);
    const { result, load } = setup(true, false, true);
    await load();
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.isOutboxScope(result.current.captureScope())).toBe(false);
    expect(client.from).not.toHaveBeenCalled();
    expect(client.channel).not.toHaveBeenCalled();
  });

  test('losing and regaining realtime connectivity requires a new storage check', async () => {
    const { result, load } = setup();
    await load();
    expect(result.current.cloudReady).toBe(true);
    const oldScope = result.current.captureScope();
    await act(async () => { statusCallback('CHANNEL_ERROR'); });
    expect(result.current.isCurrentScope(oldScope)).toBe(false);
    expect(result.current.cloudReady).toBe(false);
    client.rpc.mockResolvedValue(upgraded);
    const calls = client.rpc.mock.calls.length;
    await act(async () => { statusCallback('SUBSCRIBED'); });
    await waitFor(() => expect(client.rpc.mock.calls.length).toBeGreaterThan(calls));
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.isCurrentScope(oldScope)).toBe(false);
  });

  test('blocks new offline admission and verifies the format again on return online', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      const { result, load } = setup();
      await load();
      expect(result.current.cloudReady).toBe(true);
      online.mockReturnValue(false);
      await act(async () => window.dispatchEvent(new Event('offline')));
      expect(result.current.cloudReady).toBe(false);
      expect(result.current.isOutboxScope(result.current.captureScope())).toBe(false);
      const calls = client.rpc.mock.calls.length;
      online.mockReturnValue(true);
      await act(async () => window.dispatchEvent(new Event('online')));
      await waitFor(() => expect(result.current.cloudReady).toBe(true));
      expect(client.rpc.mock.calls.length).toBeGreaterThan(calls);
    } finally {
      online.mockRestore();
    }
  });
});
