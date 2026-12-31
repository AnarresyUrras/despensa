const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function checkedMembership(result) {
  if (result?.error) throw result.error;
  const data = result?.data;
  if (!data || typeof data.revision !== 'string' || !uuidPattern.test(data.revision) ||
      !Array.isArray(data.members) || !data.members.length ||
      data.members.some(member => !member || typeof member.id !== 'string' || !uuidPattern.test(member.id) ||
        !['owner', 'member'].includes(member.role) || typeof member.self !== 'boolean') ||
      new Set(data.members.map(member => member.id)).size !== data.members.length ||
      data.members.filter(member => member.self).length !== 1 ||
      data.members.filter(member => member.role === 'owner').length !== 1) {
    throw new Error('Unconfirmed household membership');
  }
  return { revision: data.revision, members: data.members.map(({ id, role, self }) => ({ id, role, self })) };
}

export async function readHouseholdMembership(client, householdId) {
  return checkedMembership(await client.rpc('get_household_membership', { p_household_id: householdId }));
}

export async function transferHouseholdOwnership(client, householdId, expectedRevision, targetMembershipId) {
  const saved = checkedMembership(await client.rpc('transfer_household_ownership', {
    p_household_id: householdId, p_expected_revision: expectedRevision,
    p_target_membership_id: targetMembershipId
  }));
  if (saved.revision === expectedRevision || saved.members.find(member => member.self)?.role !== 'member' ||
      saved.members.find(member => member.id === targetMembershipId)?.role !== 'owner') {
    throw new Error('Unconfirmed household ownership transfer');
  }
  return saved;
}
