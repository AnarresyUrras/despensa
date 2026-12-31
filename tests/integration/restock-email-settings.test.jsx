import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HouseholdSettings } from '../../src/features/household/HouseholdSettings.jsx';

const household = { id: 'fictional-home', name: 'Fictional home' };
const setup = (rpc, props = {}) => render(<HouseholdSettings cloudEnabled signedIn household={household} client={{ rpc: (name, args) => name === 'get_household_invitation'
  ? Promise.resolve({ data: { role: 'member', code: null, revision: '00000000-0000-4000-8000-000000000001' } }) : rpc(name, args) }} {...props}/>);
const checkbox = () => screen.getByRole('checkbox', { name: 'E-Mail-Hinweise' });
const result = (enabled, verified = true) => ({ data: { enabled, verified }, error: null });

test('opt-in is off initially, saves only after action, and supports opt-out', async () => {
  const rpc = vi.fn().mockResolvedValueOnce(result(false)).mockResolvedValueOnce(result(true)).mockResolvedValueOnce(result(false));
  setup(rpc);
  await waitFor(() => expect(checkbox().checked).toBe(false));
  expect(rpc).toHaveBeenCalledTimes(1);
  fireEvent.click(checkbox());
  await waitFor(() => expect(checkbox().checked).toBe(true));
  expect(rpc).toHaveBeenLastCalledWith('set_restock_email_preference', { p_household_id: household.id, p_enabled: true });
  fireEvent.click(checkbox());
  await waitFor(() => expect(checkbox().checked).toBe(false));
  expect(rpc).toHaveBeenLastCalledWith('set_restock_email_preference', { p_household_id: household.id, p_enabled: false });
});
test('unverified members cannot opt in and local mode has no email controls', async () => {
  const rpc = vi.fn().mockResolvedValue(result(false, false));
  const { unmount } = setup(rpc);
  await waitFor(() => expect(checkbox().disabled).toBe(true));
  expect(screen.getByText('Bitte bestätige zuerst deine E-Mail-Adresse.')).toBeTruthy();
  unmount();
  setup(rpc, { cloudEnabled: false });
  expect(screen.queryByRole('checkbox', { name: 'E-Mail-Hinweise' })).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
});
test('ambiguous writes require reload before another change', async () => {
  const rpc = vi.fn().mockResolvedValueOnce(result(false)).mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce(result(true));
  setup(rpc);
  await waitFor(() => expect(checkbox().checked).toBe(false));
  fireEvent.click(checkbox());
  await screen.findByText('Speichern nicht bestätigt. Bitte neu laden.');
  expect(screen.queryByRole('checkbox', { name: 'E-Mail-Hinweise' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
  await waitFor(() => expect(checkbox().checked).toBe(true));
  expect(rpc).toHaveBeenLastCalledWith('get_restock_email_preference', { p_household_id: household.id });
});
