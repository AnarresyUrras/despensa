import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { click, type, renderApp, fixture, state, goTab, isoDay, answerPrompts } from '../helpers.jsx';

const catalog = () => {
  const base = fixture().catalog[0];
  return [
    { ...base, id: 'a', name: 'Apfelmus', priceHistory: [{ shop: 'Lidl', price: 1.5, size: 500, date: isoDay(0) }] },
    { ...base, id: 'b', name: 'Mehl', priceHistory: [{ shop: 'Rewe', price: 1.9, size: 500, date: isoDay(0) }] },
    { ...base, id: 'c', name: 'Zucker', priceHistory: [] }
  ];
};

const productList = () => within(screen.getByRole('region', { name: 'Produktkatalog' }));
const detail = name => screen.getByRole('region', { name: `Details: ${name}` });

describe('UX-07: compact catalog and on-demand expense forms', () => {
  test('selects one product and filters based on recorded retailer observations', () => {
    renderApp({ catalog: catalog() }, 'Angebote');
    expect(detail('Apfelmus')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Details: Zucker' })).toBeNull();
    click(productList().getByRole('button', { name: /Zucker/ }));
    expect(detail('Zucker')).toBeTruthy();
    expect(within(detail('Zucker')).getAllByText('Kein Preis erfasst')).toHaveLength(4);
    click(productList().getByRole('button', { name: 'Historisch günstige Preise (2)' }));
    expect(productList().queryByRole('button', { name: /Zucker/ })).toBeNull();
    click(productList().getByRole('button', { name: 'Historisch am Zielpreis (1)' }));
    expect(productList().queryByRole('button', { name: /Mehl/ })).toBeNull();
    expect(detail('Apfelmus')).toBeTruthy();
    type(screen.getByPlaceholderText('Produkt suchen…'), 'not found');
    expect(screen.queryByRole('region', { name: 'Details: Apfelmus' })).toBeNull();
    expect(screen.getByText('Keine Produkte gefunden.')).toBeTruthy();
  });

  test('keeps unsaved prices scoped to the selected product and retailer', () => {
    renderApp({ catalog: catalog() }, 'Angebote');
    const before = state();
    click(screen.getByRole('button', { name: 'Preis erfassen: Lidl' }));
    type(screen.getByLabelText('Neuer Preis (€)'), '1,25');
    click(productList().getByRole('button', { name: /Mehl/ }));
    expect(screen.queryByLabelText('Neuer Preis (€)')).toBeNull();
    click(screen.getByRole('button', { name: 'Preis erfassen: Lidl' }));
    expect(screen.getByLabelText('Neuer Preis (€)').value).toBe('');
    click(productList().getByRole('button', { name: /Apfelmus/ }));
    click(screen.getByRole('button', { name: 'Preis erfassen: Lidl' }));
    expect(screen.getByLabelText('Neuer Preis (€)').value).toBe('1,25');
    expect(state()).toEqual(before);
  });

  test('opens and closes creation forms without changing household data', () => {
    renderApp({}, 'Angebote');
    const before = state();
    expect(screen.queryByLabelText('Packungsgröße')).toBeNull();
    click(screen.getByRole('button', { name: 'Produkt' }));
    expect(screen.getByLabelText('Packungsgröße')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Produkt' }));
    expect(screen.queryByLabelText('Packungsgröße')).toBeNull();
    goTab('Ausgaben');
    expect(screen.queryByLabelText('Betrag (€)')).toBeNull();
    expect(screen.getByText('Keine Ausgaben in diesem Zeitraum erfasst.')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Einkauf erfassen' }));
    expect(screen.getByLabelText('Betrag (€)')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Einkauf erfassen' }));
    expect(screen.queryByLabelText('Betrag (€)')).toBeNull();
    expect(state()).toEqual(before);
  });

  test('renders recorded prices in a comparison table and requires explicit retailer selection to book a purchase', () => {
    renderApp({ catalog: catalog() }, 'Angebote');
    const comparison = within(screen.getByRole('table', { name: 'Preisvergleich nach Supermarkt' }));
    expect(comparison.getByRole('columnheader', { name: 'Grundpreis' })).toBeTruthy();
    expect(comparison.getByText(/^1,50\s+€$/)).toBeTruthy();
    click(screen.getByRole('button', { name: 'Gekauft', exact: true }));
    const book = screen.getByRole('button', { name: 'Einkauf buchen' });
    expect(book.disabled).toBe(true);
    type(screen.getByLabelText('Supermarkt für Einkauf'), 'Lidl');
    answerPrompts('2');
    click(book);
    expect(state().purchases[0]).toMatchObject({ shop: 'Lidl', qty: 2, price: 1.5 });
  });

  test('shows four spending metrics, a retailer breakdown and a filterable purchase table', () => {
    const date = isoDay(0);
    renderApp({ purchases: [
      { id: 'expense-a', name: 'Test purchase A', date, shop: 'Rewe', price: 15, qty: 2, saving: 1 },
      { id: 'expense-b', name: 'Test purchase B', date, shop: 'Lidl', price: 10, qty: 1, saving: 0 }
    ] }, 'Ausgaben');
    expect(screen.queryByRole('heading', { name: 'Ausgaben im Zeitverlauf' })).toBeNull();
    click(screen.getByRole('button', { name: 'Analyse', exact: true }));
    expect(document.querySelectorAll('.ux07-metric')).toHaveLength(4);
    expect(screen.getByText('75 %')).toBeTruthy();
    expect(screen.getByText('25 %')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Erfasste Einkäufe' })).toBeNull();
    click(screen.getByRole('button', { name: 'Einkäufe', exact: true }));
    const table = within(screen.getByRole('table', { name: 'Erfasste Einkäufe' }));
    expect(table.getByRole('rowheader', { name: /^2× Test purchase A/ })).toBeTruthy();
    expect(table.getByText('Test purchase B')).toBeTruthy();
    type(screen.getByLabelText('Markt'), 'Lidl');
    expect(table.queryByRole('rowheader', { name: /^2× Test purchase A/ })).toBeNull();
    expect(table.getByText('Test purchase B')).toBeTruthy();
    expect(state().purchases).toHaveLength(2);
    click(screen.getByRole('button', { name: 'Analyse', exact: true }));
    const toggle = screen.getByRole('button', { name: 'Nach Märkten' });
    click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    click(screen.getByRole('button', { name: 'Einkäufe', exact: true }));
    expect(screen.getByRole('combobox', { name: 'Markt' }).value).toBe('Lidl');
  });

});
