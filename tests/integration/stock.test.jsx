import { describe, test, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, click, type, field, answerPrompts, isoDay } from '../helpers.jsx';

const openStock = extra => renderApp(extra, 'Vorrat');
const h3 = text => screen.getByText(text, { selector: 'h3' });
const scannerModal = () => screen.getByRole('dialog', { name: 'Barcode scannen' });

/** Open-Food-Facts-Antwort simulieren */
const mockOff = product =>
  vi.stubGlobal('fetch', vi.fn(() =>
    Promise.resolve({
      ok: Boolean(product),
      status: product ? 200 : 404,
      json: () => Promise.resolve(product ? { status: 1, product } : { status: 0 })
    })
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

  test('selects manual stock locations by ID while showing the label', () => {
    openStock({ categories: [{ id: 'shelf-a', name: 'Schrank 1' }, { id: 'shelf-b', name: 'Cans shelf' }] });
    click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    type(field('Produkt'), 'Beans');
    const select = screen.getByRole('combobox', { name: 'Lagerort' });
    expect(select.value).toBe('shelf-a');
    expect(within(select).getByRole('option', { name: 'Cans shelf' }).value).toBe('shelf-b');
    type(select, 'shelf-b');
    click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    const saved = state().stock.find(item => item.name === 'Beans');
    expect(saved.location).toBe('Cans shelf');
    expect(saved).not.toHaveProperty('locationId');
  });

  test('neue Kategorie anlegen; Duplikate (egal welche Schreibweise) werden abgelehnt', () => {
    openStock();
    answerPrompts('Keller');
    click(screen.getByText('Lagerort hinzufügen'));
    expect(h3('Keller')).toBeTruthy();
    expect(state().categories.map(c => c.name)).toContain('Keller');

    answerPrompts('keller');
    click(screen.getByText('Lagerort hinzufügen'));
    expect(state().categories.filter(c => /keller/i.test(c.name))).toHaveLength(1);
    expect(screen.getByText('Diesen Lagerort gibt es schon.')).toBeTruthy();
  });

  test('abgebrochenes oder leeres Kategorie-Prompt legt nichts an', () => {
    openStock();
    answerPrompts(null);
    click(screen.getByText('Lagerort hinzufügen'));
    answerPrompts('   ');
    click(screen.getByText('Lagerort hinzufügen'));
    expect(state().categories).toHaveLength(3);
  });

  test('Kategorie mit Produkten kann nicht gelöscht werden, leere schon', () => {
    openStock();
    const del = name => h3(name).closest('section').querySelector('[title="Lagerort löschen"]');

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
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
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
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(screen.getByTitle('Löschen'));
    expect(state().stock).toHaveLength(1);
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(screen.getByTitle('Löschen'));
    expect(state().stock).toHaveLength(0);
  });

  test('UX-05: collapsing a location hides its products without changing inventory', () => {
    openStock();
    const before = state();
    const toggle = screen.getByRole('button', { name: 'Lagerort Schrank 1', exact: true });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTitle('Geschlossene Packung verbrauchen')).toBeNull();
    expect(state()).toEqual(before);
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTitle('Geschlossene Packung verbrauchen')).toBeTruthy();
  });

  test('UX-05: search reveals matches in collapsed locations and restores collapse state', () => {
    openStock({ stock: [
      { id: 'a', name: 'Reis', location: 'Schrank 1', closed: 2, opened: 0, unit: 'Packungen' },
      { id: 'b', name: 'Reis Vollkorn', location: 'Schrank 2', closed: 1, opened: 0, unit: 'Packungen' }
    ] });
    const first = () => screen.getByRole('button', { name: 'Lagerort Schrank 1', exact: true });
    const second = () => screen.getByRole('button', { name: 'Lagerort Schrank 2', exact: true });
    click(first());
    click(second());
    const search = screen.getByPlaceholderText('Produkt suchen…');
    type(search, 'reis');
    expect(first().getAttribute('aria-expanded')).toBe('true');
    expect(second().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByTitle('Geschlossene Packung verbrauchen')).toHaveLength(2);
    expect(first().disabled).toBe(true);
    type(search, '');
    expect(first().getAttribute('aria-expanded')).toBe('false');
    expect(second().getAttribute('aria-expanded')).toBe('false');
  });

  test('Suche blendet leere Kategorien aus', () => {
    openStock();
    type(screen.getByPlaceholderText('Produkt suchen…'), 'reis');
    expect(h3('Schrank 1')).toBeTruthy();
    expect(screen.queryByText('Kühlschrank', { selector: 'h3' })).toBeNull();
  });
});

