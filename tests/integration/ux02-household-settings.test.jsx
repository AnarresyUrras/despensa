import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HouseholdSettings } from '../../src/features/household/HouseholdSettings.jsx';
import { AppFooter, AppNavigation } from '../../src/components/layout/AppShell.jsx';
import { renderApp, goTab } from '../helpers.jsx';

const household = { id: 'fictional-id', name: 'Fictional home', join_code: 'FICTIONAL-CODE' };
const props = { cloudEnabled: true, signedIn: true, household };
const button = name => screen.getByRole('button', { name });
const reveal = () => fireEvent.click(button('Einladungscode anzeigen'));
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

  test('reveals and hides the invitation deliberately', () => {
    render(<HouseholdSettings {...props} />);
    expect(screen.queryByText(household.join_code)).toBeNull();
    reveal();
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
    reveal();
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(button('Code kopieren'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Einladungscode kopiert.'));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(household.join_code);
  });

  test('clipboard rejection keeps the code available for manual copying', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('Denied')));
    render(<HouseholdSettings {...props} />);
    reveal();
    fireEvent.click(button('Code kopieren'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Kopieren nicht möglich'));
    expect(screen.getByText(household.join_code)).toBeTruthy();
  });

  test('blocked operations disable reveal and copy', () => {
    const { rerender } = render(<HouseholdSettings {...props} disabled />);
    expect(button('Einladungscode anzeigen').disabled).toBe(true);
    rerender(<HouseholdSettings {...props} />);
    reveal();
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
