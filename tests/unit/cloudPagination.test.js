import { describe, expect, test } from 'vitest';
import { loadHouseholdPages, readExpectedRows, waitForCloudSubscription } from '../../src/services/cloudPagination.js';

const householdId = 'fictional-household';
const fixtures = n => Array.from({ length: n }, (_, i) => {
  const id = 'row-' + String(i).padStart(6, '0');
  return { id, kind: 'stock', data: { id }, seq: n - i };
});

function fakeClient(rows, { cap = 1000, transform = x => x, failAt = 0 } = {}) {
  const requests = [];
  return {
    requests,
    from(table) {
      let cursor = null;
      let limit = Infinity;
      let household;
      let fields;
      let options;
      const query = {
        select(columns, opts) { fields = columns; options = opts; return query; },
        eq(key, value) { expect(key).toBe('household_id'); household = value; return query; },
        gt(key, value) { expect(key).toBe('id'); cursor = value; return query; },
        limit(value) { limit = value; return query; },
        async order(key, opts) {
          expect(table).toBe('household_items');
          expect(household).toBe(householdId);
          expect(fields).toBe('id,kind,data,seq');
          expect(key).toBe('id');
          expect(opts).toEqual({ ascending: true });
          requests.push({ cursor, limit });
          if (requests.length === failAt) return { error: { message: 'Page failed' } };
          const page = rows.filter(r => cursor === null || r.id > cursor).slice(0, Math.min(cap, limit));
          return { data: transform(page, requests.length), error: null };
        },
        async in(key, ids) {
          expect(key).toBe('id');
          expect(household).toBe(householdId);
          expect(options).toEqual({ count: 'exact' });
          requests.push({ ids });
          if (requests.length === failAt) return { error: { message: 'Page failed' } };
          const found = rows.filter(r => ids.includes(r.id));
          return { data: found.slice(0, cap), count: found.length, error: null };
        }
      };
      return query;
    }
  };
}

describe('DB-04: keyset pagination', () => {
  test.each([0, 1, 499, 500, 501, 999, 1000, 1001, 5000])('loads %i records exactly once, in original sequence order', async n => {
    const rows = fixtures(n);
    const client = fakeClient(rows);
    const result = await loadHouseholdPages(client, householdId);
    expect(result).toEqual([...rows].reverse());
    expect(client.requests).toHaveLength(Math.ceil(n / 500) + 1);
  });

  test('continues past short pages when the server limit is smaller than the requested page size', async () => {
    const rows = fixtures(25);
    const client = fakeClient(rows, { cap: 7 });
    expect(await loadHouseholdPages(client, householdId, { pageSize: 10 })).toHaveLength(25);
    expect(client.requests).toHaveLength(5);
  });

  test('deduplicates repeated IDs without losing valid later rows', async () => {
    const rows = fixtures(3);
    const client = fakeClient(rows, { transform: (page, n) => n === 1 ? [page[0], ...page] : page });
    expect(await loadHouseholdPages(client, householdId, { pageSize: 2 })).toEqual([...rows].reverse());
  });

  test('rejects a repeated cursor rather than looping forever or publishing partial rows', async () => {
    const rows = fixtures(3);
    const client = fakeClient(rows, { transform: (_page, _n) => rows.slice(0, 2) });
    await expect(loadHouseholdPages(client, householdId)).rejects.toThrow('Cloud-Paginierung');
  });

  test('rejects a malformed row rather than silently dropping it', async () => {
    const client = fakeClient(fixtures(3), { transform: page => page.map(row => ({ ...row, kind: 'invalid' })) });
    await expect(loadHouseholdPages(client, householdId)).rejects.toThrow('Ungültige Cloud-Antwort');
  });

  test('rejects the entire load when a later page fails', async () => {
    const client = fakeClient(fixtures(1001), { failAt: 2 });
    await expect(loadHouseholdPages(client, householdId)).rejects.toMatchObject({ message: 'Page failed' });
    expect(client.requests).toHaveLength(2);
  });

  test('stops issuing requests when the household session is no longer current', async () => {
    let current = true;
    const client = fakeClient(fixtures(10), { transform: page => { current = false; return page; } });
    expect(await loadHouseholdPages(client, householdId, { pageSize: 2, isCurrent: () => current })).toBeNull();
    expect(client.requests).toHaveLength(1);
  });

  test('rejects invalid page sizes', async () => {
    const client = fakeClient(fixtures(1));
    await expect(loadHouseholdPages(client, householdId, { pageSize: 0 })).rejects.toThrow('Invalid page size');
    expect(client.requests).toHaveLength(0);
  });
});

describe('DB-04: targeted reconciliation', () => {
  test('splits truncated results rather than classifying absent pages as deletions', async () => {
    const rows = fixtures(125);
    const expected = new Map(rows.map(r => [r.id, r.kind]));
    expected.set('deleted-row', 'stock');
    const client = fakeClient(rows, { cap: 17 });
    const result = await readExpectedRows(client, householdId, expected);
    expect(result.rows).toHaveLength(125);
    expect(result.missing).toEqual([['deleted-row', 'stock']]);
    expect(client.requests.length).toBeGreaterThan(2);
  });

  test('rejects all results when a later reconciliation request fails', async () => {
    const rows = fixtures(125);
    const expected = new Map(rows.map(r => [r.id, r.kind]));
    const client = fakeClient(rows, { failAt: 2 });
    await expect(readExpectedRows(client, householdId, expected)).rejects.toMatchObject({ message: 'Page failed' });
  });
});

describe('DB-04: subscription lifecycle', () => {
  test('resolves only on a confirmed subscription', async () => {
    let status;
    const seen = [];
    const subscription = waitForCloudSubscription({ subscribe(callback) { status = callback; } }, s => seen.push(s));
    status('SUBSCRIBED');
    await subscription.ready;
    expect(seen).toEqual(['SUBSCRIBED']);
  });

  test('rejects on cancellation', async () => {
    const subscription = waitForCloudSubscription({ subscribe() {} }, () => {});
    subscription.cancel();
    await expect(subscription.ready).rejects.toThrow('abgebrochen');
  });

  test('rejects if confirmation never arrives', async () => {
    const subscription = waitForCloudSubscription({ subscribe() {} }, () => {}, 1);
    await expect(subscription.ready).rejects.toThrow('nicht bestätigt');
  });
});
