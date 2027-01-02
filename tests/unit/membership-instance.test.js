import { describe, test, expect, vi } from 'vitest';
import { readMembershipInstance, privateMembershipChannel } from '../../src/services/membershipInstance.js';
const householdId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const membershipId = '00000000-0000-4000-8000-000000000003';
const row = { household_id: householdId, user_id: userId, membership_id: membershipId };
function mockClient(response = { data: row, error: null }) {
  const query = { select: vi.fn(() => query), eq: vi.fn(() => query), abortSignal: vi.fn(() => query), maybeSingle: vi.fn(async () => response) };
  const client = { auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) }, from: vi.fn(() => query) };
  return { client, query };
}
describe('private membership verification', () => {
  test('queries only own exact active membership after verifying Auth', async () => {
    const { client, query } = mockClient();
    expect(await readMembershipInstance(client, householdId, userId)).toEqual({ status: 'ready', membershipId });
    expect(query.eq.mock.calls).toEqual([['household_id', householdId], ['user_id', userId]]);
    expect(client.auth.getUser).toHaveBeenCalledOnce();
  });
  test.each([{ data: null, error: null }, { data: null, error: { status: 401 } }])('denies revoked membership or authorization', async response => {
    const { client } = mockClient(response);
    expect(await readMembershipInstance(client, householdId, userId)).toEqual({ status: 'lost' });
  });
  test.each([{ ...row, membership_id: null }, { ...row, user_id: 'wrong' }])('rejects malformed or mis-scoped response', async data => {
    const { client } = mockClient({ data, error: null });
    expect(await readMembershipInstance(client, householdId, userId)).toEqual({ status: 'unavailable' });
  });
  test('bounds a stuck Auth request without reading membership', async () => {
    const { client } = mockClient();
    let release;
    client.auth.getUser.mockReturnValue(new Promise(resolve => { release = resolve; }));
    expect(await readMembershipInstance(client, householdId, userId, { timeoutMs: 1 })).toEqual({ status: 'unavailable' });
    release({ data: { user: { id: userId } }, error: null });
    await Promise.resolve();
    expect(client.from).not.toHaveBeenCalled();
  });
  test('private broadcast callback exposes no message data', () => {
    const channel = { on: vi.fn(() => channel) };
    const client = { channel: vi.fn(() => channel) };
    const invalidate = vi.fn();
    privateMembershipChannel(client, membershipId, invalidate);
    expect(client.channel).toHaveBeenCalledWith('household-sync:' + membershipId, { config: { private: true } });
    channel.on.mock.calls[0][2]({ payload: { untrusted: true } });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith();
    expect(() => privateMembershipChannel(client, 'unknown', invalidate)).toThrow();
  });
});
