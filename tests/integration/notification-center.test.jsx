import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { NotificationCenter } from '../../src/features/notifications/NotificationCenter.jsx';
import { defaultNotificationPreferences } from '../../src/features/notifications/notificationRules.js';
afterEach(cleanup);

test('filters reminders, provides safe expiry guidance, and uses accessible personal controls and exact entity routing', () => {
  const expiry = { id: 'expiry', name: 'Fictional product', category: 'expiry', status: 'unread', days: -1, date: '2026-03-28', dateType: 'bestBefore', entityId: 's1' };
  const freezer = { id: 'freezer', name: 'Fictional meal', category: 'freezer', status: 'snoozed', date: '2025-01-01', days: 200 };
  const setStatus = vi.fn(), onNavigate = vi.fn(), setPreferences = vi.fn();
  render(<NotificationCenter center={{ items: [expiry, freezer], preferences: defaultNotificationPreferences,
    ready: true, canWrite: true, setStatus, setPreferences }} onNavigate={onNavigate}/>);
  expect(screen.getByText('Fictional product')).toBeTruthy();
  expect(screen.getByText(/keine Sicherheitsgarantie/u)).toBeTruthy();
  expect(screen.queryByText('Fictional meal')).toBeNull();
  const item = screen.getByRole('listitem');
  fireEvent.click(within(item).getByRole('button', { name: 'Öffnen' }));
  expect(onNavigate).toHaveBeenCalledWith(expiry);
  fireEvent.click(within(item).getByRole('button', { name: 'Als gelesen markieren' }));
  expect(setStatus).toHaveBeenCalledWith('expiry', 'read');
  fireEvent.click(within(item).getByRole('button', { name: '24 Stunden zurückstellen' }));
  expect(setStatus).toHaveBeenCalledWith('expiry', 'snoozed');
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'snoozed' } });
  expect(screen.getByText('Fictional meal')).toBeTruthy();
  expect(screen.queryByText('Fictional product')).toBeNull();
  fireEvent.click(screen.getByText('Benachrichtigungen einstellen'));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'MHD-Vorlauf (Tage)' }), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Einstellungen speichern' }));
  expect(setPreferences).toHaveBeenCalledWith(expect.objectContaining({ expiryDays: 3 }));
});

test('dashboard exposes a separate accessible notification shortcut without modifying expiry empty-state controls', async () => {
  const { renderApp, state } = await import('../helpers.jsx');
  renderApp({}, 'Übersicht');
  const before = state();
  const dashboard = document.querySelector('.dashboard-page');
  const alerts = screen.getByRole('region', { name: 'Läuft bald ab' });
  expect(within(alerts).queryByRole('button')).toBeNull();
  fireEvent.click(within(dashboard).getByRole('button', { name: 'Benachrichtigungen' }));
  expect(screen.getByRole('heading', { name: 'Benachrichtigungen', level: 1 })).toBeTruthy();
  expect(state()).toEqual(before);
});
