import { describe, test, expect } from 'vitest';
import {
  normalize,
  emptyData,
  demoData,
  KINDS,
  KEY_BY_KIND,
  toRows,
  fromRows
} from '../../src/domain/householdData.js';

describe('normalize (Datenmodell + Migration)', () => {
  test('übersetzt alte spanische Werte ins Deutsche', () => {
    const n = normalize({
      stock: [{ id: 'a', name: 'Arroz', location: 'Despensa', unit: 'paquetes', closed: 1, opened: 0 }],
      freezerMeals: [{ id: 'm', name: 'Lentejas', location: 'Congelador grande', portions: 2 }],
      catalog: [{ id: 'c', name: 'X', unit: 'ud', defaultLocation: 'Despensa' }]
    });
    expect(n.stock[0].location).toBe('Schrank 1');
    expect(n.stock[0].unit).toBe('Packungen');
    expect(n.freezerMeals[0].location).toBe('Großer Gefrierschrank');
    expect(n.catalog[0].unit).toBe('Stk');
    expect(n.catalog[0].defaultLocation).toBe('Schrank 1');
  });

  test('„Speisekammer“ aus der Vorversion wird zu „Schrank 1“', () => {
    const n = normalize({ stock: [{ id: 'a', name: 'Reis', location: 'Speisekammer' }] });
    expect(n.stock[0].location).toBe('Schrank 1');
  });

  test('Standard-Kategorien nur, wenn keine Kategorien vorhanden sind (undefined)', () => {
    expect(normalize({}).categories.map(c => c.name)).toEqual(['Schrank 1', 'Schrank 2', 'Kühlschrank']);
    // Ein leeres Array ist eine bewusste Angabe (z. B. aus der Cloud) und bleibt leer
    expect(normalize({ categories: [] }).categories).toEqual([]);
  });

  test('Standard-Kategorien haben feste IDs (zwei Geräte erzeugen keine Duplikate)', () => {
    const a = normalize({}).categories.map(c => c.id);
    const b = normalize({}).categories.map(c => c.id);
    expect(a).toEqual(b);
  });

  test('S-Portionen werden auf 0..portions begrenzt', () => {
    const n = normalize({
      freezerMeals: [
        { id: '1', name: 'a', portions: 2, small: 5 },
        { id: '2', name: 'b', portions: 2, small: -3 },
        { id: '3', name: 'c', portions: 2, small: 'x' },
        { id: '4', name: 'd', portions: 4, small: 1 },
        { id: '5', name: 'e', portions: 3 }
      ]
    });
    expect(n.freezerMeals.map(m => m.small)).toEqual([2, 0, 0, 1, 0]);
  });

  test('fehlende Felder bekommen Standardwerte', () => {
    const n = normalize({
      stock: [{ id: 's', name: 'x', location: 'Schrank 1' }],
      freezerMeals: [{ id: 'm', name: 'y', portions: 1 }],
      shopping: [{ id: 'k', name: 'z' }],
      purchases: [{ id: 'p', date: '2026-01-01', shop: 'Rewe', price: 1 }]
    });
    expect(n.stock[0]).toMatchObject({ min: 0, ean: '', notes: '' });
    expect(n.freezerMeals[0]).toMatchObject({ category: '', pdfPath: '', photoPath: '', ingredients: [], small: 0 });
    expect(n.shopping[0].qty).toBe(1);
    expect(n.purchases[0]).toMatchObject({ qty: 1, saving: 0, usual: 0 });
    expect(n.plan).toEqual([]);
    expect(n.cooks).toEqual([]);
  });

  test('Einträge ohne ID bekommen eine', () => {
    const n = normalize({ stock: [{ name: 'ohne id' }] });
    expect(typeof n.stock[0].id).toBe('string');
    expect(n.stock[0].id.length).toBeGreaterThan(10);
  });

  test('bestehende Werte werden nicht überschrieben', () => {
    const n = normalize({ stock: [{ id: 's', name: 'x', min: 4, ean: '123' }] });
    expect(n.stock[0]).toMatchObject({ min: 4, ean: '123' });
  });

  test('Protokoll: Standard-Scope „freezer“ und neueste zuerst', () => {
    const n = normalize({
      freezerLog: [
        { id: 'a', ts: '2026-01-01T10:00:00Z', name: 'x', qty: 1, type: 'in' },
        { id: 'b', ts: '2026-03-01T10:00:00Z', name: 'x', qty: 1, type: 'in', scope: 'stock' }
      ]
    });
    expect(n.freezerLog.map(x => x.id)).toEqual(['b', 'a']);
    expect(n.freezerLog[1].scope).toBe('freezer');
  });

  test('ist idempotent (zweimal normalisieren ändert nichts)', () => {
    const once = normalize({
      stock: [{ id: 's', name: 'x', location: 'Despensa', unit: 'paquetes' }],
      freezerMeals: [{ id: 'm', name: 'y', portions: 2, small: 1 }]
    });
    const twice = normalize(once);
    expect(twice).toEqual(once);
  });
});


