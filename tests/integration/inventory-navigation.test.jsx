import { describe, test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, click, type, isoDay } from '../helpers.jsx';

const movement = (id, name, scope) => ({
  id, name, scope, type: 'in', qty: 1, unit: 'Packungen',
  location: 'Schrank 1', ts: `${isoDay(0)}T12:00:00`, note: 'Test movement'
});

describe('Inventory view navigation (ARCH-04)', () => {
  test('shows only pantry history, filters it, and clears search when switching views', () => {
    renderApp({ freezerLog: [
      movement('log-a', 'Test Hafer', 'stock'),
      movement('log-b', 'Test Bohnen', 'stock'),
      movement('log-c', 'Test Suppe', 'freezer')
    ] }, 'Vorrat');
    type(screen.getByPlaceholderText('Produkt suchen…'), 'unmatched');
    click(screen.getByRole('button', { name: /Bewegungen \(2\)/ }));
    expect(screen.getByPlaceholderText('Produkt suchen…').value).toBe('');
    expect(screen.getByText('Test Hafer', { selector: 'b' })).toBeTruthy();
    expect(screen.getByText('Test Bohnen', { selector: 'b' })).toBeTruthy();
    expect(screen.queryByText('Test Suppe', { selector: 'b' })).toBeNull();
    type(screen.getByPlaceholderText('Produkt suchen…'), 'HAFER');
    expect(screen.getByText('Test Hafer', { selector: 'b' })).toBeTruthy();
    expect(screen.queryByText('Test Bohnen', { selector: 'b' })).toBeNull();
    click(screen.getByRole('button', { name: 'Bestand' }));
    expect(screen.getByPlaceholderText('Produkt suchen…').value).toBe('');
    expect(screen.getByText('Reis', { selector: 'b.sc-name' })).toBeTruthy();
  });

  test('keeps unsaved manual inventory form values across the history view', () => {
    renderApp({}, 'Vorrat');
    click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    type(screen.getByPlaceholderText('z. B. Basmatireis'), 'Test Nudeln');
    click(screen.getByRole('button', { name: /Bewegungen \(0\)/ }));
    expect(screen.queryByPlaceholderText('z. B. Basmatireis')).toBeNull();
    expect(screen.getByText(/Noch keine Bewegungen/)).toBeTruthy();
    click(screen.getByRole('button', { name: 'Bestand' }));
    expect(screen.getByPlaceholderText('z. B. Basmatireis').value).toBe('Test Nudeln');
  });
});
