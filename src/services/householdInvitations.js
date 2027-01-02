function checkedInvitation(result) {
  if (result?.error) throw result.error;
  const data = result?.data;
  if (!data || !['owner', 'member'].includes(data.role) ||
      typeof data.revision !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.revision) ||
      !(data.code === null || (typeof data.code === 'string' && data.code.length > 0 && data.code.length <= 128))) {
    throw new Error('Unconfirmed household invitation');
  }
  return { role: data.role, code: data.code, revision: data.revision };
}

export async function readHouseholdInvitation(client, householdId) {
  return checkedInvitation(await client.rpc('get_household_invitation', { p_household_id: householdId }));
}

export async function changeHouseholdInvitation(client, householdId, expectedRevision, enable) {
  const saved = checkedInvitation(await client.rpc('change_household_invitation', {
    p_household_id: householdId, p_expected_revision: expectedRevision, p_enable: enable
  }));
  if (saved.role !== 'owner' || saved.revision === expectedRevision || (enable ? !saved.code : saved.code !== null)) {
    throw new Error('Unconfirmed invitation change');
  }
  return saved;
}
