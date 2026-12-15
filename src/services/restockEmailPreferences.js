function decodePreference(data) {
  if (typeof data?.enabled !== 'boolean' || typeof data?.verified !== 'boolean') {
    throw new Error('Invalid restock email preference');
  }
  return { enabled: data.enabled, verified: data.verified };
}

export async function readRestockEmailPreference(client, householdId) {
  const { data, error } = await client.rpc('get_restock_email_preference', { p_household_id: householdId });
  if (error) throw error;
  return decodePreference(data);
}

export async function saveRestockEmailPreference(client, householdId, enabled) {
  if (typeof enabled !== 'boolean') throw new Error('Invalid restock email preference');
  const { data, error } = await client.rpc('set_restock_email_preference', {
    p_household_id: householdId, p_enabled: enabled
  });
  if (error) throw error;
  const saved = decodePreference(data);
  if (saved.enabled !== enabled) throw new Error('Unconfirmed restock email preference');
  return saved;
}
