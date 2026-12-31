import { describe, it, expect, vi } from 'vitest';
import { membershipSettingsClient } from '../../src/services/membershipSettingsClient.js';
const householdId = '00000000-0000-4000-8000-000000000001';
const membershipId = '00000000-0000-4000-8000-000000000002';
const args = { p_household_id: householdId };
describe('narrow membership settings facade', () => {
  const names = ['save_inventory_consumption_rule_checked','delete_inventory_consumption_rule','get_restock_email_preference','set_restock_email_preference','save_active_promotion','save_household_food_budget','get_household_invitation','change_household_invitation','get_household_membership','transfer_household_ownership'];
  it('passes legacy through unchanged only if experimental scope is disabled', () => {
    const client = { rpc: vi.fn() };
    expect(membershipSettingsClient(client, { enabled: false, householdId, membershipId })).toBe(client);
  });
  it.each(names)('pins %s with no fallback even on a server rejection', async name => {
    const error = { code:'42501' };
    const client = { rpc: vi.fn().mockResolvedValue({ error }) };
    const scoped = membershipSettingsClient(client, { enabled:true, householdId, membershipId });
    expect(await scoped.rpc(name, { ...args, p_membership_id:'malicious override' })).toEqual({ error });
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith('membership_'+name, { ...args,p_membership_id:membershipId });
  });
  it('rejects unconfirmed scope, mismatched household and other methods without calling the client', () => {
    const client = { rpc: vi.fn(), from: vi.fn() };
    const absent = membershipSettingsClient(client,{ enabled:true,householdId,membershipId:null });
    expect(()=>absent.rpc('get_household_invitation',args)).toThrow('not confirmed');
    expect(()=>absent.from('active_promotions')).toThrow('not confirmed');
    const scoped = membershipSettingsClient(client,{ enabled:true,householdId,membershipId });
    expect(()=>scoped.rpc('delete_household',args)).toThrow('Unsupported');
    expect(()=>scoped.rpc('get_household_invitation',{p_household_id:membershipId})).toThrow('Unsupported');
    expect(()=>scoped.from('household_items')).toThrow('Unsupported');
    expect(client.rpc).not.toHaveBeenCalled();expect(client.from).not.toHaveBeenCalled();
  });
  it('exposes only select for the three allowed RLS relations', () => {
    const select=vi.fn().mockReturnValue('read');
    const client={from:vi.fn().mockReturnValue({select,upsert:vi.fn()})};
    const scoped=membershipSettingsClient(client,{enabled:true,householdId,membershipId});
    for(const table of ['inventory_consumption_rules','household_food_budget','active_promotions']){
      const relation=scoped.from(table);
      expect(Object.keys(relation)).toEqual(['select']);
      expect(relation.select('id')).toBe('read');
      expect(client.from).toHaveBeenLastCalledWith(table);
    }
  });
});
