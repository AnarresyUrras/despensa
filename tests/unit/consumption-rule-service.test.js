import { describe, expect, it, vi } from 'vitest';
import { readConsumptionRule, saveConsumptionRule, deleteConsumptionRule } from '../../src/services/consumptionRules.js';

const rule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12, enabled: true, notificationsEnabled: true };
const row = { household_id: 'home', stock_id: 'food', revision: 'r1', stock_unit: 'Dosen', processed_occurrences: 0,
  start_date: rule.startDate, quantity: 2, interval_count: 1, interval_unit: 'day', minimum_stock: 12, enabled: true, notifications_enabled: true };

function reader(data, error = null) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data, error }) };
  return { client: { from: vi.fn().mockReturnValue(query) }, query };
}

describe('PET-01 rule persistence adapter', () => {
  it('scopes reads by household and stock and translates the confirmed row', async () => {
    const { client, query } = reader(row);
    expect(await readConsumptionRule(client, 'home', 'food')).toEqual({ ...rule, revision: 'r1', stockUnit: 'Dosen', processedOccurrences: 0 });
    expect(query.eq.mock.calls).toEqual([['household_id', 'home'], ['stock_id', 'food']]);
  });
  it('distinguishes no rule from a failed or foreign response', async () => {
    expect(await readConsumptionRule(reader(null).client, 'home', 'food')).toBeNull();
    await expect(readConsumptionRule(reader(null, new Error('network')).client, 'home', 'food')).rejects.toThrow('network');
    await expect(readConsumptionRule(reader({ ...row, household_id: 'other' }).client, 'home', 'food')).rejects.toThrow();
  });
  it('sends the displayed unit and expected revision with the validated rule', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: row, error: null }) };
    await saveConsumptionRule(client, 'home', 'food', 'Dosen', null, rule);
    expect(client.rpc).toHaveBeenCalledWith('save_inventory_consumption_rule_checked', {
      p_household_id: 'home', p_stock_id: 'food', p_expected_unit: 'Dosen', p_expected_revision: null, p_rule: rule
    });
  });
  it('does not accept an invalid receipt or retry a failed write', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: { ...row, stock_unit: 'Stück' }, error: null }) };
    await expect(saveConsumptionRule(client, 'home', 'food', 'Dosen', 'r1', rule)).rejects.toThrow();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
  it('deletes only the expected revision and rejects a malformed response', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };
    await deleteConsumptionRule(client, 'home', 'food', 'r1');
    expect(client.rpc).toHaveBeenCalledWith('delete_inventory_consumption_rule', {
      p_household_id: 'home', p_stock_id: 'food', p_expected_revision: 'r1'
    });
    client.rpc.mockResolvedValue({ data: null, error: null });
    await expect(deleteConsumptionRule(client, 'home', 'food', 'r1')).rejects.toThrow();
  });
});
