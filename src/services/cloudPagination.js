import { NORMALIZED_KEY_BY_KIND, fromNormalizedRows, isNormalizedStorageRow } from '../domain/normalizedHousehold.js';

const kinds = new Set(['stock', 'meal', 'log', 'catalog', 'shopping', 'plan', 'purchase', 'cook', 'cat', 'freezer_layout', 'kitchen_layout']);
export const CLOUD_PAGE_SIZE = 500;

// The household/id primary key provides a unique, stable cursor. Keep requesting
// pages until an empty response, including when the server caps a page below our limit.
export async function loadHouseholdPages(client, householdId, {
  pageSize = CLOUD_PAGE_SIZE, isCurrent = () => true, storageVersion = 1, signal
} = {}) {
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) throw new Error('Invalid page size');
  if (![1, 2].includes(storageVersion)) throw new Error('Unsupported storage version');
  const acceptsKind = row => storageVersion === 2 ? Object.hasOwn(NORMALIZED_KEY_BY_KIND, row.kind)
    : kinds.has(row.kind) && !isNormalizedStorageRow(row);
  const records = new Map();
  let cursor = null;
  for (;;) {
    if (!isCurrent()) return null;
    let query = client.from('household_items').select(storageVersion === 2 ? 'household_id,id,kind,data,seq' : 'id,kind,data,seq').eq('household_id', householdId);
    if (cursor !== null) query = query.gt('id', cursor);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query.limit(pageSize).order('id', { ascending: true });
    if (!isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data) || data.some(row => !row || typeof row.id !== 'string' || !row.id ||
      (storageVersion === 2 && row.household_id !== householdId) || !acceptsKind(row) || row.data?.id !== row.id || !Number.isSafeInteger(row.seq))) {
      throw new Error('Ungültige Cloud-Antwort.');
    }
    if (!data.length) break;
    const lastId = data.at(-1).id;
    if (lastId === cursor || records.has(lastId)) throw new Error('Cloud-Paginierung konnte nicht fortgesetzt werden.');
    for (const row of data) records.set(row.id, row);
    cursor = lastId;
  }
  // Preserve the previous insertion order (seq); use the ID as a deterministic tie-breaker.
  const rows = [...records.values()].sort(compareRowOrder);
  if (storageVersion === 2) fromNormalizedRows(rows, householdId);
  return rows;
}

function compareRowOrder(a, b) {
  return a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// A bounded probe avoids re-reading unrelated records when the shopping
// list is already current. A truncated result can only trigger a full scan.
export async function shoppingNeedsRefresh(client, householdId, current, signal) {
  const query = client.from('household_items')
    .select('id,data,seq', { count: 'exact' })
    .eq('household_id', householdId).eq('kind', 'shopping')
    .limit(CLOUD_PAGE_SIZE).order('seq', { ascending: true }).order('id', { ascending: true });
  const { data, count, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < data.length ||
      data.some(row => typeof row?.id !== 'string' || row.data?.id !== row.id || !Number.isSafeInteger(row.seq)) ||
      new Set(data.map(row => row.id)).size !== data.length) {
    throw new Error('Ungültige Cloud-Antwort.');
  }

  return count !== current.length || count > data.length ||
    [...data].sort(compareRowOrder).some((row, i) => !equalJson(row.data, current[i]));
}

// JSONB key order is not part of the record contract.
function equalJson(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && equalJson(a[key], b[key]));
}

// Wait for the Realtime subscription before the first page. A failed or cancelled
// subscription must not leave the caller waiting indefinitely.
export function waitForCloudSubscription(channel, onStatus, timeoutMs = 10000) {
  let cancel;
  const ready = new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => finish(new Error('Realtime-Verbindung nicht bestätigt.')), timeoutMs);
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    }
    cancel = () => finish(new Error('Cloud-Laden abgebrochen.'));
    try {
      channel.subscribe(status => {
        onStatus(status);
        if (status === 'SUBSCRIBED') finish();
        else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          finish(new Error('Realtime-Verbindung nicht verfügbar: ' + status));
        }
      });
    } catch (error) {
      finish(error);
    }
  });
  return { ready, cancel };
}

// Use exact counts for targeted reads so a response truncated by an API row limit
// cannot be interpreted as a deletion. Split large requests to avoid oversized URLs.
export async function readExpectedRows(client, householdId, expected) {
  const records = new Map();
  async function read(ids) {
    const { data, count, error } = await client.from('household_items')
      .select('id,kind,data', { count: 'exact' }).eq('household_id', householdId).in('id', ids);
    if (error) throw error;
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < data.length || count > ids.length ||
      data.some(row => !row || !ids.includes(row.id) || expected.get(row.id) !== row.kind || row.data?.id !== row.id) ||
      new Set(data.map(row => row.id)).size !== data.length) {
      throw new Error('Ungültige Cloud-Antwort.');
    }
    if (count > data.length) {
      if (ids.length === 1) throw new Error('Unvollständige Cloud-Antwort.');
      const middle = Math.floor(ids.length / 2);
      await read(ids.slice(0, middle));
      await read(ids.slice(middle));
      return;
    }
    for (const row of data) records.set(row.id, row);
  }
  const ids = [...expected.keys()];
  for (let offset = 0; offset < ids.length; offset += 100) await read(ids.slice(offset, offset + 100));
  return { rows: [...records.values()], missing: [...expected].filter(([id]) => !records.has(id)) };
}
