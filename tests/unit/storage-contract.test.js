import { readFile } from 'node:fs/promises';
import { describe, expect, test, vi } from 'vitest';
import { assessLegacyStorageContract, fetchHouseholdStorageContract } from '../../src/services/storageContract.js';
import { classifyOutboxError } from '../../src/services/outbox/operationLifecycle.js';

describe('BUG-143 storage compatibility contract', () => {
  test('allows only a known active legacy contract', () => {
    expect(assessLegacyStorageContract({ version: 1, writesPaused: false }))
      .toEqual({ status: 'ready', version: 1 });
    expect(assessLegacyStorageContract({ version: 1, writesPaused: true }))
      .toEqual({ status: 'paused', version: 1 });
    expect(assessLegacyStorageContract({ version: 2, writesPaused: false }))
      .toEqual({ status: 'unsupported', version: 2 });
    expect(assessLegacyStorageContract({ version: 42, writesPaused: true }))
      .toEqual({ status: 'unsupported', version: 42 });
  });

  test.each([null, {}, { version: '1', writesPaused: false }, { version: 1 }, { version: 0, writesPaused: false },
    { version: 1, writesPaused: 'false' }, { version: 1.5, writesPaused: false }])('fails closed for malformed contracts: %j', data => {
    expect(assessLegacyStorageContract(data)).toEqual({ status: 'unavailable' });
  });

  test('reads one explicitly scoped contract through the membership-gated RPC', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: { version: 1, writesPaused: false }, error: null }) };
    expect(await fetchHouseholdStorageContract(client, 'fictional-household')).toEqual({ status: 'ready', version: 1 });
    expect(client.rpc).toHaveBeenCalledWith('get_household_storage_contract', { p_household_id: 'fictional-household' });
  });

  test('does not interpret missing RPC, denied access or transport error as permission to write', async () => {
    for (const rpc of [
      vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202' } }),
      vi.fn().mockResolvedValue({ data: { version: 1, writesPaused: false }, error: { code: '42501' } }),
      vi.fn().mockRejectedValue(new Error('network'))
    ]) expect(await fetchHouseholdStorageContract({ rpc }, 'fictional-household')).toEqual({ status: 'unavailable' });
  });

  test('recognizes maintenance and upgrade rejection as retained, uncertain outbox work', () => {
    expect(classifyOutboxError({ code: 'PT423', status: 423, message: 'private' }))
      .toEqual({ kind: 'unknown', code: 'STORAGE_WRITES_PAUSED' });
    expect(classifyOutboxError({ code: 'PT426', status: 426 }))
      .toEqual({ kind: 'unknown', code: 'STORAGE_SCHEMA_UNSUPPORTED' });
  });

  test('declares a write gate on legacy rows and all inventory-dependent persistence paths', async () => {
    const sql = await readFile(new URL('../../supabase/migrations/20261217_storage_contract_gate.sql', import.meta.url), 'utf8');
    for (const table of ['household_items', 'household_data', 'inventory_operations',
      'inventory_consumption_rules', 'inventory_restock_episodes']) {
      expect(sql).toMatch(new RegExp('BEFORE INSERT OR UPDATE OR DELETE ON public\\.' + table));
    }
    expect(sql).toContain("FOR SHARE");
    expect(sql).toContain("USING ERRCODE = 'PT423'");
    expect(sql).toContain("USING ERRCODE = 'PT426'");
  });
});
