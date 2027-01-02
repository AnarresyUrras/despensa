import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { click, renderApp, state } from '../helpers.jsx';

const oats = { id: 'a', name: 'Fictional oats', qty: 1, done: false };
const bread = { id: 'b', name: 'Fictional bread', qty: 1, done: true };
const check = name => screen.getByRole('button', { name });
const openHeading = () => screen.getByRole('heading', { name: /^Noch zu kaufen/ });
const completedHeading = () => screen.getByRole('heading', { name: /^Erledigt / });
const precedes = (first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

function row(name) {
  return screen.getByText(name, { selector: 'b' }).closest('.shopping-row');
}

describe('UX-04 shopping completion groups', () => {
  it('renders pending items before completed items regardless of input order', () => {
    renderApp({ shopping: [bread, oats] }, 'Einkaufsliste');
    expect(openHeading().textContent).toBe('Noch zu kaufen 1');
    expect(completedHeading().textContent.trim()).toBe('Erledigt 1');
    expect(row(bread.name).hidden).toBe(true);
    expect(screen.getByRole('button', { name: 'Erledigt 1' }).getAttribute('aria-expanded')).toBe('false');
    expect(precedes(openHeading(), row(oats.name))).toBe(true);
    expect(precedes(row(oats.name), completedHeading())).toBe(true);
    expect(precedes(completedHeading(), row(bread.name))).toBe(true);
  });

  it('moves a checked row and moves it back without replacing its checkbox', () => {
    renderApp({ shopping: [oats, bread] }, 'Einkaufsliste');
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    const checkbox = check(oats.name + ' abhaken');
    const originalRow = row(oats.name);
    checkbox.focus();
    click(checkbox);
    expect(check(oats.name + ' abhaken aufheben')).toBe(checkbox);
    expect(row(oats.name)).toBe(originalRow);
    expect(precedes(completedHeading(), originalRow)).toBe(true);
    expect(document.activeElement).toBe(checkbox);
    click(checkbox);
    expect(check(oats.name + ' abhaken')).toBe(checkbox);
    expect(precedes(originalRow, completedHeading())).toBe(true);
    expect(document.activeElement).toBe(checkbox);
  });

  it('keeps focus at the next pending item when a checked row is folded away', () => {
    renderApp({ shopping: [oats, { ...bread, done: false }] }, 'Einkaufsliste');
    const checkbox = check(oats.name + ' abhaken');
    checkbox.focus();
    click(checkbox);
    expect(row(oats.name).hidden).toBe(true);
    expect(document.activeElement).toBe(check(bread.name + ' abhaken'));
    expect(screen.getByRole('button', { name: 'Erledigt 1' }).getAttribute('aria-expanded')).toBe('false');
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    expect(check(oats.name + ' abhaken aufheben')).toBe(checkbox);
    click(checkbox);
    expect(state().shopping.find(item => item.id === oats.id).done).toBe(false);
  });

  it('shows an empty pending group and removes the completed group after cleanup', () => {
    renderApp({ shopping: [bread] }, 'Einkaufsliste');
    expect(screen.getByText('Keine offenen Produkte.')).toBeTruthy();
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    click(screen.getByRole('button', { name: 'Erledigtes aufräumen (1)' }));
    expect(screen.queryByRole('heading', { name: /^Erledigt / })).toBeNull();
    expect(openHeading().textContent).toBe('Noch zu kaufen 0');
    expect(state().shopping).toEqual([]);
  });

  it('keeps purchase confirmation available for a checked automatic requirement', () => {
    renderApp({ stock: [{ id: 's1', name: 'Fictional rice', location: 'Schrank 1', closed: 0,
      opened: 0, min: 2, unit: 'Packungen' }] }, 'Einkaufsliste');
    click(check('Fictional rice abhaken'));
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    const purchase = screen.getByRole('button', { name: 'Kauf erfassen' });
    expect(precedes(completedHeading(), purchase)).toBe(true);
    expect(purchase.disabled).toBe(false);
    expect(state().stock[0].closed).toBe(0);
  });
});
