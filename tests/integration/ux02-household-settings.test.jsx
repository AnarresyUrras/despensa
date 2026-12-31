import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HouseholdInvitationSettings } from '../../src/features/household/HouseholdInvitationSettings.jsx';
import { defaultTranslator } from '../../src/i18n/index.js';
import { HouseholdSettings } from '../../src/features/household/HouseholdSettings.jsx';
import { AppFooter, AppNavigation } from '../../src/components/layout/AppShell.jsx';
import { renderApp, goTab } from '../helpers.jsx';

const household = { id: 'fictional-id', name: 'Fictional home', join_code: 'FICTIONAL-CODE' };
const firstRevision = '00000000-0000-4000-8000-000000000001';
const revisionAfter = index => '00000000-0000-4000-8000-'+String(index).padStart(12,'0');
const inviteClient = { rpc: vi.fn(async name => ({ data: name === 'get_household_invitation'
  ? { role: 'owner', code: household.join_code, revision: firstRevision } : { enabled: false, verified: true }, error: null })) };
const props = { cloudEnabled: true, signedIn: true, household, client: inviteClient };
const button = name => screen.getByRole('button', { name });
const reveal = async () => fireEvent.click(await screen.findByRole('button', { name: 'Einladungscode anzeigen' }));
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function mockClipboard(writeText) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

