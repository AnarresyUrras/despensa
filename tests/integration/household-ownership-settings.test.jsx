import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { HouseholdOwnershipSettings } from '../../src/features/household/HouseholdOwnershipSettings.jsx';
import { defaultTranslator } from '../../src/i18n/index.js';

const initialRevision = '00000000-0000-4000-8000-000000000001';
const finalRevision = '00000000-0000-4000-8000-000000000002';
const ownerId = '00000000-0000-4000-8000-000000000003';
const memberId = '00000000-0000-4000-8000-000000000004';
const before = { revision: initialRevision, members: [
  { id: ownerId, role: 'owner', self: true },
  { id: memberId, role: 'member', self: false }
] };
const after = { revision: finalRevision, members: [
  { id: ownerId, role: 'member', self: true },
  { id: memberId, role: 'owner', self: false }
] };
const button = name => screen.getByRole('button', { name });
const open = () => fireEvent.click(button('Mitglieder anzeigen'));
afterEach(cleanup);

function mock({ initial = before, result = { data: after } } = {}) {
  const client = { rpc: vi.fn(async name => name === 'get_household_membership' ? { data: initial } : result) };
  const changed = vi.fn();
  render(<HouseholdOwnershipSettings client={client} householdId="fictional-house" t={defaultTranslator.t} onOwnershipChanged={changed}/>);
  return { client, changed };
}

describe('household ownership settings', () => {
  test('reads members on request, cancellation does not mutate, success updates roles', async () => {
    const { client, changed } = mock();
    expect(client.rpc).not.toHaveBeenCalled();
    open();
    await screen.findByText('Eigentümer/in · Du');
    expect(screen.getByText(memberId)).toBeTruthy();
    fireEvent.click(button('Eigentümerschaft übertragen'));
    expect(within(screen.getByRole('group')).getByText(memberId)).toBeTruthy();
    fireEvent.click(button('Abbrechen'));
    expect(client.rpc).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Eigentümerschaft übertragen'));
    fireEvent.click(button('Übertragung bestätigen'));
    await screen.findByText('Eigentümerschaft übertragen. Du bleibst Mitglied.');
    expect(client.rpc).toHaveBeenLastCalledWith('transfer_household_ownership', {
      p_household_id: 'fictional-house', p_expected_revision: initialRevision,
      p_target_membership_id: memberId
    });
    expect(screen.getByText('Mitglied · Du')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Eigentümerschaft übertragen' })).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
  });

  test('ordinary member can see roles but has no transfer controls', async () => {
    const { client } = mock({ initial: after });
    open();
    await screen.findByText('Mitglied · Du');
    expect(screen.queryByRole('button', { name: 'Eigentümerschaft übertragen' })).toBeNull();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  test('stale or lost response requires explicit fresh read and hides old controls', async () => {
    const { client, changed } = mock({ result: { error: { code: 'PT409' } } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Eigentümerschaft übertragen' }));
    fireEvent.click(button('Übertragung bestätigen'));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Eigentümerschaft übertragen' })).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
    client.rpc.mockResolvedValueOnce({ data: after });
    fireEvent.click(button('Mitglieder neu laden'));
    await screen.findByText('Mitglied · Du');
    expect(client.rpc).toHaveBeenCalledTimes(3);
  });

  test('malformed membership responses fail closed', async () => {
    const { client } = mock({ initial: { ...before, members: [before.members[0], { ...before.members[1], role: 'owner' }] } });
    open();
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Eigentümerschaft übertragen' })).toBeNull();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
});
