import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ShoppingProgress } from '../../src/features/shopping/ShoppingProgress.jsx';
import { renderApp, click, state } from '../helpers.jsx';

const item = { id: 'a', name: 'Fictional oats', qty: 3, done: false };
const progress = () => screen.getByRole('progressbar', { name: 'Einkaufsfortschritt' });
const overview = () => within(screen.getByRole('region', { name: 'Einkaufsübersicht' }));

function expectProgress(done, total) {
  expect(progress().value).toBe(done);
  expect(progress().max).toBe(total);
  expect(progress().getAttribute('aria-valuetext')).toBe(`${done} von ${total} erledigt`);
}

describe('UX-04 shopping progress', () => {
  it('shows an explicit empty state without an invalid zero-maximum progress bar', () => {
    renderApp({ shopping: [] }, 'Einkaufsliste');
    expect(overview().getByText('Noch keine Produkte auf der Liste.')).toBeTruthy();
    expect(overview().getByText('0 von 0 erledigt')).toBeTruthy();
    expect(screen.queryByRole('progressbar', { name: 'Einkaufsfortschritt' })).toBeNull();
  });

  it('counts entries rather than quantities, and updates on check and uncheck', () => {
    renderApp({ shopping: [item, { id: 'b', name: 'Fictional bread', qty: 8, done: false }] }, 'Einkaufsliste');
    expectProgress(0, 2);
    click(screen.getByRole('button', { name: 'Fictional oats Menge erhöhen' }));
    expectProgress(0, 2);
    click(screen.getByRole('button', { name: 'Fictional oats abhaken' }));
    expectProgress(1, 2);
    expect(overview().getByText('1 noch offen')).toBeTruthy();
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    click(screen.getByRole('button', { name: 'Fictional oats abhaken aufheben' }));
    expectProgress(0, 2);
  });

  it('shows all entries completed and returns to empty when completed entries are cleared', () => {
    renderApp({ shopping: [item] }, 'Einkaufsliste');
    click(screen.getByRole('button', { name: 'Fictional oats abhaken' }));
    expectProgress(1, 1);
    expect(overview().getByText('Alle Produkte erledigt.')).toBeTruthy();
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    click(screen.getByText('Erledigtes aufräumen (1)'));
    expect(overview().getByText('Noch keine Produkte auf der Liste.')).toBeTruthy();
    expect(state().shopping).toEqual([]);
  });

  it('counts a checked automatic requirement without recording a purchase', () => {
    renderApp({ stock: [{ id: 's1', name: 'Fictional rice', location: 'Schrank 1', closed: 0,
      opened: 0, min: 3, unit: 'Packungen' }] }, 'Einkaufsliste');
    expectProgress(0, 1);
    click(screen.getByRole('button', { name: 'Fictional rice abhaken' }));
    expectProgress(1, 1);
    expect(state().stock[0].closed).toBe(0);
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    expect(screen.getByRole('button', { name: 'Kauf erfassen' }).disabled).toBe(false);
    expect(overview().queryByText('Abgehakt ist nicht automatisch gekauft.')).toBeNull();
    expect(screen.getByText('Kauf noch nicht bestätigt.')).toBeTruthy();
  });

  it('updates from new projection counts without keeping local progress state', () => {
    const { rerender } = render(<ShoppingProgress totalCount={5} doneCount={2}/>);
    expectProgress(2, 5);
    rerender(<ShoppingProgress totalCount={3} doneCount={1}/>);
    expectProgress(1, 3);
    expect(overview().getByText('2 noch offen')).toBeTruthy();
  });
});
