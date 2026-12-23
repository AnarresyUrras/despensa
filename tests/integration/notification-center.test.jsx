import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { NotificationCenter } from '../../src/features/notifications/NotificationCenter.jsx';
import { defaultNotificationPreferences, deriveNotifications } from '../../src/features/notifications/notificationRules.js';
import { hasRestockShoppingItem, projectShoppingState, selectShoppingItems } from '../../src/features/shopping/shoppingRequirements.js';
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


test('uses actual shopping projection to prevent a duplicate linked requirement while allowing a restock-only action', () => {
  const overlap = { id: 'overlap', name: 'Fictional beans', closed: 3, opened: 0, min: 4, stockUnit: 'cans', unit: 'Dosen' };
  const restockOnly = { id: 'restock-only', name: 'Fictional lentils', closed: 3, opened: 0, min: 0, stockUnit: 'cans', unit: 'Dosen' };
  const today = '2026-03-29';
  const rule = { revision: 'r1', stockUnit: 'cans', quantity: 1, interval: 1, intervalUnit: 'day', minimumStock: 7,
    enabled: true, notificationsEnabled: true, startDate: today, processedOccurrences: 0 };
  const data = { stock: [overlap, restockOnly], shopping: [], cooks: [], freezerMeals: [] };
  const shopping = selectShoppingItems(projectShoppingState(data));
  expect(shopping).toMatchObject([{ id: 'auto:overlap', stockId: 'overlap', qty: 1, done: false }]);
  expect(data.shopping).toEqual([]);
  const rules = new Map([[overlap.id, rule], [restockOnly.id, rule]]);
  const items = deriveNotifications({ stock: data.stock, rules, today })
    .map(item => ({ ...item, status: 'unread' }));
  expect(items.map(item => item.category)).toEqual(['restock', 'restock']);
  const add = vi.fn();
  render(<NotificationCenter center={{ items, preferences: defaultNotificationPreferences, ready: true, canWrite: true }}
    isRestockListed={product => hasRestockShoppingItem(shopping, product)} onAddRestock={add}/>);
  const existingNotice = within(screen.getByRole('heading', { name: overlap.name }).closest('li'));
  const explicitNotice = within(screen.getByRole('heading', { name: restockOnly.name }).closest('li'));
  expect(existingNotice.getByText('Auf der Einkaufsliste')).toBeTruthy();
  expect(existingNotice.queryByRole('button', { name: 'Auf die Einkaufsliste' })).toBeNull();
  fireEvent.click(explicitNotice.getByRole('button', { name: 'Auf die Einkaufsliste' }));
  expect(add).toHaveBeenCalledExactlyOnceWith(restockOnly, rule);
});
