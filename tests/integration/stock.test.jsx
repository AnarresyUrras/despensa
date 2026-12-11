import { describe, test, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click, type, field, answerPrompts, isoDay } from '../helpers.jsx';

const openStock = extra => renderApp(extra, 'Vorrat');
const h3 = text => screen.getByText(text, { selector: 'h3' });
const scannerModal = () => screen.getByText('Barcode scannen', { selector: 'b' }).closest('.card');

/** Open-Food-Facts-Antwort simulieren */
const mockOff = product =>
  vi.stubGlobal('fetch', vi.fn(() =>
    Promise.resolve({ json: () => Promise.resolve(product ? { status: 1, product } : { status: 0 }) })
  ));

describe('Vorrat: Kategorien und kleine Karten', () => {
  test('zeigt die Standard-Kategorien als Abschnitte', () => {
    openStock();
    expect(h3('Schrank 1')).toBeTruthy();
    expect(h3('Schrank 2')).toBeTruthy();
    expect(h3('Kühlschrank')).toBeTruthy();
  });

  test('Produkte erscheinen in ihrer Kategorie; unbekannte Orte unter „Sonstige“', () => {
    openStock({
      stock: [
        { id: 'a', name: 'Reis', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Packungen' },
        { id: 'b', name: 'Eis', location: 'Gefrierschrank', closed: 1, opened: 0, unit: 'Packungen' }
      ]
    });
    expect(h3('Sonstige')).toBeTruthy();
    const group = h3('Sonstige').closest('section');
    expect(group.textContent).toContain('Eis');
    expect(group.textContent).not.toContain('Reis');
  });

  test('neue Kategorie anlegen; Duplikate (egal welche Schreibweise) werden abgelehnt', () => {
    openStock();
    answerPrompts('Keller');
    click(screen.getByText('Kategorie hinzufügen'));
    expect(h3('Keller')).toBeTruthy();
    expect(state().categories.map(c => c.name)).toContain('Keller');

    answerPrompts('keller');
    click(screen.getByText('Kategorie hinzufügen'));
    expect(state().categories.filter(c => /keller/i.test(c.name))).toHaveLength(1);
    expect(screen.getByText('Diese Kategorie gibt es schon.')).toBeTruthy();
  });

  test('abgebrochenes oder leeres Kategorie-Prompt legt nichts an', () => {
    openStock();
    answerPrompts(null);
    click(screen.getByText('Kategorie hinzufügen'));
    answerPrompts('   ');
    click(screen.getByText('Kategorie hinzufügen'));
    expect(state().categories).toHaveLength(3);
  });

  test('Kategorie mit Produkten kann nicht gelöscht werden, leere schon', () => {
    openStock();
    const del = name => h3(name).closest('section').querySelector('[title="Kategorie löschen"]');

    click(del('Schrank 1')); // enthält „Reis“
    expect(screen.getByText(/enthält noch Produkte/)).toBeTruthy();
    expect(state().categories.map(c => c.name)).toContain('Schrank 1');

    click(del('Schrank 2'));
    expect(state().categories.map(c => c.name)).not.toContain('Schrank 2');
  });

  test('geschlossene/geöffnete Packung verbrauchen (mit Protokoll)', () => {
    openStock();
    click(screen.getByTitle('Geschlossene Packung verbrauchen'));
    click(screen.getByTitle('Geöffnete Packung verbrauchen'));
    const s = state().stock[0];
    expect([s.closed, s.opened]).toEqual([1, 0]);
    // gleiche Richtung am selben Tag -> EIN gruppierter Eintrag
    const log = state().freezerLog.filter(l => l.scope === 'stock' && l.name === 'Reis');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ qty: 2, count: 2, type: 'out' });
    expect(log[0].note).toContain('geschlossene Packung');
    expect(log[0].note).toContain('geöffnete Packung');
  });

  test('Verbrauchen-Buttons sind bei 0 deaktiviert', () => {
    openStock({ stock: [{ id: 'a', name: 'Reis', location: 'Schrank 1', closed: 0, opened: 0, unit: 'Packungen' }] });
    expect(screen.getByTitle('Geschlossene Packung verbrauchen').disabled).toBe(true);
    expect(screen.getByTitle('Geöffnete Packung verbrauchen').disabled).toBe(true);
  });

  test('Produkt bearbeiten (Name, Kategorie) und Mengenkorrektur wird protokolliert', () => {
    openStock();
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Basmatireis');
    type(field('Geschlossene Packungen'), '5');
    click(screen.getByText('Speichern'));
    const s = state().stock[0];
    expect([s.name, s.closed]).toEqual(['Basmatireis', 5]);
    expect(state().freezerLog.some(l => l.scope === 'stock' && l.note.includes('Korrektur') && l.qty === 3)).toBe(true);
  });

  test('Produkt löschen nur nach Bestätigung', () => {
    openStock();
    globalThis.confirm.mockReturnValueOnce(false);
    click(screen.getByTitle('Löschen'));
    expect(state().stock).toHaveLength(1);
    click(screen.getByTitle('Löschen'));
    expect(state().stock).toHaveLength(0);
  });

  test('Suche blendet leere Kategorien aus', () => {
    openStock();
    type(screen.getByPlaceholderText('Produkt suchen…'), 'reis');
    expect(h3('Schrank 1')).toBeTruthy();
    expect(screen.queryByText('Kühlschrank', { selector: 'h3' })).toBeNull();
  });
});

