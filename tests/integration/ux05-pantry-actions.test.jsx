import { describe, test, expect } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, click } from '../helpers.jsx';

const actions = name => screen.getByRole('button', { name: `${name} Aktionen` });

function product(name) {
  return screen.getByText(name, { selector: 'b.sc-name' }).closest('.stock-card');
}

describe('UX-05: contextual pantry product actions', () => {
  test('keeps consumption directly accessible while hiding secondary actions', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    expect(actions('Reis').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Reis bearbeiten' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reis löschen' })).toBeNull();
    expect(within(product('Reis')).getByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' }).disabled).toBe(false);
    expect(within(product('Reis')).getByRole('button', { name: 'Geöffnete Packung verbrauchen: Reis' }).disabled).toBe(false);
    click(actions('Reis'));
    expect(actions('Reis').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Reis bearbeiten' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reis löschen' })).toBeTruthy();
    expect(state()).toEqual(before);
  });

  test('closes on Escape and restores focus without changing inventory', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    const trigger = actions('Reis');
    click(trigger);
    const edit = screen.getByRole('button', { name: 'Reis bearbeiten' });
    edit.focus();
    fireEvent.keyDown(edit, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('button', { name: 'Reis bearbeiten' })).toBeNull();
    expect(state()).toEqual(before);
  });

  test('dismisses outside the disclosure and preserves product identity in card mode', () => {
    renderApp({ stock: [
      { id: 'a', name: 'Reis', location: 'Schrank 1', closed: 2, opened: 1, unit: 'Packungen' },
      { id: 'b', name: 'Linsen', location: 'Schrank 1', closed: 4, opened: 0, unit: 'Packungen' }
    ] }, 'Vorrat');
    click(screen.getByRole('button', { name: 'Karten' }));
    click(actions('Reis'));
    fireEvent.pointerDown(actions('Linsen'));
    expect(actions('Reis').getAttribute('aria-expanded')).toBe('false');
    click(actions('Linsen'));
    expect(screen.queryByRole('button', { name: 'Reis löschen' })).toBeNull();
    click(screen.getByRole('button', { name: 'Linsen löschen' }));
    expect(state().stock.map(item => item.id)).toEqual(['a']);
    expect(state().stock[0]).toMatchObject({ closed: 2, opened: 1 });
  });
});