afterEach(() => {
  cleanup();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('UX-02 household settings', () => {
  test('footer never renders the invitation code', () => {
    render(<AppFooter cloudEnabled household={household} />);
    expect(screen.getByText('Haushalt: Fictional home')).toBeTruthy();
    expect(screen.queryByText(household.join_code)).toBeNull();
  });

  test('reveals and hides the invitation deliberately', async () => {
    render(<HouseholdSettings {...props} />);
    expect(screen.queryByText(household.join_code)).toBeNull();
    await reveal();
    expect(screen.getByText(household.join_code)).toBeTruthy();
    fireEvent.click(button('Einladungscode verbergen'));
    expect(screen.queryByText(household.join_code)).toBeNull();
  });

  test('never displays invitation controls without an authenticated cloud household', () => {
    const { rerender } = render(<HouseholdSettings {...props} signedIn={false} />);
    expect(screen.queryByRole('button', { name: /Einladungscode/ })).toBeNull();
    rerender(<HouseholdSettings {...props} cloudEnabled={false} />);
    expect(screen.queryByText(household.join_code)).toBeNull();
    expect(screen.queryByRole('button', { name: /Einladungscode/ })).toBeNull();
    rerender(<HouseholdSettings {...props} household={null} />);
    expect(screen.queryByRole('button', { name: /Einladungscode/ })).toBeNull();
  });

  test('copies only after an explicit action and reports actual success', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    render(<HouseholdSettings {...props} />);
    await reveal();
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(button('Code kopieren'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Einladungscode kopiert.'));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(household.join_code);
  });

  test('clipboard rejection keeps the code available for manual copying', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('Denied')));
    render(<HouseholdSettings {...props} />);
    await reveal();
    fireEvent.click(button('Code kopieren'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Kopieren nicht möglich'));
    expect(screen.getByText(household.join_code)).toBeTruthy();
  });

  test('blocked operations disable reveal and copy', async () => {
    const { rerender } = render(<HouseholdSettings {...props} disabled />);
    expect((await screen.findByRole('button', { name: 'Einladungscode anzeigen' })).disabled).toBe(true);
    rerender(<HouseholdSettings {...props} />);
    await reveal();
    rerender(<HouseholdSettings {...props} disabled />);
    expect(button('Code kopieren').disabled).toBe(true);
  });

  test('settings is a destination in More and respects the navigation guard', () => {
    const navigate = vi.fn();
    const { rerender } = render(<AppNavigation tab="home" onNavigate={navigate} />);
    fireEvent.click(button('Mehr'));
    fireEvent.click(button('Einstellungen'));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('settings');
    rerender(<AppNavigation tab="settings" disabled onNavigate={navigate} />);
    expect(button('Einstellungen').getAttribute('aria-current')).toBe('page');
    expect(button('Einstellungen').disabled).toBe(true);
    expect(button('Mehr').hasAttribute('aria-current')).toBe(false);
  });

  test('local application can enter and leave settings without exposing an invitation', () => {
    renderApp({}, 'Übersicht');
    goTab('Einstellungen');
    expect(screen.getByRole('heading', { name: 'Einstellungen', level: 1 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Einladungscode/ })).toBeNull();
    goTab('Vorrat');
    expect(screen.getByRole('heading', { name: 'Vorrat', level: 1 })).toBeTruthy();
  });
});

describe('BETA-03 invitation lifecycle', () => {
  function mockInvitation(initialRole = 'owner') {
    let code = 'PREVIOUS-FIXTURE-CODE';
    let index = 1;
    const client = { rpc: vi.fn(async (name, args) => {
      if (name === 'get_household_invitation') return { data: { role: initialRole, code, revision: revisionAfter(index) } };
      if (args.p_expected_revision !== revisionAfter(index) || initialRole !== 'owner') return { error: { code: 'PT409' } };
      index += 1;
      code = args.p_enable ? 'NEW-FIXTURE-CODE' : null;
      return { data: { role: 'owner', code, revision: revisionAfter(index) } };
    }) };
    return client;
  }
  function manager(client) {
    return render(<HouseholdInvitationSettings client={client} householdId="fictional-id" t={defaultTranslator.t}/>);
  }
  test('owner must confirm rotation; revoke is explicit and reactivation creates a new code', async () => {
    const client = mockInvitation();
    manager(client);
    await reveal();
    expect(screen.getByText('PREVIOUS-FIXTURE-CODE')).toBeTruthy();
    fireEvent.click(button('Einladungscode erneuern'));
    fireEvent.click(button('Abbrechen'));
    expect(client.rpc).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Einladungscode erneuern'));
    fireEvent.click(button('Bestätigen'));
    await screen.findByText('Einladung aktualisiert.');
    expect(client.rpc).toHaveBeenLastCalledWith('change_household_invitation', {
      p_household_id: 'fictional-id', p_expected_revision: firstRevision, p_enable: true
    });
    expect(screen.queryByText('PREVIOUS-FIXTURE-CODE')).toBeNull();
    await reveal();
    expect(screen.getByText('NEW-FIXTURE-CODE')).toBeTruthy();
    fireEvent.click(button('Einladungen deaktivieren'));
    fireEvent.click(button('Bestätigen'));
    await screen.findByText('Einladungen sind deaktiviert.');
    expect(screen.queryByRole('button', { name: 'Einladungscode anzeigen' })).toBeNull();
    fireEvent.click(button('Einladung aktivieren'));
    fireEvent.click(button('Bestätigen'));
    await screen.findByRole('button', { name: 'Einladungscode anzeigen' });
    expect(client.rpc).toHaveBeenLastCalledWith('change_household_invitation', {
      p_household_id: 'fictional-id', p_expected_revision: revisionAfter(3), p_enable: true
    });
  });
  test('a member can read the current invitation but cannot change it', async () => {
    const client = mockInvitation('member');
    manager(client);
    await reveal();
    expect(screen.getByText('Deine Rolle: Mitglied')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Einladungscode erneuern' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Einladungen deaktivieren' })).toBeNull();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
  test('lost or conflicting response hides the stale code until a verified reload', async () => {
    const client = mockInvitation();
    manager(client);
    await reveal();
    client.rpc.mockResolvedValueOnce({ error: { code: 'PT409' } });
    fireEvent.click(button('Einladungscode erneuern'));
    fireEvent.click(button('Bestätigen'));
    await screen.findByRole('alert');
    expect(screen.queryByText('PREVIOUS-FIXTURE-CODE')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Einladungscode erneuern' })).toBeNull();
    fireEvent.click(button('Einladung neu laden'));
    await reveal();
    expect(screen.getByText('PREVIOUS-FIXTURE-CODE')).toBeTruthy();
    expect(client.rpc).toHaveBeenCalledTimes(3);
  });
});
