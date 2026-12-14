import { describe, test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, goTab, click, type, field } from '../helpers.jsx';

describe('Feature navigation contracts (ARCH-04)', () => {
  test('preserves an unsaved shopping draft when switching tabs', () => {
    renderApp({}, 'Einkaufsliste');
    const draft = 'Fictional oats';
    type(screen.getByPlaceholderText('Produkt hinzufügen…'), draft);
    goTab('Ausgaben');
    expect(state().shopping).toHaveLength(0);
    goTab('Einkaufsliste');
    expect(screen.getByPlaceholderText('Produkt hinzufügen…').value).toBe(draft);
    click(screen.getByText('Hinzufügen'));
    expect(state().shopping.map(item => item.name)).toEqual([draft]);
  });

  test('discards unsaved shopping edits when navigating away', () => {
    renderApp({ shopping: [{ id: 'item-1', name: 'Fictional rice', qty: 1, done: false }] }, 'Einkaufsliste');
    click(screen.getByRole('button', { name: 'Fictional rice Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Unsaved name');
    goTab('Ausgaben');
    goTab('Einkaufsliste');
    expect(screen.queryByRole('heading', { name: 'Bearbeiten' })).toBeNull();
    expect(screen.getByText('Fictional rice')).toBeTruthy();
    expect(state().shopping[0].name).toBe('Fictional rice');
  });

  test('preserves the spending month and purchase draft across navigation', () => {
    renderApp({}, 'Ausgaben');
    click(screen.getByRole('button', { name: 'Vorheriger Monat' }));
    const heading = screen.getByRole('heading', { name: /^Einkäufe im / }).textContent;
    click(screen.getByRole('button', { name: 'Einkauf erfassen' }));
    type(screen.getByPlaceholderText('z. B. 54,30'), '12,34');
    type(screen.getByPlaceholderText('z. B. Wocheneinkauf'), 'Fictional purchase');
    goTab('Einkaufsliste');
    expect(state().purchases).toHaveLength(0);
    goTab('Ausgaben');
    expect(screen.getByRole('heading', { name: /^Einkäufe im / }).textContent).toBe(heading);
    expect(screen.getByPlaceholderText('z. B. 54,30').value).toBe('12,34');
    expect(screen.getByPlaceholderText('z. B. Wocheneinkauf').value).toBe('Fictional purchase');
  });
});