describe('Vorrat: Hinzufügen per Barcode', () => {
  test('das ausführliche Formular ist zu; ohne Scan gibt es keine Scan-Speicheraktion', () => {
    openStock();
    expect(screen.queryByText('Produkt manuell hinzufügen')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Im Bestand speichern' })).toBeNull();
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

  test('UX-05: saves a recognized barcode with the chosen category and quantity', async () => {
    mockOff({ product_name_de: 'Test Bohnen' });
    openStock();
    expect(screen.queryByRole('combobox', { name: 'Lagerort' })).toBeNull();
    click(screen.getByRole('button', { name: 'Barcode scannen' }));
    type(screen.getByPlaceholderText(/EAN/), '4001234567890');
    click(screen.getByText('OK'));

    const review = await screen.findByRole('group', { name: 'Gescanntes Produkt' });
    expect(review.textContent).toContain('Test Bohnen');
    type(screen.getByRole('combobox', { name: 'Lagerort' }), 'cat:schrank-2');
    type(field('Anzahl'), '3');
    click(screen.getByRole('button', { name: 'Im Bestand speichern' }));

    expect(state().stock.find(x => x.name === 'Test Bohnen')).toMatchObject({
      location: 'Schrank 2', closed: 3, ean: '4001234567890'
    });
    expect(screen.queryByRole('group', { name: 'Gescanntes Produkt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Im Bestand speichern' })).toBeNull();
  });

  test('UX-05: scanning from a collapsed location preselects that location', async () => {
    mockOff({ product_name_de: 'Test Bohnen' });
    openStock();
    click(screen.getByRole('button', { name: 'Lagerort Schrank 2', exact: true }));
    click(screen.getByRole('button', { name: 'Produkt in Schrank 2 scannen' }));
    type(screen.getByPlaceholderText(/EAN/), '4001234567890');
    click(screen.getByText('OK'));
    await screen.findByRole('group', { name: 'Gescanntes Produkt' });
    expect(screen.getByRole('combobox', { name: 'Lagerort' }).value).toBe('cat:schrank-2');
    click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(state().stock.find(x => x.name === 'Test Bohnen').location).toBe('Schrank 2');
  });

  test('UX-05: discarding a recognized barcode does not change stock or movements', async () => {
    mockOff({ product_name_de: 'Test Bohnen' });
    openStock();
    const before = state();
    click(screen.getByRole('button', { name: 'Barcode scannen' }));
    type(screen.getByPlaceholderText(/EAN/), '4001234567890');
    click(screen.getByText('OK'));
    await screen.findByRole('group', { name: 'Gescanntes Produkt' });

    click(screen.getByRole('button', { name: 'Gescanntes Produkt verwerfen' }));

    expect(screen.queryByRole('group', { name: 'Gescanntes Produkt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Im Bestand speichern' })).toBeNull();
    expect(state().stock).toEqual(before.stock);
    expect(state().freezerLog).toEqual(before.freezerLog);
  });

  test('Barcode eines vorhandenen Produkts erhöht dessen Menge statt ein Duplikat anzulegen', async () => {
    mockOff(null); // Open Food Facts wird gar nicht gebraucht
    openStock({ stock: [{ id: 'a', name: 'Reis', ean: '123', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Packungen' }] });
    click(screen.getByText('Barcode scannen'));
    type(screen.getByPlaceholderText(/EAN/), '123');
    click(screen.getByText('OK'));

    await screen.findByText('bereits im Vorrat');
    expect(screen.queryByRole('combobox', { name: 'Lagerort' })).toBeNull();
    expect(screen.getByText('Wird am bisherigen Lagerort ergänzt.')).toBeTruthy();
    type(screen.getByText('Anzahl').querySelector('input'), '2');
    click(screen.getByText('Im Bestand speichern').closest('button'));

    expect(state().stock).toHaveLength(1);
    expect(state().stock[0]).toMatchObject({ closed: 3, location: 'Schrank 1' });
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
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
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
    click(screen.getByRole('button', { name: 'Erledigt 1' }));
    click(screen.getByRole('button', { name: 'Kauf erfassen' }));
    type(screen.getByLabelText(/Gekaufte Einheiten/), '2');
    click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
    expect(state().stock[0].closed).toBe(4);
    expect(state().stock[0].opened).toBe(1);
  });

  test('checking and unchecking a requirement does not change inventory', () => {
    openStock({ stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 0, opened: 0, min: 2, unit: 'Packungen' }] });
    answerPrompts('Keller');
    click(screen.getByText('Lagerort hinzufügen')); // löst eine Aktualisierung aus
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
