import { isDeepStrictEqual } from 'node:util';
import { prepareDomainMigration } from '../src/domain/domainMigration.js';

// Administrative, offline preparation only. A successful package is not
// permission to write: the cutover transaction must independently validate
// the target and compare the entire source snapshot while holding write locks.
const LEGACY_KINDS = Object.freeze({
  stock: 'stock', freezerMeals: 'meal', freezerLog: 'log', catalog: 'catalog',
  shopping: 'shopping', plan: 'plan', purchases: 'purchase', cooks: 'cook',
  categories: 'cat'
});
const TARGET_KINDS = Object.freeze({
  ...LEGACY_KINDS, products: 'product', stockBatches: 'stock_batch',
  recipes: 'recipe', cookedBatches: 'cooked_batch'
});
const COLLECTION_BY_KIND = new Map(
  Object.entries(LEGACY_KINDS).map(([collection, kind]) => [kind, collection])
);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function verifySource(snapshot) {
  if (!isRecord(snapshot) || snapshot.sourceVersion !== 1 ||
      typeof snapshot.householdId !== 'string' || !uuidPattern.test(snapshot.householdId) ||
      !Array.isArray(snapshot.rows) || snapshot.rows.length === 0 || !isRecord(snapshot.source)) {
    throw new TypeError('Invalid source snapshot');
  }
  const { householdId, rows, archive } = snapshot;
  if (archive !== null && (!isRecord(archive) || archive.household_id !== householdId ||
      !isRecord(archive.data) || (Object.keys(archive.data).some(key => key !== 'migrated') &&
      archive.data.migrated !== true))) {
    throw new TypeError('Invalid legacy archive');
  }
  const reconstructed = Object.fromEntries(Object.keys(LEGACY_KINDS).map(key => [key, []]));
  const ids = new Set();
  for (const row of rows) {
    const collection = COLLECTION_BY_KIND.get(row?.kind);
    if (!isRecord(row) || !collection || row.household_id !== householdId || !validId(row.id) ||
        !Number.isSafeInteger(row.seq) || row.seq < 1 || !isRecord(row.data) ||
        !(typeof row.data.id === 'string' || Number.isSafeInteger(row.data.id)) ||
        String(row.data.id) !== row.id) {
      throw new TypeError('Invalid source row');
    }
    if (ids.has(row.id)) throw new TypeError('Duplicate source identifier');
    ids.add(row.id);
    reconstructed[collection].push(row.data);
  }
  if (!isDeepStrictEqual(reconstructed, snapshot.source)) {
    throw new TypeError('Source collections do not match authoritative rows');
  }
}

function serializeTarget(candidate) {
  const ids = new Set();
  const rows = [];
  for (const [collection, kind] of Object.entries(TARGET_KINDS)) {
    const records = candidate[collection];
    if (!Array.isArray(records)) throw new TypeError('Invalid target collection');
    if ((kind === 'stock' || kind === 'meal') && records.length !== 0) {
      throw new TypeError('Target contains legacy inventory');
    }
    for (const data of records) {
      if (!isRecord(data) || !validId(data.id) || ids.has(data.id)) {
        throw new TypeError('Invalid or duplicate target identifier');
      }
      ids.add(data.id);
      rows.push({ id: data.id, kind, data });
    }
  }
  return rows.sort((a, b) => compareText(a.id, b.id));
}

export function buildDomainMigrationPackage(snapshot) {
  verifySource(snapshot);
  const sourceSnapshot = structuredClone(snapshot);
  const result = prepareDomainMigration(sourceSnapshot.source);
  if (!result.ready) return { ready: false, migration: null, issues: result.issues };
  return {
    ready: true,
    migration: {
      householdId: sourceSnapshot.householdId,
      sourceVersion: 1,
      targetVersion: 2,
      sourceSnapshot,
      targetRows: serializeTarget(result.candidate),
      mappings: result.ledger.mappings
    },
    issues: []
  };
}
