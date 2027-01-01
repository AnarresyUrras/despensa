import { describe, test, expect } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderApp, state, click, type, answerPrompts } from '../helpers.jsx';

const openOffers = extra => renderApp(extra, 'Angebote');
const savePrice = (i, value) => {
  click(screen.getByRole('button', { name: `Preis erfassen: ${SHOPS[i]}` }));
  const input = screen.getByLabelText('Neuer Preis (€)');
  type(input, value);
  fireEvent.keyDown(input, { key: 'Enter' });
};
const SHOPS = ['Rewe', 'Kaufland', 'Lidl', 'Norma'];

describe('Angebote: Preistabelle je Supermarkt', () => {
  test('zeigt eine Zeile pro Supermarkt', () => {
    openOffers();
    SHOPS.forEach(s => expect(screen.getAllByText(s).length).toBeGreaterThan(0));
  });

  test('Preis mit Enter speichern -> Verlauf, Bewertung und günstigster Markt', () => {
    openOffers();
    savePrice(0, '1,50'); // Rewe
    savePrice(2, '1,20'); // Lidl
    const hist = state().catalog[0].priceHistory;
    expect(hist.map(h => [h.shop, h.price])).toEqual([['Rewe', 1.5], ['Lidl', 1.2]]);
    expect(screen.getAllByText(/★/)).toHaveLength(1); // nur der günstigste
  });

  test.each([
    ['1,50', 'Top-Preis'],       // <= Zielpreis 1,60
    ['1,80', 'Guter Preis'],     // <= 92 % von 2,00
    ['1,95', 'Kleiner Rabatt'],  // unter dem üblichen Preis
    ['2,10', 'Kein Angebot']     // darüber
  ])('Bewertung für %s € -> %s', (price, label) => {
    openOffers();
    savePrice(0, price);
    expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(0);
  });

  test('bester Preis wird nur bei niedrigerem Preis aktualisiert', () => {
    openOffers();
    savePrice(0, '1,80');
    expect(state().catalog[0].bestPrice).toBe(1.8);
    savePrice(1, '1,90');
    expect(state().catalog[0].bestPrice).toBe(1.8);
  });

  test('der Preisverlauf lässt sich öffnen und einzelne Einträge löschen', () => {
    openOffers();
    savePrice(0, '1,50');
    click(screen.getByText(/Preisverlauf \(1\)/));
    click(screen.getByTitle('Eintrag löschen'));
    expect(state().catalog[0].priceHistory).toHaveLength(0);
  });

  test('ungültige Eingaben (leer, Text) werden nicht gespeichert', () => {
    openOffers();
    savePrice(0, '');
    savePrice(0, 'abc');
    expect(state().catalog[0].priceHistory).toHaveLength(0);
  });
});

describe('Angebote: Suche und Sortierung', () => {
  const base = { packSize: 500, unit: 'g', usualPrice: 2, bestPrice: 2, targetPrice: 1.6, defaultLocation: 'Schrank 1', priceHistory: [] };
  const catalog = [
    { id: 'c1', name: 'Zucker', ...base },
    { id: 'c2', name: 'Apfelmus', ...base },
    { id: 'c3', name: 'Mehl', ...base }
  ];
  const names = () => [...document.querySelectorAll('.ux07-product b')].map(e => e.textContent);

  test('alphabetisch sortiert', () => {
    openOffers({ catalog });
    expect(names()).toEqual(['Apfelmus', 'Mehl', 'Zucker']);
  });

  test('Suche filtert ohne Beachtung der Groß-/Kleinschreibung', () => {
    openOffers({ catalog });
    type(screen.getByPlaceholderText('Produkt suchen…'), 'M');
    expect(names()).toEqual(['Apfelmus', 'Mehl']);
  });

  test('keine Treffer -> Hinweis', () => {
    openOffers({ catalog });
    type(screen.getByPlaceholderText('Produkt suchen…'), 'xyz');
    expect(screen.getByText('Keine Produkte gefunden.')).toBeTruthy();
  });

  test('umlautsensitive Sortierung nach deutscher Reihenfolge (Äpfel vor Zucker)', () => {
    openOffers({ catalog: [{ id: 'z', name: 'Zucker', ...base }, { id: 'a', name: 'Äpfel', ...base }] });
    expect(names()).toEqual(['Äpfel', 'Zucker']);
  });
});

describe('Angebote: „Gekauft“ und Vorrat', () => {
  const withPrice = [{
    id: 'c1', name: 'Reis', packSize: 500, unit: 'g', usualPrice: 2, bestPrice: 2, targetPrice: 1.6,
    defaultLocation: 'Schrank 1', priceHistory: [{ date: '2026-12-01', price: 1.5, size: 500, shop: 'Lidl' }]
  }];

  test('„Gekauft“ erfasst Ausgabe + Ersparnis und erhöht den Vorrat', () => {
    openOffers({ catalog: withPrice });
    answerPrompts('2');
    click(screen.getAllByTitle(/Gekauft: Ausgabe/).find(b => !b.disabled));
    const p = state().purchases[0];
    expect(p).toMatchObject({ shop: 'Lidl', qty: 2, price: 1.5, usual: 2 });
    expect(p.saving).toBeCloseTo(1, 5);
    expect(state().stock[0].closed).toBe(4); // 2 + 2
  });

  test('„Gekauft“ ist ohne gespeicherten Preis deaktiviert', () => {
    openOffers();
    screen.getAllByTitle(/Gekauft: Ausgabe/).forEach(b => expect(b.disabled).toBe(true));
  });

  test('„1 zum Vorrat“ legt das Produkt in der üblichen Kategorie an oder erhöht es', () => {
    openOffers();
    click(screen.getByText('1 zum Vorrat'));
    expect(state().stock).toHaveLength(1); // „Reis“ existiert schon -> keine Dublette
    expect(state().stock[0].closed).toBe(3);
  });
});

test('records the optional usual retailer when adding a catalog product without spending or recording a quote', () => {
  openOffers();
  const purchases = state().purchases;
  click(screen.getByRole('button', { name: 'Produkt', exact: true }));
  type(screen.getByLabelText('Name'), 'Fictional beans');
  type(screen.getByLabelText('Packungsgröße'), '400');
  type(screen.getByLabelText('Üblicher Preis (€)'), '2.5');
  fireEvent.change(screen.getByLabelText('Supermarkt des üblichen Preises'), {target:{value:'Norma'}});
  click(screen.getByRole('button', { name: 'Zur Beobachtung hinzufügen' }));
  const saved = state().catalog.find(item => item.name === 'Fictional beans');
  expect(saved).toMatchObject({ usualPrice:2.5, usualRetailer:'Norma', priceHistory:[] });
  expect(state().purchases).toEqual(purchases);
  expect(screen.getByLabelText('Supermarkt des üblichen Preises').value).toBe('');
});
