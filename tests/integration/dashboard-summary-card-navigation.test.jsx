import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { renderApp } from '../helpers.jsx';
import { DashboardView } from '../../src/features/dashboard/DashboardView.jsx';

const destinations = [
  ['Erfasste Produkte', 'Vorrat', 'Vorrat'],
  ['Eingefrorene Portionen', 'Gefrierschrank', 'Gefrierbestand'],
  ['Produkte im Katalog', 'Angebote', 'Angebote und Preise']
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


describe('UX-03: colored dashboard summary cards', () => {
  it.each([
    ['Erfasste Produkte', 'pantry'],
    ['Eingefrorene Portionen', 'freezer'],
    ['Produkte im Katalog', 'offers']
  ])('associates %s with its section accent and decorative icons', (label, section) => {
    renderApp({}, 'Übersicht');
    const card = getSummaryCard(label);
    expect(card.dataset.dashboardSection).toBe(section);
    const icons = card.querySelector('.dashboard-summary-icons');
    expect(icons.getAttribute('aria-hidden')).toBe('true');
    expect(icons.querySelectorAll('svg')).toHaveLength(2);
    expect(card.querySelector('button, a')).toBeNull();
  });

  it('keeps real counts visible and blocks navigation during a guarded operation', () => {
    const onNavigate = vi.fn();
    render(
      <DashboardView
        navigationDisabled editingDisabled onNavigate={onNavigate}
        stockCount={7} totalStockUnits={11} lowCount={2}
        totalPortions={9} availableMealCount={2} mealCount={3} catalogCount={5}
        shopping={[{ id: 'open', name: 'Test item', qty: 1, done: false }, { id: 'done', done: true }]}
        expiring={[]} days={[]} planByDate={{}} meals={[]} fileUrls={{}} cookBySlot={{}}
      />
    );
    const expected = [
      ['Erfasste Produkte', '7'],
      ['Eingefrorene Portionen', '9'],
      ['Produkte im Katalog', '5']
    ];
    for (const [label, value] of expected) {
      const card = getSummaryCard(label);
      expect(card.querySelector('b').textContent).toBe(value);
      expect(card.disabled).toBe(true);
      fireEvent.click(card);
    }
    const shopping = within(screen.getByRole('region', { name: 'Offene Einkaufsliste' }));
    expect(shopping.getByText('1 offen')).toBeTruthy();
    expect(shopping.getByRole('button', { name: 'Einkaufsliste öffnen' }).disabled).toBe(true);
    expect(getSummaryCard('Erfasste Produkte').textContent).toContain('2 unter Mindestbestand');
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

it('retains the shopping count and one direct native navigation shortcut, including zero open items', () => {
  renderApp({ shopping: [] }, 'Übersicht');
  const page = within(document.querySelector('.dashboard-page'));
  expect(document.querySelector('[data-dashboard-section="shopping"]')).toBeNull();
  expect(page.getByText('0 offen')).toBeTruthy();
  const link = page.getByRole('button', { name: 'Einkaufsliste öffnen' });
  expect(link.tagName).toBe('BUTTON');
  link.focus();
  expect(document.activeElement).toBe(link);
  fireEvent.click(link, { detail: 0 });
  expectDestination('Einkaufsliste', 'Einkaufsliste');
});
