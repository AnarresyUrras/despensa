import { act, renderHook, waitFor, cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useNotificationCenter } from '../../src/features/notifications/useNotificationCenter.js';
import { readPersonalNotifications, writeNotificationPreferences, writeNotificationState } from '../../src/features/notifications/notificationPersistence.js';
import { defaultNotificationPreferences } from '../../src/features/notifications/notificationRules.js';
afterEach(cleanup);
vi.mock('../../src/features/inventory/useHouseholdConsumptionRules.js', () => ({
  useHouseholdConsumptionRules: () => ({ confirmed: false, retry: () => {} })
}));
const householdId = 'fictional-home', userId = 'fictional-user';
const value = { ...defaultNotificationPreferences, expiryDays: 4 };
const state = { status: 'read', changedAt: '2026-12-31T12:00:00Z', until: null };
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
test('typed notification operations carry the exact instance and never fallback after denial', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
  const client = { rpc, from: vi.fn() };
  expect(await readPersonalNotifications(client, householdId, userId, 'old')).toMatchObject({ preferences: defaultNotificationPreferences });
  expect(rpc.mock.calls).toEqual([
    ['membership_read_notification_preferences', { p_household_id: householdId, p_membership_id: 'old' }],
    ['membership_read_notification_states', { p_household_id: householdId, p_membership_id: 'old', p_after: null }]
  ]);
  rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
  await expect(writeNotificationPreferences(client, householdId, userId, value, 'old')).rejects.toMatchObject({ code: '42501' });
  await expect(writeNotificationState(client, householdId, userId, 'notice', state, 'old')).rejects.toMatchObject({ code: '42501' });
  expect(rpc.mock.calls.at(-1)).toEqual(['membership_write_notification_state', {
    p_household_id: householdId, p_membership_id: 'old', p_notification_key: 'notice',
    p_status: 'read', p_changed_at: state.changedAt, p_snoozed_until: null
  }]);
  await expect(writeNotificationPreferences(client, householdId, userId, value, null)).rejects.toThrow('not confirmed');
  expect(client.from).not.toHaveBeenCalled();
});
test('late retired write cannot unlock or replace a new membership write', async () => {
  const old = deferred(), current = deferred();
  const client = { rpc: vi.fn((name, args) => name.startsWith('membership_read')
    ? Promise.resolve({ data: [], error: null }) : args.p_membership_id === 'old' ? old.promise : current.promise) };
  const initialProps = { client, householdId, userId, membershipId: 'old', ready: true, enabled: true };
  const { result, rerender } = renderHook(props => useNotificationCenter(props), { initialProps });
  await waitFor(() => expect(result.current.canWrite).toBe(true));
  const retiredHandler = result.current.setPreferences;
  let previousWrite;
  act(() => { previousWrite = retiredHandler({ ...value, expiryDays: 8 }); });
  expect(result.current.saving).toBe(true);
  rerender({ ...initialProps, membershipId: null, ready: false });
  expect(result.current.ready).toBe(false);
  expect(result.current.canWrite).toBe(false);
  rerender({ ...initialProps, membershipId: 'new' });
  await waitFor(() => expect(result.current.canWrite).toBe(true));
  expect(await retiredHandler(value)).toBe(false);
  let nextWrite;
  act(() => { nextWrite = result.current.setPreferences(value); });
  expect(result.current.saving).toBe(true);
  await act(async () => { old.resolve({ data: true, error: null }); expect(await previousWrite).toBe(false); });
  expect(result.current.saving).toBe(true);
  expect(result.current.preferences.expiryDays).toBe(14);
  await act(async () => { current.resolve({ data: true, error: null }); expect(await nextWrite).toBe(true); });
  expect(result.current.saving).toBe(false);
  expect(client.rpc.mock.calls.filter(([name]) => name.startsWith('membership_write'))).toHaveLength(2);
});
test('late read from a retired instance cannot replace the active preferences', async () => {
  const old = deferred();
  const client = { rpc: vi.fn((name, args) => name === 'membership_read_notification_preferences'
    ? args.p_membership_id === 'old' ? old.promise : Promise.resolve({ data: [{ expiry_days: 3 }], error: null })
    : Promise.resolve({ data: [], error: null })) };
  const initialProps = { client, householdId, userId, membershipId: 'old', ready: true, enabled: true };
  const { result, rerender } = renderHook(props => useNotificationCenter(props), { initialProps });
  rerender({ ...initialProps, membershipId: 'new' });
  await waitFor(() => expect(result.current.preferences?.expiryDays).toBe(3));
  await act(async () => old.resolve({ data: [{ expiry_days: 8 }], error: null }));
  expect(result.current.preferences.expiryDays).toBe(3);
});
