import { describe, test, expect } from 'vitest';
import { computeNeeds, syncAutoShopping } from '../../src/features/shopping/shoppingRequirements.js';

const base = (over = {}) => ({
  stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 1, opened: 0, min: 0 }],
  freezerMeals: [],
  cooks: [],
  shopping: [],
  ...over
});

const withRecipe = (ingredients, over = {}) =>
  base({
    freezerMeals: [{ id: 'm1', name: 'Linsen', ingredients }],
    cooks: [{ id: 'cook:1', slot: 1, mealId: 'm1' }],
    ...over
  });

describe('computeNeeds', () => {
  test('summiert Zutaten aus dem Vorrat und fasst freie Zutaten über den Namen zusammen', () => {
    const d = withRecipe([
      { stockId: 's1', name: 'Reis', qty: 2 },
      { stockId: '', name: 'Zwiebeln', qty: 1 },
      { stockId: '', name: ' zwiebeln ', qty: 1 }
    ]);
    const n = computeNeeds(d);
    expect(n.byStock.get('s1').need).toBe(2);
    expect([...n.byStock.get('s1').recipes]).toEqual(['Linsen']);
    expect(n.free.get('zwiebeln')).toMatchObject({ name: 'Zwiebeln', need: 2 });
  });

  test('erkennt Vorrat auch über den Namen, wenn keine ID gesetzt ist', () => {
    const n = computeNeeds(withRecipe([{ stockId: '', name: 'reis', qty: 1 }]));
    expect(n.byStock.has('s1')).toBe(true);
    expect(n.free.size).toBe(0);
  });

  test('ohne Wochenrezepte gibt es keinen Bedarf', () => {
    const n = computeNeeds(base());
    expect(n.byStock.size + n.free.size).toBe(0);
  });
});

describe('syncAutoShopping', () => {
  test('Mindestbestand unterschritten -> automatischer Eintrag mit fester ID', () => {
    const d = base({ stock: [{ id: 's1', name: 'Reis', closed: 0, opened: 0, min: 2 }] });
    syncAutoShopping(d);
    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0]).toMatchObject({
      id: 'auto:s1', qty: 2, stockId: 's1', auto: true, done: false, note: 'Mindestbestand'
    });
  });

  test('Rezeptbedarf größer als Vorrat -> es wird nur die Differenz eingekauft', () => {
    const d = withRecipe([{ stockId: 's1', name: 'Reis', qty: 3 }]);
    syncAutoShopping(d);
    expect(d.shopping[0]).toMatchObject({ id: 'auto:s1', qty: 2 });
    expect(d.shopping[0].note).toBe('Rezept: Linsen');
  });

  test('Rezept + Mindestbestand: Mindestbestand bleibt nach dem Kochen erhalten', () => {
    const d = withRecipe([{ stockId: 's1', name: 'Reis', qty: 3 }], {
      stock: [{ id: 's1', name: 'Reis', closed: 1, opened: 0, min: 1 }]
    });
    syncAutoShopping(d);
    expect(d.shopping[0].qty).toBe(3); // 3 (Rezept) + 1 (Min.) - 1 (Vorrat)
    expect(d.shopping[0].note).toBe('Rezept: Linsen · Mindestbestand');
  });

  test('Bedarf gedeckt -> kein Eintrag', () => {
    const d = withRecipe([{ stockId: 's1', name: 'Reis', qty: 1 }]);
    syncAutoShopping(d);
    expect(d.shopping).toEqual([]);
  });

  test('offener Auto-Eintrag verschwindet, wenn der Bedarf entfällt', () => {
    const d = withRecipe([{ stockId: 's1', name: 'Reis', qty: 3 }]);
    syncAutoShopping(d);
    expect(d.shopping).toHaveLength(1);
    d.cooks = []; // Rezept entfernt
    syncAutoShopping(d);
    expect(d.shopping).toEqual([]);
  });

  test('erledigter Auto-Eintrag bleibt stehen und wird bei neuem Bedarf wieder geöffnet', () => {
    const d = base({ stock: [{ id: 's1', name: 'Reis', closed: 0, opened: 0, min: 2 }] });
    syncAutoShopping(d);
    d.shopping[0].done = true;
    d.stock[0].closed = 2; // eingekauft
    syncAutoShopping(d);
    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0].done).toBe(true);

    d.stock[0].closed = 0; // wieder aufgebraucht
    syncAutoShopping(d);
    expect(d.shopping[0]).toMatchObject({ done: false, qty: 2 });
  });

  test('freie Zutat (nicht im Vorrat) -> Eintrag „rez:<name>“', () => {
    const d = withRecipe([{ stockId: '', name: 'Zwiebeln', qty: 2 }]);
    syncAutoShopping(d);
    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0]).toMatchObject({ id: 'rez:zwiebeln', name: 'Zwiebeln', qty: 2, auto: true });
    expect(d.shopping[0].stockId).toBeUndefined();
  });

  test('freie Zutat: erledigt bleibt erledigt, verschwindet aber mit dem Rezept (auch wenn erledigt)', () => {
    const d = withRecipe([{ stockId: '', name: 'Zwiebeln', qty: 2 }]);
    syncAutoShopping(d);
    d.shopping[0].done = true;
    syncAutoShopping(d);
    expect(d.shopping[0].done).toBe(true); // nicht erneut geöffnet
    d.cooks = [];
    syncAutoShopping(d);
    expect(d.shopping).toEqual([]);
  });

  test('ist idempotent und erzeugt keine Duplikate', () => {
    const d = withRecipe([
      { stockId: 's1', name: 'Reis', qty: 3 },
      { stockId: '', name: 'Zwiebeln', qty: 1 }
    ]);
    syncAutoShopping(d);
    const first = JSON.stringify(d.shopping);
    syncAutoShopping(d);
    syncAutoShopping(d);
    expect(JSON.stringify(d.shopping)).toBe(first);
    expect(d.shopping).toHaveLength(2);
  });

  test('manuelle Einträge bleiben unberührt', () => {
    const d = base({ shopping: [{ id: 'x', name: 'Milch', done: false, qty: 1 }] });
    syncAutoShopping(d);
    expect(d.shopping).toEqual([{ id: 'x', name: 'Milch', done: false, qty: 1 }]);
  });

  test('Auto-Eintrag eines gelöschten Produkts wird entfernt (solange nicht erledigt)', () => {
    const d = base({
      stock: [],
      shopping: [
        { id: 'auto:gone', name: 'Weg', done: false, qty: 1, stockId: 'gone', auto: true },
        { id: 'auto:gone2', name: 'Weg2', done: true, qty: 1, stockId: 'gone2', auto: true }
      ]
    });
    syncAutoShopping(d);
    expect(d.shopping.map(x => x.id)).toEqual(['auto:gone2']);
  });
});


