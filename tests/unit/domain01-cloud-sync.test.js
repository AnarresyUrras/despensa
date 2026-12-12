import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readStableDomainSnapshot, assertLegacyDomain, createDomainRefresh } from '../../src/features/sync/versionedCloudSync.js';

const scope = {
  projectScope: 'https://fictional.example',
  userId: '00000000-0000-4000-8000-000000000001',
  householdId: '00000000-0000-4000-8000-000000000002'
};
const stock = { id: 's', kind: 'stock', seq: 1, data: { id: 's' } };
const batch = { id: 'b', kind: 'stock_batch', seq: 1, data: { id: 'b' } };
function api(versions, rows, onPage = () => {}) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      assert.equal(name, 'get_household_domain_state');
      assert.equal(args.p_household_id, scope.householdId);
      calls.push('version');
      return { data: { householdId: scope.householdId, domainVersion: versions.shift() }, error: null };
    },
    from(table) {
      assert.equal(table, 'household_items');
      let cursor;
      const query = {
        select() { return query; }, eq() { return query; }, limit() { return query; },
        gt(_, value) { cursor = value; return query; },
        async order() {
          calls.push('page');
          onPage();
          return { data: cursor ? [] : rows, error: null };
        }
      };
      return query;
    }
  };
}
const active = () => true;

test('loads the detected v1 domain, preserving the original row', async () => {
  const client = api([1, 1, 1], [stock]);
  assert.deepEqual(await readStableDomainSnapshot(client, scope, { isCurrent: active }), { domainVersion: 1, rows: [stock] });
});

test('loads v2 independently even if the authoritative inventory is empty', async () => {
  for (const rows of [[batch], []]) {
    const client = api([2, 2, 2], rows);
    assert.deepEqual(await readStableDomainSnapshot(client, scope, { isCurrent: active }), { domainVersion: 2, rows });
    assert.ok(!client.calls.includes('legacy'));
  }
});

test('rejects a cutover during a scan instead of returning a mixed snapshot', async () => {
  await assert.rejects(readStableDomainSnapshot(api([1, 1, 2], [stock]), scope, { isCurrent: active }), /version changed/);
});

test('does not fall back to legacy when version detection fails', async () => {
  const client = api([undefined], [stock]);
  await assert.rejects(readStableDomainSnapshot(client, scope, { isCurrent: active }));
  assert.deepEqual(client.calls, ['version']);
});

test('cancels a scan when the active load changes', async () => {
  let current = true;
  const client = api([2, 2], [batch], () => { current = false; });
  assert.equal(await readStableDomainSnapshot(client, scope, { isCurrent: () => current }), null);
});

test('only v1 can initialize legacy data and the guard never writes', async () => {
  await assertLegacyDomain(api([1], []), scope, active);
  const migrated = api([2], []);
  await assert.rejects(assertLegacyDomain(migrated, scope, active), /version changed/);
  assert.deepEqual(migrated.calls, ['version']);
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('coalesces Realtime changes and publishes only a stable revision', async () => {
  const gate = deferred();
  let revision = 0;
  let reads = 0;
  const published = [];
  const refresh = createDomainRefresh({
    isCurrent: active, getRevision: () => revision,
    read: async () => (++reads === 1 ? gate.promise : { domainVersion: 2, rows: [batch] }),
    publish: snapshot => published.push(snapshot), fail: error => { throw error; }
  });
  const first = refresh();
  await Promise.resolve();
  revision++;
  const second = refresh();
  gate.resolve({ domainVersion: 1, rows: [stock] });
  await Promise.all([first, second]);
  assert.equal(reads, 2);
  assert.deepEqual(published, [{ domainVersion: 2, rows: [batch] }]);
});

test('does not publish a late snapshot after household or session change', async () => {
  const gate = deferred();
  let current = true;
  const published = [];
  const refresh = createDomainRefresh({ isCurrent: () => current, getRevision: () => 0,
    read: () => gate.promise, publish: value => published.push(value), fail: error => { throw error; } });
  const pending = refresh();
  current = false;
  gate.resolve({ domainVersion: 2, rows: [batch] });
  await pending;
  assert.deepEqual(published, []);
});

test('fails closed after a read error instead of publishing stale data', async () => {
  const errors = [];
  const refresh = createDomainRefresh({ isCurrent: active, getRevision: () => 0,
    read: async () => { throw new Error('version unavailable'); }, publish: () => assert.fail('unexpected publish'),
    fail: error => errors.push(error.message) });
  await refresh();
  assert.deepEqual(errors, ['version unavailable']);
});