describe('ARCH-07: Household data model', () => {
  test('maps all supported entity kinds without losing normalized records', () => {
    const input = normalize(
      Object.fromEntries(
        Object.keys(KINDS).map(key => [
          key,
          [{ id: 'fictional-' + key, name: key }]
        ])
      )
    );

    const rows = toRows(
      input,
      'fictional-household',
      'fictional-client'
    );

    expect(rows).toHaveLength(Object.keys(KINDS).length);

    for (const row of rows) {
      expect(row.household_id).toBe('fictional-household');
      expect(row.client).toBe('fictional-client');

      const key = KEY_BY_KIND[row.kind];

      expect(KINDS[key]).toBe(row.kind);
      expect(row.data).toEqual(input[key][0]);
      expect(row.id).toBe(row.data.id);
    }

    expect(fromRows(rows)).toEqual(input);
  });

  test('ignores unknown record kinds and preserves explicitly empty categories', () => {
    const result = fromRows([
      {
        id: 'unknown-1',
        kind: 'unsupported-kind',
        data: { id: 'unknown-1' }
      }
    ]);

    expect(Object.keys(result).sort()).toEqual(
      Object.keys(KINDS).sort()
    );

    for (const key of Object.keys(KINDS)) {
      expect(result[key]).toEqual([]);
    }

    expect(fromRows([])).toEqual(result);
  });

  test('uses the supplied client identity for each conversion', () => {
    const data = normalize({
      categories: [],
      stock: [{ id: 'fictional-stock', name: 'Rice' }]
    });

    const first = toRows(
      data, 'household-a', 'client-a'
    );

    const second = toRows(
      data, 'household-b', 'client-b'
    );

    expect(first[0]).toMatchObject({
      household_id: 'household-a',
      client: 'client-a',
      id: 'fictional-stock'
    });

    expect(second[0]).toMatchObject({
      household_id: 'household-b',
      client: 'client-b',
      id: 'fictional-stock'
    });

    expect(first[0].client).toBe('client-a');
    expect(first[0].data).toEqual(second[0].data);
  });

  test('creates independent empty and demonstration snapshots', () => {
    const empty = emptyData();

    empty.categories[0].name = 'Modified category';
    empty.stock.push({ id: 'fictional-stock' });

    expect(emptyData().categories[0].name).toBe('Schrank 1');
    expect(emptyData().stock).toEqual([]);

    const demo = demoData();
    const untouched = demoData();

    demo.categories.push({
      id: 'fictional-category',
      name: 'Modified category'
    });

    demo.stock.length = 0;

    expect(demoData()).toEqual(untouched);
  });

  test('normalization does not modify the source records', () => {
    const input = {
      categories: [],
      stock: [{
        id: 'fictional-stock',
        name: 'Rice',
        location: 'Despensa',
        unit: 'paquetes'
      }],
      freezerMeals: [{
        id: 'fictional-meal',
        portions: 2,
        small: 8
      }]
    };

    const before = structuredClone(input);
    const result = normalize(input);

    expect(input).toEqual(before);
    expect(result.stock[0].location).toBe('Schrank 1');
    expect(result.stock[0].unit).toBe('Packungen');
    expect(result.freezerMeals[0].small).toBe(2);
  });
});
