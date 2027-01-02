import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { SHOPPING_REFRESH_INTERVAL_MS, useCloudSync } from '../../src/features/sync/useCloudSync.js';
import { defaultCategories, emptyData, fromRows, KINDS, KEY_BY_KIND, normalize, toRows } from '../../src/domain/householdData.js';
import { i18n } from '../../src/i18n/index.js';
import { getHouseholdCacheKey } from '../../src/services/localCache.js';

const { client } = vi.hoisted(() => ({ client: { auth: { getUser: vi.fn() }, rpc: vi.fn(), from: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() } }));
vi.mock('../../src/services/supabaseClient.js', () => ({ supabase: client, initialAuthCallback: null, markAuthCallbackHandled: vi.fn() }));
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
const instanceId = '00000000-0000-4000-8000-000000000101';
const newInstanceId = '00000000-0000-4000-8000-000000000102';
let pageRead, itemUpsert, legacyUpsert, legacyRead, shoppingRead, membershipRead, callbacks, statusCallback;

function setup(gate = true, normalizedStorageEnabled = false, mixedStorageEnabled = false, translator, privateRealtimeEnabled = false) {
  const ref = current => ({ current });
  const deps = {
    activeUserRef: ref(userId), sessionEpochRef: ref(1),
    isCurrentSession: (id, epoch) => id === userId && epoch === 1,
    cacheKeyRef: ref(null), dataRef: ref(emptyData()), adjustmentReadRef: ref(null),
    resetHouseholdUi: vi.fn(), setMessage: vi.fn(),
    normalize, emptyData, defaultCategories, toRows, fromRows, KINDS, KEY_BY_KIND, CLIENT_ID: 'fictional-client',
    storageContractGateEnabled: gate, normalizedStorageEnabled, mixedStorageEnabled, t: translator, privateRealtimeEnabled,
    canReloadOutbox: vi.fn(() => true),
    commit: vi.fn(data => { deps.dataRef.current = data; return true; })
  };
  const hook = renderHook(() => useCloudSync(deps));
  return { ...hook, deps, load: (hid = householdId) => act(async () => { await hook.result.current.loadCloud(hid, userId); }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  client.rpc.mockReset().mockResolvedValue(ready);
  client.auth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  membershipRead = vi.fn(async hid => ({ data: { household_id: hid, user_id: userId, membership_id: instanceId }, error: null }));
  pageRead = vi.fn(async cursor => ({
    data: categories.map((data, i) => ({ id: data.id, kind: 'cat', data, seq: i + 1 }))
      .filter(row => !cursor || row.id > cursor).sort((a,b) => a.id < b.id ? -1 : 1),
    error: null
  }));
  itemUpsert = vi.fn(async () => ({ error: null }));
  legacyUpsert = vi.fn(async () => ({ error: null }));
  legacyRead = vi.fn(async () => ({ data: { data: {} }, error: null }));
  shoppingRead = vi.fn(async () => ({ data: [], count: 0, error: null }));
  callbacks = {};
  client.from.mockImplementation(table => {
    let cursor = null;
    let hid;
    let shopping = false;
    const query = {
      abortSignal: () => query,
      select: () => query, eq: (key, value) => {
        if (key === 'kind') shopping = value === 'shopping';
        else if (key !== 'user_id') hid = value;
        return query;
      }, gt: (_key, value) => { cursor = value; return query; },
      limit: () => query, order: () => query,
      then: (resolve, reject) => (shopping ? shoppingRead(hid) : pageRead(cursor, hid)).then(resolve, reject),
      maybeSingle: () => table === 'household_members' ? membershipRead(hid) : legacyRead(),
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
  test.each([['es', 'El hogar está en mantenimiento. Las operaciones locales siguen guardadas.'], ['en', 'The household is undergoing maintenance. Local operations remain saved.']])('reports paused writes in %s without loading records', async (locale, message) => {
    client.rpc.mockResolvedValue(paused);
    const { result, deps, load } = setup(true, false, false, i18n.forLocale(locale).t);
    await load();
    expect(deps.setMessage).toHaveBeenCalledWith(message);
    expect(result.current.cloudReady).toBe(false);
    expect(pageRead).not.toHaveBeenCalled();
  });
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

  const restock = { id: 'restock:fictional', name: 'Fictional beans', qty: 2, done: false };
  const shoppingRow = data => ({ household_id: householdId, id: data.id, kind: 'shopping', data, seq: 1 });
  async function normalizedShopping(initial = null) {
    client.rpc.mockResolvedValue(upgraded);
    let server = initial ? [shoppingRow(initial)] : [];
    pageRead.mockImplementation(async cursor => ({
      data: cursor ? [] : server, error: null
    }));
    const hook = setup(true, true);
    await hook.load();
    expect(hook.result.current.cloudReady).toBe(true);
    function setServer(item) { server = item ? [shoppingRow(item)] : []; }
    function emit(eventType = 'UPDATE') {
      const row = { ...shoppingRow(restock), client: 'fictional-client' };
      if (eventType === 'DELETE') callbacks.DELETE({ eventType, old: row });
      else callbacks['*']({ eventType, new: row });
    }
    return { ...hook, setServer, emit };
  }

  test.each(['UPDATE', 'DELETE'])('refreshes a normalized %s without resetting the active UI or subscription', async eventType => {
    const { result, deps, setServer, emit } = await normalizedShopping(eventType === 'DELETE' ? restock : null);
    const scope = result.current.captureScope();
    const before = deps.dataRef.current;
    const expected = eventType === 'DELETE' ? [] : [restock];
    setServer(expected[0]);
    await act(async () => { emit(eventType); });
    await waitFor(() => expect(deps.dataRef.current.shopping).toEqual(expected));
    expect(deps.dataRef.current).not.toBe(before);
    expect(result.current.cloudReady).toBe(true);
    expect(result.current.isCurrentScope(scope)).toBe(true);
    expect(result.current.realtimeConfirmed).toBe(true);
    expect(deps.resetHouseholdUi).toHaveBeenCalledExactlyOnceWith({ preserveTab: false });
    expect(client.channel).toHaveBeenCalledTimes(1);
    expect(client.removeChannel).not.toHaveBeenCalled();
  });

  test('coalesces a burst of normalized notifications and retries a read superseded by a newer revision', async () => {
    const { result, deps, setServer, emit } = await normalizedShopping();
    const scope = result.current.captureScope();
    let release;
    pageRead.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    setServer(restock);
    await act(async () => { emit(); emit(); });
    await waitFor(() => expect(release).toBeTypeOf('function'));
    const updated = { ...restock, qty: 3 };
    setServer(updated);
    await act(async () => {
      emit();
      release({ data: [shoppingRow(restock)], error: null });
    });
    await waitFor(() => expect(deps.dataRef.current.shopping).toEqual([updated]));
    expect(deps.commit.mock.calls.some(([snapshot]) => snapshot.shopping?.[0]?.qty === 2)).toBe(false);
    expect(result.current.isCurrentScope(scope)).toBe(true);
    expect(deps.resetHouseholdUi).toHaveBeenCalledTimes(1);
  });

  test('ignores a late normalized refresh after a local write installs a newer snapshot', async () => {
    const { result, deps, setServer, emit } = await normalizedShopping();
    const scope = result.current.captureScope();
    let release;
    pageRead.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    setServer(restock);
    await act(async () => { emit(); });
    await waitFor(() => expect(release).toBeTypeOf('function'));
    const updated = { ...restock, qty: 4 };
    await act(async () => {
      deps.canReloadOutbox.mockReturnValue(false);
      deps.commit({ ...deps.dataRef.current, shopping: [updated] }, { replaceRows: [shoppingRow(updated)] });
      release({ data: [shoppingRow(restock)], error: null });
    });
    expect(deps.dataRef.current.shopping).toEqual([updated]);
    expect(result.current.isCurrentScope(scope)).toBe(true);
    expect(deps.resetHouseholdUi).toHaveBeenCalledTimes(1);
  });

  test('still closes the write gate when Realtime detects an unverified storage contract', async () => {
    const { result, deps, emit } = await normalizedShopping();
    const scope = result.current.captureScope();
    client.rpc.mockResolvedValue({ data: { version: 2, writesPaused: true }, error: null });
    await act(async () => { emit(); });
    await waitFor(() => expect(result.current.cloudReady).toBe(false));
    expect(result.current.isCurrentScope(scope)).toBe(false);
    expect(deps.resetHouseholdUi).toHaveBeenLastCalledWith({ preserveTab: true });
    expect(deps.setMessage).toHaveBeenLastCalledWith(expect.stringContaining('gewartet'));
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

  test('keeps the gated scope while an in-flight write releases its lock after reconnect', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      client.rpc.mockResolvedValue(upgraded);
      pageRead.mockResolvedValue({ data: [], error: null });
      const { result, deps, load, rerender } = setup(true, true);
      await load();
      const previous = result.current.captureScope();
      deps.canReloadOutbox.mockReturnValue(false);
      online.mockReturnValue(false);
      await act(async () => window.dispatchEvent(new Event('offline')));
      online.mockReturnValue(true);
      await act(async () => window.dispatchEvent(new Event('online')));
      expect(result.current.cloudReady).toBe(false);
      expect(result.current.isOutboxScope(previous)).toBe(false);
      deps.canReloadOutbox.mockReturnValue(true);
      deps.reconnectVersion = 1;
      rerender();
      await waitFor(() => expect(result.current.cloudReady).toBe(true));
      expect(result.current.isCurrentScope(previous)).toBe(false);
      expect(deps.resetHouseholdUi).toHaveBeenLastCalledWith({ preserveTab: true });
    } finally {
      online.mockRestore();
    }
  });

  test('defers a realtime-only reconnect until the write coordinator is idle', async () => {
    client.rpc.mockResolvedValue(upgraded);
    pageRead.mockResolvedValue({ data: [], error: null });
    const { result, deps, load } = setup(true, true);
    await load();
    const previous = result.current.captureScope();
    deps.canReloadOutbox.mockReturnValue(false);
    await act(async () => statusCallback('CHANNEL_ERROR'));
    await act(async () => statusCallback('SUBSCRIBED'));
    expect(result.current.cloudReady).toBe(false);
    expect(result.current.isOutboxScope(previous)).toBe(false);
    deps.canReloadOutbox.mockReturnValue(true);
    // No browser online transition or outbox notification is required.
    await waitFor(() => expect(result.current.cloudReady).toBe(true));
    expect(result.current.isCurrentScope(previous)).toBe(false);
    expect(deps.resetHouseholdUi).toHaveBeenLastCalledWith({ preserveTab: true });
  });

  test('revalidates automatically when a peer update is interrupted by going offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      client.rpc.mockResolvedValue(upgraded);
      pageRead.mockResolvedValue({ data: [], error: null });
      const { result, load } = setup(true, true);
      await load();
      let respond;
      client.rpc.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
      await act(async () => callbacks.DELETE({ eventType: 'DELETE', old: { household_id: householdId, id: 'peer' } }));
      await waitFor(() => expect(respond).toBeTypeOf('function'));
      expect(result.current.cloudReady).toBe(true);
      const oldScope = result.current.captureScope();
      online.mockReturnValue(false);
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
        respond({ data: null, error: { code: 'network' } });
      });
      expect(result.current.cloudReady).toBe(false);
      expect(result.current.isCurrentScope(oldScope)).toBe(false);
      online.mockReturnValue(true);
      await act(async () => window.dispatchEvent(new Event('online')));
      await waitFor(() => expect(result.current.cloudReady).toBe(true));
    } finally {
      online.mockRestore();
    }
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

describe('v2 shopping recovery without a realtime notification', () => {
  const unchecked = { id: 'manual-shopping:test', name: 'Fictional oats', qty: 2, done: false };
  const checked = { ...unchecked, done: true };
  const row = data => ({ household_id: householdId, id: data.id, kind: 'shopping', data, seq: 1 });
  let serverItem;

  async function setupShopping() {
    const contractRead = vi.fn(async () => upgraded);
    client.rpc.mockImplementation(() => {
      const query = {
        abortSignal: () => query,
        then: (resolve, reject) => contractRead().then(resolve, reject)
      };
      return query;
    });
    serverItem = unchecked;
    const rows = () => serverItem === null ? [] : [row(serverItem)];
    pageRead.mockImplementation(async cursor => ({ data: cursor ? [] : rows(), error: null }));
    shoppingRead.mockImplementation(async () => ({ data: rows(), count: rows().length, error: null }));
    const hook = setup(false, false, true);
    await hook.load();
    expect(hook.deps.dataRef.current.shopping).toEqual([unchecked]);
    return { ...hook, contractRead };
  }

  const foreground = async (target = window, event = 'focus') => {
    await act(async () => { target.dispatchEvent(new Event(event)); });
  };

  test.each([
    ['focus', window, checked], ['visibilitychange', document, null], ['online', window, checked]
  ])('recovers on %s without changing the channel, household UI, or write scope', async (event, target, item) => {
    const { result, deps } = await setupShopping();
    const scope = result.current.captureScope();
    serverItem = item;
    await foreground(target, event);
    expect(deps.dataRef.current.shopping).toEqual(item ? [item] : []);
    expect(deps.commit).toHaveBeenLastCalledWith(expect.objectContaining({ storageVersion: 2 }), {
      replaceRows: item ? [row(item)] : []
    });
    expect(shoppingRead).toHaveBeenCalledExactlyOnceWith(householdId);
    expect(result.current.isCurrentScope(scope)).toBe(true);
    expect(result.current.realtimeConfirmed).toBe(true);
    expect(deps.resetHouseholdUi).toHaveBeenCalledTimes(1);
    expect(client.channel).toHaveBeenCalledTimes(1);
    expect(itemUpsert).not.toHaveBeenCalled();
  });

  test('recovers on the next timer tick while the app stays open', async () => {
    vi.useFakeTimers();
    try {
      const { deps, unmount } = await setupShopping();
      serverItem = checked;
      await act(async () => { await vi.advanceTimersByTimeAsync(SHOPPING_REFRESH_INTERVAL_MS - 1); });
      expect(deps.dataRef.current.shopping).toEqual([unchecked]);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(deps.dataRef.current.shopping).toEqual([checked]);
      unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(SHOPPING_REFRESH_INTERVAL_MS); });
      expect(shoppingRead).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not reload when unchanged or interpret a capped response as a deletion', async () => {
    const { deps } = await setupShopping();
    pageRead.mockClear();
    shoppingRead.mockResolvedValueOnce({
      count: 1, data: [row({ done: false, qty: 2, name: unchecked.name, id: unchecked.id })], error: null
    });
    await foreground();
    expect(pageRead).not.toHaveBeenCalled();
    shoppingRead.mockResolvedValueOnce({ data: [], count: 1, error: null });
    await foreground();
    expect(pageRead).toHaveBeenCalled();
    expect(deps.dataRef.current.shopping).toEqual([unchecked]);
  });

  test('discards an in-flight reply after a new local commit or while a mutation is active', async () => {
    const { deps } = await setupShopping();
    let release;
    shoppingRead.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await foreground();
    await foreground(document, 'visibilitychange');
    expect(shoppingRead).toHaveBeenCalledTimes(1);
    const fresh = { ...unchecked, qty: 5 };
    await act(async () => {
      deps.commit({ ...deps.dataRef.current, shopping: [fresh] });
      release({ data: [row(checked)], count: 1, error: null });
    });
    expect(deps.dataRef.current.shopping).toEqual([fresh]);
    deps.canReloadOutbox.mockReturnValue(false);
    await foreground();
    expect(shoppingRead).toHaveBeenCalledTimes(1);
  });

  test('does not apply an unverified snapshot and retries on a later foreground event', async () => {
    const { deps, contractRead } = await setupShopping();
    serverItem = checked;
    contractRead.mockResolvedValueOnce(upgraded).mockResolvedValueOnce({ data: { version: 2, writesPaused: true } });
    await foreground();
    expect(deps.dataRef.current.shopping).toEqual([unchecked]);
    await foreground();
    expect(deps.dataRef.current.shopping).toEqual([checked]);
  });

  test('does not poll v1, a hidden tab or an offline browser', async () => {
    const legacy = setup(false, false, true);
    await legacy.load();
    await foreground();
    expect(shoppingRead).not.toHaveBeenCalled();
    legacy.unmount();

    await setupShopping();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      await foreground();
      visibility.mockReturnValue('visible');
      await foreground();
      expect(shoppingRead).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
      online.mockRestore();
    }
  });
});


describe('private membership-instance V2 transport', () => {
  async function privateLoad() {
    client.rpc.mockResolvedValue(upgraded);
    pageRead.mockImplementation(async cursor => ({ data: cursor ? [] : v2Rows, error: null }));
    const hook = setup(true, true, false, undefined, true);
    await hook.load(otherHousehold);
    expect(hook.result.current.cloudReady).toBe(true);
    expect(hook.result.current.captureScope().membershipId).toBe(instanceId);
    expect(client.channel).toHaveBeenCalledExactlyOnceWith('household-sync:' + instanceId, { config: { private: true } });
    expect(Object.keys(callbacks)).toEqual(['invalidate']);
    return hook;
  }

  test('only subscribes to the private membership topic; an invalidation reloads RLS rows, never applies its payload', async () => {
    const { result, deps } = await privateLoad();
    const scope = result.current.captureScope();
    const changed = { ...v2Rows[2], data: { ...v2Rows[2].data, closed: 7 } };
    pageRead.mockImplementation(async cursor => ({ data: cursor ? [] : [...v2Rows.slice(0, 2), changed], error: null }));
    await act(async () => callbacks.invalidate({ payload: { closed: 999, household_id: 'other' } }));
    await waitFor(() => expect(deps.dataRef.current.stock).toEqual([changed.data]));
    expect(result.current.isCurrentScope(scope)).toBe(true);
    expect(client.channel).toHaveBeenCalledTimes(1);
  });

  test('foreground rechecks even while the coordinator is busy and clears revoked household data', async () => {
    const { result, deps } = await privateLoad();
    const scope = result.current.captureScope();
    deps.canReloadOutbox.mockReturnValue(false);
    membershipRead.mockResolvedValue({ data: null, error: null });
    await act(async () => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(result.current.cloudReady).toBe(false));
    expect(result.current.isOutboxScope(scope)).toBe(false);
    expect(deps.dataRef.current.stock).toEqual([]);
    expect(deps.resetHouseholdUi).toHaveBeenLastCalledWith({ preserveTab: true });
    expect(client.removeChannel).toHaveBeenCalledTimes(1);
  });

  test('a rejoined membership cannot reopen the prior in-memory scope on reconnect or manual reload', async () => {
    const { result, deps, load } = await privateLoad();
    const old = result.current.captureScope();
    await act(async () => statusCallback('CHANNEL_ERROR'));
    membershipRead.mockResolvedValue({ data: { household_id: otherHousehold, user_id: userId, membership_id: newInstanceId }, error: null });
    await act(async () => statusCallback('SUBSCRIBED'));
    await waitFor(() => expect(deps.dataRef.current.stock).toEqual([]));
    expect(result.current.cloudReady).toBe(false);
    await load(otherHousehold);
    expect(result.current.isCurrentScope(old)).toBe(false);
    expect(result.current.cloudReady).toBe(false);
    expect(client.channel).not.toHaveBeenCalledWith('household-sync:' + newInstanceId, expect.anything());
  });

  test.each([{ data: null, error: null }, { data: { household_id: otherHousehold, user_id: userId }, error: null }, { data: null, error: { code: 'network' } }])('never falls back to public changes when membership identity is missing or unconfirmed', async response => {
    client.rpc.mockResolvedValue(upgraded);
    membershipRead.mockResolvedValue(response);
    const { result, load } = setup(true, true, false, undefined, true);
    await load(otherHousehold);
    expect(result.current.cloudReady).toBe(false);
    expect(client.channel).not.toHaveBeenCalled();
    expect(pageRead).not.toHaveBeenCalled();
  });

  test('legacy mode keeps existing subscription even when the flag is enabled', async () => {
    const { result, load } = setup(true, false, true, undefined, true);
    await load();
    expect(result.current.cloudReady).toBe(true);
    expect(client.channel).toHaveBeenCalledExactlyOnceWith('items-' + householdId);
    expect(membershipRead).not.toHaveBeenCalled();
  });
});
