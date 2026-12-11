import { describe, test, expect } from 'vitest';
import {
  computeNeeds,
  syncAutoShopping,
  dismissShoppingRequirement,
  restoreShoppingRequirement,
  isShoppingDismissal,
  DISMISSAL_DURATION_MS,
  deriveShoppingRequirements,
  projectShoppingState,
  setShoppingChecked,
  selectShoppingItems,
  isShoppingCheck
} from '../../src/features/shopping/shoppingRequirements.js';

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

  test('preserves purchase history when new stock requirements arise', () => {
    const d = base({
      stock: [{
        id: 's1',
        name: 'Reis',
        closed: 0,
        opened: 0,
        min: 2
      }]
    });

    syncAutoShopping(d);

    d.shopping[0].done = true;
    d.stock[0].closed = 2;

    syncAutoShopping(d);

    expect(d.shopping).toHaveLength(1);

    const historical = structuredClone(d.shopping[0]);

    expect(historical).toMatchObject({
      id: 'bought:legacy:auto:s1',
      requirementId: 'auto:s1',
      done: true,
      qty: 2
    });

    d.stock[0].closed = 0;

    syncAutoShopping(d);

    expect(d.shopping).toHaveLength(2);
    expect(d.shopping).toContainEqual(historical);

    expect(d.shopping.find(x => x.id === 'auto:s1'))
      .toMatchObject({ done: false, qty: 2 });

    syncAutoShopping(d);

    expect(d.shopping).toHaveLength(2);
    expect(d.shopping).toContainEqual(historical);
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
    expect(d.shopping.map(x => x.id)).toEqual(['bought:legacy:auto:gone2']);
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

  // BUG-01: an existing shortage must not rewrite a purchase.
  test('preserves a completed entry independently of an existing shortage', () => {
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

    expect(d.shopping).toHaveLength(2);

    expect(d.shopping.find(x => x.id === "auto:s1"))
      .toMatchObject({ qty: 2, done: false });

    expect(d.shopping.find(
      x => x.id === "bought:legacy:auto:s1"
    )).toMatchObject({ qty: 2, done: true });
  });
});


describe('BUG-01: Shopping dismissal decisions', () => {
  const now = Date.parse('2026-01-01T10:00:00Z');

  const shortage = () => base({
    stock: [{
      id: 's1',
      name: 'Reis',
      closed: 0,
      opened: 0,
      min: 2
    }]
  });

  test('preserves one dismissal across repeated recalculations', () => {
    const d = shortage();
    syncAutoShopping(d, { now });

    expect(dismissShoppingRequirement(d, 'auto:s1', now)).toBe(true);
    expect(dismissShoppingRequirement(d, 'auto:s1', now)).toBe(false);

    for (let i = 0; i < 3; i++) {
      syncAutoShopping(d, { now });
    }

    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0]).toMatchObject({
      id: 'dismiss:auto:s1',
      dismissalFor: 'auto:s1',
      dismissedUntil: now + DISMISSAL_DURATION_MS
    });
  });

  test('restores a dismissed free recipe ingredient', () => {
    const d = withRecipe([
      { stockId: '', name: 'Onion', qty: 2 }
    ]);

    syncAutoShopping(d, { now });
    dismissShoppingRequirement(d, 'rez:onion', now);
    syncAutoShopping(d, { now });

    expect(d.shopping.filter(isShoppingDismissal)).toHaveLength(1);
    expect(d.shopping.some(x => x.id === 'rez:onion')).toBe(false);

    restoreShoppingRequirement(d, 'dismiss:rez:onion');
    syncAutoShopping(d, { now });

    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0]).toMatchObject({
      id: 'rez:onion',
      qty: 2,
      done: false
    });
  });

  test('reactivates a requirement exactly at dismissal expiration', () => {
    const d = shortage();

    syncAutoShopping(d, { now });
    dismissShoppingRequirement(d, 'auto:s1', now);

    syncAutoShopping(d, {
      now: now + DISMISSAL_DURATION_MS - 1
    });

    expect(d.shopping.filter(isShoppingDismissal)).toHaveLength(1);

    syncAutoShopping(d, {
      now: now + DISMISSAL_DURATION_MS
    });

    expect(d.shopping).toHaveLength(1);
    expect(d.shopping[0]).toMatchObject({
      id: 'auto:s1',
      qty: 2,
      done: false
    });
  });

  test('does not dismiss a manual item or recreate a covered requirement', () => {
    const d = shortage();

    const manual = {
      id: 'manual-1',
      name: 'Reis',
      qty: 5,
      done: false
    };

    d.shopping.push(manual);
    syncAutoShopping(d, { now });

    expect(dismissShoppingRequirement(d, manual.id, now)).toBe(false);
    dismissShoppingRequirement(d, 'auto:s1', now);

    d.stock[0].closed = 2;

    restoreShoppingRequirement(d, 'dismiss:auto:s1');
    syncAutoShopping(d, { now });

    expect(d.shopping).toEqual([manual]);
  });
});