describe('Vorrat: Hinzufügen per Barcode', () => {
  test('das ausführliche Formular ist zu; „Im Bestand speichern“ ist ohne Scan deaktiviert', () => {
    openStock();
    expect(screen.queryByText('Produkt manuell hinzufügen')).toBeNull();
    expect(screen.getByText('Im Bestand speichern').closest('button').disabled).toBe(true);
  });

  test('Scanner abbrechen öffnet das Formular; manuell speichern legt das Produkt an', () => {
    openStock();
    click(screen.getByText('Barcode scannen'));
    click(scannerModal().querySelector('button')); // X
    expect(screen.getByText('Produkt manuell hinzufügen')).toBeTruthy();

    type(field('Produkt'), 'Nudeln');
    click(screen.getAllByText('Im Bestand speichern').pop());
    const s = state().stock.find(x => x.name === 'Nudeln');
    expect(s).toMatchObject({ closed: 1, opened: 0, location: 'Schrank 1' });
    expect(screen.queryByText('Produkt manuell hinzufügen')).toBeNull();
  });

  test('erkannter Barcode: Name kommt von Open Food Facts, Speichern mit einem Klick', async () => {
    mockOff({ product_name_de: 'Spaghetti', product_quantity: 500, product_quantity_unit: 'g' });
    openStock();
    click(screen.getByText('Barcode scannen'));
    type(screen.getByPlaceholderText(/EAN/), '4001234567890');
    click(screen.getByText('OK'));

    await screen.findByText('Spaghetti');
    expect(screen.queryByText('Produkt manuell hinzufügen')).toBeNull();
    click(screen.getByText('Im Bestand speichern').closest('button'));

    const s = state().stock.find(x => x.name === 'Spaghetti');
    expect(s).toMatchObject({ ean: '4001234567890', closed: 1 });
  });

  test('Barcode eines vorhandenen Produkts erhöht dessen Menge statt ein Duplikat anzulegen', async () => {
    mockOff(null); // Open Food Facts wird gar nicht gebraucht
    openStock({ stock: [{ id: 'a', name: 'Reis', ean: '123', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Packungen' }] });
    click(screen.getByText('Barcode scannen'));
    type(screen.getByPlaceholderText(/EAN/), '123');
    click(screen.getByText('OK'));

    await screen.findByText('bereits im Vorrat');
    type(screen.getByText('Anzahl').querySelector('input'), '2');
    click(screen.getByText('Im Bestand speichern').closest('button'));

    expect(state().stock).toHaveLength(1);
    expect(state().stock[0].closed).toBe(3);
  });

  test('unbekannter Barcode öffnet das Formular mit vorausgefülltem Barcode', async () => {
    mockOff(null);
    openStock();
    click(screen.getByText('Barcode scannen'));
    type(screen.getByPlaceholderText(/EAN/), '999');
    click(screen.getByText('OK'));
    await screen.findByText('Produkt manuell hinzufügen');
    expect(screen.getByText('Barcode: 999')).toBeTruthy();
  });

  test('allows manual product entry without opening the barcode scanner', () => {
    openStock();

    expect(screen.queryByText('Produkt manuell hinzufügen')).toBeNull();

    click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));

    expect(screen.getByText('Produkt manuell hinzufügen')).toBeTruthy();

    type(field('Produkt'), 'Haferflocken');
    click(screen.getAllByText('Im Bestand speichern').pop());

    expect(state().stock.find(x => x.name === 'Haferflocken'))
      .toMatchObject({ closed: 1, opened: 0 });

    expect(screen.queryByText('Produkt manuell hinzufügen')).toBeNull();

    click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    expect(screen.getByText('Produkt manuell hinzufügen')).toBeTruthy();
  });
});

describe('Vorrat: Mindestbestand und Ablaufdatum', () => {
  test('Mindestbestand unterschritten -> Eintrag auf der Einkaufsliste; Einkauf bucht den Vorrat', () => {
    openStock({ stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 2, opened: 1, unit: 'Packungen' }] });
    click(screen.getByTitle('Bearbeiten'));
    type(field('Mindestbestand (0 = aus)'), '5');
    click(screen.getByText('Speichern'));

    const item = state().shopping.find(x => x.id === 'auto:s1');
    expect(item).toMatchObject({ qty: 2, stockId: 's1', auto: true });

    // Checking an item must not register an inventory movement.
    click(screen.getByText('Einkaufsliste', { selector: 'nav span' }));
    click(document.querySelector('.check'));
    expect(state().stock[0].closed).toBe(2);
    expect(state().stock[0].opened).toBe(1);

    // Explicit purchase confirmation increases closed stock.
    click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
    expect(state().stock[0].closed).toBe(4);
    expect(state().stock[0].opened).toBe(1);
  });

  test('checking and unchecking a requirement does not change inventory', () => {
    openStock({ stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 0, opened: 0, min: 2, unit: 'Packungen' }] });
    answerPrompts('Keller');
    click(screen.getByText('Kategorie hinzufügen')); // löst eine Aktualisierung aus
    click(screen.getByText('Einkaufsliste', { selector: 'nav span' }));
    const before = structuredClone(state().stock);
    const movements = structuredClone(state().freezerLog);

    click(document.querySelector('.check'));

    expect(state().stock).toEqual(before);
    expect(state().freezerLog).toEqual(movements);

    expect(state().shopping.some(
      item => item.checkedFor === 'auto:s1'
    )).toBe(true);

    click(document.querySelector('.check'));

    expect(state().stock).toEqual(before);
    expect(state().freezerLog).toEqual(movements);

    expect(state().shopping.some(
      item => item.checkedFor === 'auto:s1'
    )).toBe(false);
  });

  test('bald ablaufende Produkte erscheinen auf der Übersicht', () => {
    renderApp({
      stock: [
        { id: 'a', name: 'Joghurt', location: 'Kühlschrank', closed: 1, opened: 0, unit: 'Packungen', expiry: isoDay(2) },
        { id: 'b', name: 'Konserve', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Dosen', expiry: isoDay(200) }
      ]
    });
    const box = screen.getByText('Läuft bald ab').closest('section');
    expect(box.textContent).toContain('Joghurt');
    expect(box.textContent).not.toContain('Konserve');
  });
});
