import { describe, expect, test, vi } from 'vitest';
import { readHouseholdConsumptionRules } from '../../src/services/consumptionRules.js';

const row = (stock_id, household_id = 'home') => ({ household_id, stock_id, revision: 'r1', stock_unit: 'Dosen',
  processed_occurrences: 0, start_date: '2026-01-01', quantity: 2, interval_count: 1,
  interval_unit: 'day', minimum_stock: 12, enabled: true, notifications_enabled: true });

function clientFor(...pages) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), order: vi.fn() };
  for (const data of pages) query.order.mockResolvedValueOnce({ data, error: null });
  return { client: { from: vi.fn().mockReturnValue(query) }, query };
}

describe('PET-01 household rule snapshot', () => {
  test('reads every page even when the server returns fewer rows than requested', async () => {
    const { client, query } = clientFor([row('a')], [row('b')], []);
    const rules = await readHouseholdConsumptionRules(client, 'home');
    expect([...rules.keys()]).toEqual(['a', 'b']);
    expect(rules.get('b').quantity).toBe(2);
    expect(query.eq.mock.calls).toEqual(Array(3).fill(['household_id', 'home']));
    expect(query.gt.mock.calls).toEqual([['stock_id', 'a'], ['stock_id', 'b']]);
  });
  test('returns a confirmed empty snapshot after deletion', async () => {
    const { client } = clientFor([]);
    expect(await readHouseholdConsumptionRules(client, 'home')).toEqual(new Map());
  });
  test('rejects rows from another household and repeated cursors', async () => {
    await expect(readHouseholdConsumptionRules(clientFor([row('a', 'other')]).client, 'home')).rejects.toThrow();
    await expect(readHouseholdConsumptionRules(clientFor([row('a')], [row('a')]).client, 'home')).rejects.toThrow();
  });
  test('does not publish a partial snapshot if the request fails', async () => {
    const { client, query } = clientFor([row('a')]);
    query.order.mockResolvedValueOnce({ data: null, error: new Error('network') });
    await expect(readHouseholdConsumptionRules(client, 'home')).rejects.toThrow('network');
  });
  test('abandons a page from a superseded household scope', async () => {
    const { client } = clientFor([row('a')]);
    const isCurrent = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(await readHouseholdConsumptionRules(client, 'home', { isCurrent })).toBeNull();
    expect(client.from).toHaveBeenCalledTimes(1);
  });
});