describe('BUG-01: Derived shopping requirements', () => {
  test('returns only shortages below the minimum stock level', () => {
    const d = base({
      stock: [
        {
          id: 'below',
          name: 'Rice',
          closed: 1,
          opened: 0,
          min: 2
        },
        {
          id: 'equal',
          name: 'Pasta',
          closed: 2,
          opened: 0,
          min: 2
        },
        {
          id: 'above',
          name: 'Lentils',
          closed: 3,
          opened: 1,
          min: 2
        }
      ]
    });

    expect(deriveShoppingRequirements(d)).toEqual([
      {
        id: 'auto:below',
        name: 'Rice',
        qty: 1,
        done: false,
        stockId: 'below',
        auto: true,
        note: 'Mindestbestand'
      }
    ]);
  });

  test('combines multiple planned recipes and minimum stock', () => {
    const d = base({
      stock: [{
        id: 's1',
        name: 'Reis',
        closed: 2,
        opened: 1,
        min: 2
      }],
      freezerMeals: [
        {
          id: 'm1',
          name: 'Recipe A',
          ingredients: [{
            stockId: 's1',
            name: 'Reis',
            qty: 3
          }]
        },
        {
          id: 'm2',
          name: 'Recipe B',
          ingredients: [{
            stockId: 's1',
            name: 'Reis',
            qty: 2
          }]
        }
      ],
      cooks: [
        { id: 'cook:1', mealId: 'm1' },
        { id: 'cook:2', mealId: 'm2' }
      ]
    });

    expect(deriveShoppingRequirements(d)).toEqual([
      expect.objectContaining({
        id: 'auto:s1',
        qty: 4,
        note: 'Rezept: Recipe A, Recipe B \u00b7 Mindestbestand'
      })
    ]);
  });

  test('does not mutate household data or its nested objects', () => {
    const d = withRecipe([
      { stockId: 's1', name: 'Reis', qty: 3 },
      { stockId: '', name: 'Onion', qty: 2 }
    ]);

    const before = structuredClone(d);

    const first = deriveShoppingRequirements(d);
    const second = deriveShoppingRequirements(d);

    expect(d).toEqual(before);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);

    first[0].qty = 999;

    expect(deriveShoppingRequirements(d)).toEqual(second);
    expect(d).toEqual(before);
  });

  test('calculates requirements independently of saved user decisions', () => {
    const d = withRecipe([
      { stockId: 's1', name: 'Reis', qty: 3 }
    ]);

    const expected = deriveShoppingRequirements(d);
    const now = Date.parse('2026-01-01T10:00:00Z');

    syncAutoShopping(d, { now });
    dismissShoppingRequirement(d, 'auto:s1', now);

    d.shopping.push({
      id: 'manual-1',
      name: 'Reis',
      qty: 5,
      done: true
    });

    expect(deriveShoppingRequirements(d)).toEqual(expected);

    syncAutoShopping(d, { now });

    expect(d.shopping.some(
      item => item.id === 'auto:s1'
    )).toBe(false);

    expect(d.shopping.filter(isShoppingDismissal))
      .toHaveLength(1);
  });

  test('updates free ingredients when planned recipes are removed', () => {
    const d = withRecipe([
      { stockId: '', name: 'Onion', qty: 2 },
      { stockId: '', name: ' onion ', qty: 1 }
    ]);

    expect(deriveShoppingRequirements(d)).toEqual([
      expect.objectContaining({
        id: 'rez:onion',
        qty: 3
      })
    ]);

    d.cooks = [];

    expect(deriveShoppingRequirements(d)).toEqual([]);
  });
});


