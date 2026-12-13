import { describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderApp } from '../helpers.jsx';

const destinations = [
  ['Erfasste Produkte', 'Vorrat', 'Vorrat'],
  ['Eingefrorene Portionen', 'Gefrierschrank', 'Zubereitete Gerichte'],
  ['Produkte im Katalog', 'Angebote', 'Angebote und Preise'],
  ['Einkaufsliste', 'Einkaufsliste', 'Einkaufsliste']
];

function getSummaryCard(label) {
  return within(document.querySelector('.stats')).getByRole('button', {
    name: new RegExp(`^${label}`)
  });
}

function expectDestination(menuLabel, heading) {
  expect(screen.getByRole('heading', { level: 1, name: heading })).toBeTruthy();
  const navigation = screen.getByRole('navigation');
  const active = within(navigation).getByRole('button', { name: menuLabel });
  expect(active.classList.contains('active')).toBe(true);
  expect(active.getAttribute('aria-current')).toBe('page');
  expect(navigation.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  expect(within(navigation).getByRole('button', { name: 'Mehr' }).hasAttribute('aria-current')).toBe(false);
}

describe('Dashboard summary card navigation (#65)', () => {
  it.each(destinations)('navigates from the displayed value in %s', (label, menuLabel, heading) => {
    renderApp({}, 'Übersicht');
    fireEvent.click(getSummaryCard(label).querySelector('b'));
    expectDestination(menuLabel, heading);
  });

  it.each(destinations)('supports zero-count card %s', (label, menuLabel, heading) => {
    renderApp({ stock: [], freezerMeals: [], catalog: [], shopping: [] }, 'Übersicht');
    const card = getSummaryCard(label);
    expect(card.querySelector('b').textContent).toBe('0');
    expect(card.matches(':disabled')).toBe(false);
    fireEvent.click(card);
    expectDestination(menuLabel, heading);
  });

  it.each(destinations)('exposes focusable native button %s', (label) => {
    renderApp({}, 'Übersicht');
    const card = getSummaryCard(label);
    expect(card.tagName).toBe('BUTTON');
    expect(card.type).toBe('button');
    card.focus();
    expect(document.activeElement).toBe(card);
  });

  it.each(destinations)('handles keyboard-style click on %s', (label, menuLabel, heading) => {
    renderApp({}, 'Übersicht');
    const card = getSummaryCard(label);
    card.focus();
    fireEvent.click(card, { detail: 0 });
    expectDestination(menuLabel, heading);
  });
});
