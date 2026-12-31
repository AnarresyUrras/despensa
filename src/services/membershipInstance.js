const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const lost = { status: 'lost' };
const unavailable = { status: 'unavailable' };
const denied = error => [401, 403].includes(Number(error?.status)) || ['PGRST301', '42501'].includes(error?.code);

// A fresh Auth identity and an exact RLS-protected membership read are required.
// A cache, a connected Realtime channel or a session alone cannot prove access.
export async function readMembershipInstance(client, householdId, userId, { timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      (async () => {
        const identity = await client.auth.getUser();
        if (controller.signal.aborted) return unavailable;
        if (identity.error) return denied(identity.error) ? lost : unavailable;
        if (identity.data?.user?.id !== userId) return lost;
        const response = await client.from('household_members')
          .select('household_id,user_id,membership_id')
          .eq('household_id', householdId).eq('user_id', userId)
          .abortSignal(controller.signal).maybeSingle();
        if (controller.signal.aborted) return unavailable;
        if (response.error) return denied(response.error) ? lost : unavailable;
        if (!response.data) return lost;
        const row = response.data;
        if (row.household_id !== householdId || row.user_id !== userId || !uuid.test(row.membership_id ?? '')) return unavailable;
        return { status: 'ready', membershipId: row.membership_id };
      })(),
      new Promise(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(unavailable); }, timeoutMs);
      })
    ]);
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function privateMembershipChannel(client, membershipId, onInvalidate) {
  if (!uuid.test(membershipId ?? '')) throw new Error('Membership instance not confirmed');
  return client.channel('household-sync:' + membershipId, { config: { private: true } })
    .on('broadcast', { event: 'invalidate' }, () => onInvalidate());
}
