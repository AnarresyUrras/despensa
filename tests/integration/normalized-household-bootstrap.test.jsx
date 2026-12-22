import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { canCreateNormalizedHouseholds, useHousehold } from '../../src/features/household/useHousehold.js';

const { client } = vi.hoisted(() => ({ client: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../../src/services/supabaseClient.js', () => ({ supabase: client }));

const home = { id: 'fixture-household', name: 'Fictional home', join_code: 'EXAMPLE12' };

function setup(options = {}) {
  const deps = {
    userId: 'fixture-user', sessionVersion: 0,
    activeUserRef: { current: 'fixture-user' }, sessionEpochRef: { current: 1 },
    setBusy: vi.fn(), setMessage: vi.fn(), loadCloud: vi.fn(), isHouseholdChangeBlocked: () => false,
    ...options
  };
  return { ...renderHook(() => useHousehold(deps)), deps };
}

beforeEach(() => {
  vi.clearAllMocks();
  client.rpc.mockResolvedValue({ data: home.id, error: null });
  client.from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: home, error: null })
    };
    return query;
  });
});

test('opts in only when the durable v2 transport is explicitly enabled', () => {
  expect(canCreateNormalizedHouseholds()).toBe(false);
  expect(canCreateNormalizedHouseholds({ optedIn: true, normalizedStorageEnabled: true })).toBe(false);
  expect(canCreateNormalizedHouseholds({ optedIn: true, outboxEnabled: true })).toBe(false);
  expect(canCreateNormalizedHouseholds({ optedIn: true, outboxEnabled: true, mixedStorageEnabled: true })).toBe(true);
  expect(canCreateNormalizedHouseholds({ optedIn: true, outboxEnabled: true, normalizedStorageEnabled: true })).toBe(true);
  expect(canCreateNormalizedHouseholds({ outboxEnabled: true, normalizedStorageEnabled: true })).toBe(false);
});

test.each([
  [undefined, 'create_household'],
  [false, 'create_household'],
  [true, 'create_normalized_household']
])('uses the expected create RPC when normalized bootstrap is %s', async (createHomesInV2, workflow) => {
  const { result, deps } = setup({ createHomesInV2 });
  await act(async () => { result.current.setHouseName('Fictional home'); });
  await act(async () => { await result.current.createHome(); });
  expect(client.rpc).toHaveBeenCalledExactlyOnceWith(workflow, { household_name: 'Fictional home' });
  expect(result.current.household).toEqual(home);
  expect(deps.loadCloud).toHaveBeenCalledExactlyOnceWith(home.id, 'fixture-user');
});

test('keeps the existing join RPC under the normalized bootstrap flag', async () => {
  const { result, deps } = setup({ createHomesInV2: true });
  await act(async () => { result.current.setJoinCode(' example12 '); });
  await act(async () => { await result.current.joinHome(); });
  expect(client.rpc).toHaveBeenCalledExactlyOnceWith('join_household', { invite_code: 'EXAMPLE12' });
  expect(deps.loadCloud).toHaveBeenCalledExactlyOnceWith(home.id, 'fixture-user');
});

test('fails closed without falling back when the normalized RPC is unavailable', async () => {
  client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'RPC unavailable' } });
  const { result, deps } = setup({ createHomesInV2: true });
  await waitFor(() => expect(result.current.membershipStatus).toBe('none'));
  await act(async () => { await result.current.createHome(); });
  expect(client.rpc).toHaveBeenCalledTimes(1);
  expect(deps.setMessage).toHaveBeenCalledWith('RPC unavailable');
  expect(deps.loadCloud).not.toHaveBeenCalled();
  expect(result.current.membershipStatus).toBe('unavailable');
  await act(async () => { await result.current.createHome(); });
  expect(client.rpc).toHaveBeenCalledTimes(1);
});
