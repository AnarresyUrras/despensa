// Deliberately limited facade for direct Settings, promotions, food budget
// and consumption-rule components, not a stand-in for an arbitrary client.
const scopedRpcNames = Object.freeze({
  save_inventory_consumption_rule_checked: 'membership_save_inventory_consumption_rule_checked',
  delete_inventory_consumption_rule: 'membership_delete_inventory_consumption_rule',
  get_restock_email_preference: 'membership_get_restock_email_preference',
  set_restock_email_preference: 'membership_set_restock_email_preference',
  save_active_promotion: 'membership_save_active_promotion',
  save_household_food_budget: 'membership_save_household_food_budget',
  get_household_invitation: 'membership_get_household_invitation',
  change_household_invitation: 'membership_change_household_invitation',
  get_household_membership: 'membership_get_household_membership',
  transfer_household_ownership: 'membership_transfer_household_ownership'
});
const readable = new Set(['inventory_consumption_rules', 'household_food_budget', 'active_promotions']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

export function membershipSettingsClient(client, { enabled, householdId, membershipId }) {
  if (!enabled || !client) return client;
  function requireScope() {
    if (!uuid.test(membershipId ?? '') || !uuid.test(householdId ?? '')) {
      throw new Error('Membership instance not confirmed');
    }
  }
  return {
    rpc(name, args) {
      requireScope();
      if (!Object.hasOwn(scopedRpcNames, name) || args?.p_household_id !== householdId) {
        throw new Error('Unsupported membership settings request');
      }
      return client.rpc(scopedRpcNames[name], { ...args, p_membership_id: membershipId });
    },
    from(table) {
      requireScope();
      if (!readable.has(table)) throw new Error('Unsupported membership settings relation');
      // These views are read-only through existing RLS; don't expose upsert,
      // delete or any other unguarded write on the narrowed client.
      return { select: (...args) => client.from(table).select(...args) };
    }
  };
}
