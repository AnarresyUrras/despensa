import { test } from 'vitest';
import assert from 'node:assert/strict';
import { loadHouseholdPages, readExpectedRows, loadVersionedHouseholdPages } from '../../src/services/cloudPagination.js';

const scope = {
  projectScope: 'https://fictional.example',
  userId: '00000000-0000-4000-8000-000000000001',
  householdId: '00000000-0000-4000-8000-000000000002'
};
const row = (id, kind, seq) => ({ id, kind, seq, data: { id, note: 'preserve exactly' } });
const v2 = [row('a', 'product', 4), row('b', 'stock_batch', 3), row('c', 'recipe', 2),
  row('d', 'cooked_batch', 1), row('e', 'plan', 5), row('f', 'cat', 6)];

function client(rows, { versions = [2, 2], afterPage = () => {}, cap = 2 } = {}) {
  const calls = [];
  let versionIndex = 0;
  return {
    calls,
    async rpc(name, args) {
      assert.equal(name, 'get_household_domain_state');
      assert.deepEqual(args, { p_household_id: scope.householdId });
      calls.push('version');
      return { data: { householdId: scope.householdId, domainVersion: versions[versionIndex++] }, error: null };
    },
    from(table) {
      assert.equal(table, 'household_items');
      let cursor = null;
      let limit = Infinity;
      const query = {
        select() { return query; },
        eq(key, value) { assert.equal(key, 'household_id'); assert.equal(value, scope.householdId); return query; },
        gt(key, value) { assert.equal(key, 'id'); cursor = value; return query; },
        limit(value) { limit = value; return query; },
        async order() {
          calls.push('page');
          const data = rows.filter(r => cursor === null || r.id > cursor).slice(0, Math.min(cap, limit));
          afterPage();
          return { data, error: null };
        },
        async in(key, ids) {
          assert.equal(key, 'id');
          calls.push('target');
          const found = rows.filter(r => ids.includes(r.id));
          return { data: found.slice(0, cap).map(({ id, kind, data }) => ({ id, kind, data })), count: found.length, error: null };
        }
      };
      return query;
    }
  };
}

test('loads all v2 kinds and shared kinds without normalizing data, in sequence order', async () => {
  assert.deepEqual(await loadHouseholdPages(client(v2), scope.householdId, { domainVersion: 2 }),
    [...v2].sort((a, b) => a.seq - b.seq));
});

test('legacy reads reject v2 kinds and v2 reads reject legacy inventory kinds', async () => {
  await assert.rejects(loadHouseholdPages(client(v2), scope.householdId));
  for (const kind of ['stock', 'meal', 'unknown']) {
    await assert.rejects(loadHouseholdPages(client([...v2, row('z', kind, 7)]), scope.householdId, { domainVersion: 2 }));
  }
});

test('unknown version is rejected before any database read', async () => {
  const api = client(v2);
  await assert.rejects(loadHouseholdPages(api, scope.householdId, { domainVersion: 3 }));
  assert.deepEqual(api.calls, []);
});

test('checks server domain version before and after the full paginated scan', async () => {
  const api = client(v2);
  const rows = await loadVersionedHouseholdPages(api, scope, { domainVersion: 2 });
  assert.equal(rows.length, v2.length);
  assert.deepEqual(api.calls, ['version', 'page', 'page', 'page', 'page', 'version']);
});

test('refuses a mismatch before reading rows', async () => {
  const api = client(v2, { versions: [1] });
  await assert.rejects(loadVersionedHouseholdPages(api, scope, { domainVersion: 2 }));
  assert.deepEqual(api.calls, ['version']);
});

test('refuses a changed server domain after a legacy scan', async () => {
  const api = client([row('a', 'stock', 1)], { versions: [1, 2] });
  await assert.rejects(loadVersionedHouseholdPages(api, scope, { domainVersion: 1 }));
  assert.deepEqual(api.calls, ['version', 'page', 'page', 'version']);
});

test('cancellation stops the paginated scan before the final version check', async () => {
  let active = true;
  const api = client(v2, { afterPage: () => { active = false; } });
  assert.equal(await loadVersionedHouseholdPages(api, scope, { domainVersion: 2, isCurrent: () => active }), null);
  assert.deepEqual(api.calls, ['version', 'page']);
});

test('targeted v2 reads split truncated results and preserve missing identities', async () => {
  const expected = new Map(v2.map(r => [r.id, r.kind]));
  expected.set('missing', 'cooked_batch');
  const api = client(v2);
  const result = await readExpectedRows(api, scope.householdId, expected, { domainVersion: 2 });
  assert.equal(result.rows.length, v2.length);
  assert.deepEqual(result.missing, [['missing', 'cooked_batch']]);
  assert.ok(api.calls.length > 1);
});

test('targeted reads refuse incompatible expected kinds even when the record is missing', async () => {
  const api = client([]);
  await assert.rejects(readExpectedRows(api, scope.householdId, new Map([['missing', 'recipe']])));
  await assert.rejects(readExpectedRows(api, scope.householdId, new Map([['missing', 'meal']]), { domainVersion: 2 }));
  assert.deepEqual(api.calls, []);
});