describe('ARCH-07: Shopping requirement characterization', () => {
  test('combines multiple recipes and ignores missing recipe references', () => {
    const d = base({
      freezerMeals: [
        {
          id: 'm1',
          name: 'Recipe A',
          ingredients: [
            { stockId: 's1', name: 'Reis', qty: 2 },
            { stockId: '', name: 'Onion', qty: 1 }
          ]
        },
        {
          id: 'm2',
          name: 'Recipe B',
          ingredients: [
            { stockId: 's1', name: 'Reis', qty: 3 },
            { stockId: '', name: ' onion ', qty: 2 }
          ]
        }
      ],
      cooks: [
        { id: 'cook:1', mealId: 'm1' },
        { id: 'cook:2', mealId: 'm2' },
        { id: 'cook:3', mealId: 'missing' }
      ]
    });

    const before = structuredClone(d);
    const needs = computeNeeds(d);

    expect(needs.byStock.get('s1').need).toBe(5);
    expect([...needs.byStock.get('s1').recipes]).toEqual([
      'Recipe A',
      'Recipe B'
    ]);

    expect(needs.free.get('onion').need).toBe(3);
    expect(d).toEqual(before);
  });

  test('keeps manual and automatic entries separate for the same product', () => {
    const manual = {
      id: 'manual-1',
      name: 'Reis',
      qty: 5,
      done: true
    };

    const d = base({
      stock: [{
        id: 's1',
        name: 'Reis',
        closed: 0,
        opened: 0,
        min: 2
      }],
      shopping: [structuredClone(manual)]
    });

    syncAutoShopping(d);
    syncAutoShopping(d);

    expect(d.shopping).toHaveLength(2);
    expect(d.shopping.find(x => x.id === 'manual-1')).toEqual(manual);

    expect(d.shopping.find(x => x.id === 'auto:s1')).toMatchObject({
      qty: 2,
      auto: true,
      done: false
    });
  });

  // Preserve the known BUG-01 / #10 behavior during refactoring.
  // Change this characterization when the dedicated issue is implemented.
  test('reopens a completed automatic entry if the shortage still exists', () => {
    const d = base({
      stock: [{
        id: 's1',
        name: 'Reis',
        closed: 0,
        opened: 0,
        min: 2
      }],
      shopping: [{
        id: 'auto:s1',
        stockId: 's1',
        name: 'Reis',
        qty: 2,
        auto: true,
        done: true
      }]
    });

    syncAutoShopping(d);

    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0]).toMatchObject({
      id: 'auto:s1',
      qty: 2,
      done: false
    });
  });
});