describe('BUG-01: Independent shopping completion', () => {
  test('preserves checks during unrelated changes but reopens increased requirements', () => {
    const d = base({
      stock: [{
        id: 's1',
        name: 'Reis',
        closed: 1,
        opened: 0,
        min: 3
      }]
    });

    syncAutoShopping(d);
    setShoppingChecked(d, 'auto:s1', true);

    d.shopping.push({
      id: 'manual-1',
      name: 'Milk',
      qty: 1,
      done: false
    });

    syncAutoShopping(d);
    syncAutoShopping(d);

    expect(selectShoppingItems(d).find(x => x.id === 'auto:s1'))
      .toMatchObject({ checked: true, qty: 2 });

    expect(d.stock[0].closed).toBe(1);

    d.stock[0].closed = 0;
    syncAutoShopping(d);

    expect(selectShoppingItems(d).find(x => x.id === 'auto:s1'))
      .toMatchObject({ checked: false, qty: 3 });

    expect(d.shopping.filter(isShoppingCheck)).toEqual([]);
  });
});


describe('BUG-01: Historical purchase compatibility', () => {
  test('derives a new requirement without rewriting historical purchases', () => {
    const historical = {
      id: 'auto:s1',
      stockId: 's1',
      name: 'Rice',
      qty: 5,
      auto: true,
      done: true
    };

    const d = base({
      stock: [{
        id: 's1',
        name: 'Rice',
        closed: 0,
        opened: 0,
        min: 2
      }],
      shopping: [historical]
    });

    const before = structuredClone(d);

    const projected = projectShoppingState(d);

    expect(d).toEqual(before);

    expect(projected.shopping).toEqual([
      {
        ...historical,
        id: 'bought:legacy:auto:s1',
        requirementId: 'auto:s1'
      },
      expect.objectContaining({
        id: 'auto:s1',
        qty: 2,
        done: false
      })
    ]);

    expect(projectShoppingState(d)).toEqual(projected);

    expect(projectShoppingState(projected)).toEqual(projected);
  });
});


describe('BUG-01: Compatible shopping units', () => {
  test('preserves checks for compatible units and invalidates incompatible units', () => {
    const d = base({
      stock: [{
        id: 's1',
        name: 'Fictional beans',
        closed: 0,
        opened: 0,
        min: 2,
        unit: 'Dosen'
      }]
    });

    syncAutoShopping(d);
    setShoppingChecked(d, 'auto:s1', true);

    expect(d.shopping.find(isShoppingCheck))
      .toMatchObject({
        checkedFor: 'auto:s1',
        qty: 2,
        unit: 'Dosen'
      });

    // An unrelated product does not invalidate the check.
    d.stock.push({
      id: 's2',
      name: 'Fictional pasta',
      closed: 5,
      opened: 0,
      min: 0,
      unit: 'Packungen'
    });

    syncAutoShopping(d);

    expect(selectShoppingItems(d).find(
      item => item.id === 'auto:s1'
    )).toMatchObject({
      checked: true,
      unit: 'Dosen',
      qty: 2
    });

    // The same numerical quantity in another unit is
    // not the same shopping decision.
    d.stock[0].unit = 'Gl\u00e4ser';

    syncAutoShopping(d);

    expect(d.shopping.filter(isShoppingCheck)).toEqual([]);

    expect(selectShoppingItems(d).find(
      item => item.id === 'auto:s1'
    )).toMatchObject({
      checked: false,
      unit: 'Gl\u00e4ser',
      qty: 2
    });
  });

  test('does not reinterpret historical purchase units or invent units for free ingredients', () => {
    const historical = {
      id: 'bought:fixture',
      name: 'Fictional beans',
      stockId: 's1',
      requirementId: 'auto:s1',
      qty: 4,
      unit: 'Dosen',
      auto: true,
      done: true
    };

    const d = withRecipe([
      {
        stockId: '',
        name: 'Onion',
        qty: 2
      }
    ], {
      stock: [{
        id: 's1',
        name: historical.name,
        closed: 2,
        opened: 0,
        min: 2,
        unit: 'Gl\u00e4ser'
      }],
      shopping: [historical]
    });

    syncAutoShopping(d);

    expect(selectShoppingItems(d).find(
      item => item.id === historical.id
    )).toMatchObject({
      unit: 'Dosen',
      qty: 4,
      done: true
    });

    expect(selectShoppingItems(d).find(
      item => item.id === 'rez:onion'
    )).toMatchObject({
      qty: 2,
      unit: null
    });

    expect(d.shopping.find(
      item => item.id === historical.id
    )).toEqual(historical);
  });
});
