import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, state } from '../helpers.jsx';

const open = shopping => renderApp({ shopping }, 'Einkaufsliste');

function rowFor(name) {
  return screen.getByText(name, { selector: 'b' }).closest('.shopping-row');
}

describe('UX-04 shopping rows', () => {
  it('exposes item-specific quantity and edit controls', () => {
    open([{ id: 'a', name: 'Test rice', qty: 1, done: false }]);
    const row = rowFor('Test rice');
    click(within(row).getByRole('button', { name: 'Test rice Menge erhöhen' }));
    expect(state().shopping[0].qty).toBe(2);
    click(within(row).getByRole('button', { name: 'Test rice Aktionen' }));
    expect(within(row).getByRole('button', { name: 'Test rice bearbeiten' })).toBeTruthy();
  });

  it('keeps checked manual rows reversible without changing stock', () => {
    open([{ id: 'a', name: 'Test rice', qty: 1, done: false }]);
    const row = rowFor('Test rice');
    click(within(row).getByRole('button', { name: 'Test rice abhaken' }));
    expect(row.classList.contains('completed')).toBe(true);
    expect(row.hidden).toBe(true);
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    const undo = within(row).getByRole('button', { name: 'Test rice abhaken aufheben' });
    expect(undo.getAttribute('aria-pressed')).toBe('true');
    click(undo);
    expect(state().shopping[0].done).toBe(false);
    expect(state().stock[0].closed).toBe(2);
  });

  it('keeps removal scoped to the selected manual item', () => {
    open([
      { id: 'a', name: 'Test rice', qty: 1, done: false },
      { id: 'b', name: 'Test oats', qty: 1, done: false }
    ]);
    const row = rowFor('Test rice');
    click(within(row).getByRole('button', { name: 'Test rice Aktionen' }));
    click(within(row).getByRole('button', { name: 'Test rice entfernen' }));
    expect(state().shopping.map(item => item.id)).toEqual(['b']);
  });
});
