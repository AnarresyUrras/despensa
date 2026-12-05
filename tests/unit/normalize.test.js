import { describe, test, expect } from 'vitest';
import { __internals } from '../../src/App.jsx';

const { normalize } = __internals;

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
