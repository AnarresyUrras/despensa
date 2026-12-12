import { readHouseholdDomainState } from './outbox/domainReconciliation.js';

const sharedKinds = ['log', 'catalog', 'shopping', 'plan', 'purchase', 'cook', 'cat'];
const legacyKinds = new Set([...sharedKinds, 'stock', 'meal']);
const batchKinds = new Set([...sharedKinds, 'product', 'stock_batch', 'recipe', 'cooked_batch']);

function kindsForVersion(domainVersion) {
  if (domainVersion === 1) return legacyKinds;
  if (domainVersion === 2) return batchKinds;
  throw new TypeError('Unsupported household domain version');
}
export const CLOUD_PAGE_SIZE = 500;

// The household/id primary key provides a unique, stable cursor. Keep requesting
// pages until an empty response, including when the server caps a page below our limit.
export async function loadHouseholdPages(client, householdId, {
  pageSize = CLOUD_PAGE_SIZE, isCurrent = () => true, domainVersion = 1
} = {}) {
  const kinds = kindsForVersion(domainVersion);
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) throw new Error('Invalid page size');
  const records = new Map();
  let cursor = null;
  for (;;) {
    if (!isCurrent()) return null;
    let query = client.from('household_items').select('id,kind,data,seq').eq('household_id', householdId);
    if (cursor !== null) query = query.gt('id', cursor);
    const { data, error } = await query.limit(pageSize).order('id', { ascending: true });
    if (!isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data) || data.some(row => !row || typeof row.id !== 'string' || !row.id ||
      !kinds.has(row.kind) || row.data?.id !== row.id || !Number.isSafeInteger(row.seq))) {
      throw new Error('Ungültige Cloud-Antwort.');
    }
    if (!data.length) break;
    const lastId = data.at(-1).id;
    if (lastId === cursor || records.has(lastId)) throw new Error('Cloud-Paginierung konnte nicht fortgesetzt werden.');
    for (const row of data) records.set(row.id, row);
    cursor = lastId;
  }
  // Preserve the previous insertion order (seq); use the ID as a deterministic tie-breaker.
  return [...records.values()].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// A versioned scan must not publish rows spanning a cutover. The caller still
// owns authorization, Realtime revision checks and the final snapshot commit.
export async function loadVersionedHouseholdPages(client, scope, {
  domainVersion, pageSize = CLOUD_PAGE_SIZE, isCurrent = () => true
} = {}) {
  kindsForVersion(domainVersion);
  async function verifyVersion() {
    const state = await readHouseholdDomainState(client, scope, isCurrent);
    if (state.domainVersion !== domainVersion) {
      throw new Error('Household domain version changed');
    }
  }
  if (!isCurrent()) return null;
  try {
    await verifyVersion();
    const rows = await loadHouseholdPages(client, scope.householdId, { domainVersion, pageSize, isCurrent });
    if (rows === null || !isCurrent()) return null;
    await verifyVersion();
    return isCurrent() ? rows : null;
  } catch (error) {
    if (!isCurrent()) return null;
    throw error;
  }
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
export async function readExpectedRows(client, householdId, expected, { domainVersion = 1 } = {}) {
  const kinds = kindsForVersion(domainVersion);
  for (const [id, kind] of expected) {
    if (typeof id !== 'string' || !id.trim() || !kinds.has(kind)) {
      throw new TypeError('Invalid expected record identity or kind');
    }
  }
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
