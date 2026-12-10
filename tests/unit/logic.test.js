import { describe, test, expect } from 'vitest';
import { isoDay } from '../dateHelpers.js';

import { addDays, shiftMonth, localDay } from '../../src/utils/dates.js';
import { ageKey, expiryInfo } from '../../src/utils/expiry.js';
import { num } from '../../src/utils/numbers.js';
import { parsePrice, fmtUnitPrice } from '../../src/utils/prices.js';

import { parseIngredients } from '../../src/features/recipes/ingredientParsing.js';

import { cleanIngs } from '../../src/features/recipes/ingredientRules.js';
import { resolveStock } from '../../src/features/inventory/stockRules.js';

import { groupLog } from '../../src/features/activity/movementRules.js';

const flat = s => s.replace(/\s/g, ' '); // Normalize currency whitespace.

describe('Numbers and prices', () => {
  test('num', () => {
    expect(num('1,5')).toBe(1.5);
    expect(num('abc')).toBe(0);
    expect(num(-3)).toBe(0);
    expect(num(undefined)).toBe(0);
  });

  test('parsePrice accepts commas and decimal points', () => {
    expect(parsePrice('0,89')).toBe(0.89);
    expect(parsePrice('2.5')).toBe(2.5);
    expect(parsePrice('')).toBe(0);
  });

  test('unit price per kg, litre or item', () => {
    expect(flat(fmtUnitPrice(2, 500, 'g'))).toBe('4,00 € / kg');
    expect(flat(fmtUnitPrice(1.5, 750, 'ml'))).toBe('2,00 € / l');
    expect(flat(fmtUnitPrice(3, 6, 'Stk'))).toBe('0,50 € / Stk');
  });
});

describe('Dates', () => {
  test('addDays handles month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30'); // Daylight saving time.
  });

  test('shiftMonth', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-03', -5)).toBe('2025-10');
  });

  test('localDay matches the local calendar date', () => {
    expect(localDay(new Date().toISOString())).toBe(isoDay(0));
  });

  test('ageKey distinguishes new, medium and old items', () => {
    expect(ageKey(isoDay(-10))).toBe('new');
    expect(ageKey(isoDay(-100))).toBe('mid');
    expect(ageKey(isoDay(-200))).toBe('old');
  });

  test('expiryInfo', () => {
    expect(expiryInfo('')).toBeNull();
    expect(expiryInfo(isoDay(-2))).toEqual({ kind: 'bad', text: 'abgelaufen (2 T.)' });
    expect(expiryInfo(isoDay(0))).toEqual({ kind: 'bad', text: 'läuft heute ab' });
    expect(expiryInfo(isoDay(3))).toEqual({ kind: 'bad', text: 'noch 3 T.' });
    expect(expiryInfo(isoDay(10))).toEqual({ kind: 'warn', text: 'noch 10 T.' });
    expect(expiryInfo(isoDay(30))).toBeNull();
  });
});

describe('Movement log grouping (groupLog)', () => {
  const e = (over = {}) => ({
    id: Math.random().toString(36), scope: 'freezer', type: 'out', name: 'Linsen',
    qty: 1, ts: '2026-03-10T10:00:00.000Z', location: 'A', note: '', by: '', ...over
  });

  test('groups quantities for the same day, product and direction', () => {
    const r = groupLog([
      e({ qty: 1, ts: '2026-03-10T10:00:00.000Z', note: 'a', by: 'user-a' }),
      e({ qty: 2, ts: '2026-03-10T11:00:00.000Z', note: 'b', by: 'user-b' })
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      qty: 3,
      count: 2,
      note: 'a · b',
      by: 'user-a, user-b'
    });
    expect(r[0].ts).toBe('2026-03-10T11:00:00.000Z'); // Latest timestamp.
  });

  test('incoming and outgoing movements remain separate', () => {
    expect(groupLog([e({ type: 'in' }), e({ type: 'out' })])).toHaveLength(2);
  });

  test('different days, products and scopes remain separate', () => {
    expect(groupLog([e(), e({ ts: '2026-03-11T10:00:00.000Z' })])).toHaveLength(2);
    expect(groupLog([e(), e({ name: 'Gulasch' })])).toHaveLength(2);
    expect(groupLog([e(), e({ scope: 'stock' })])).toHaveLength(2);
  });

  test('adds counts from previously grouped entries', () => {
    const r = groupLog([e({ qty: 3, count: 3 }), e({ qty: 1 })]);
    expect(r[0]).toMatchObject({ qty: 4, count: 4 });
  });

  test('duplicate notes are not repeated', () => {
    const r = groupLog([e({ note: 'Größe S' }), e({ note: 'Größe S' })]);
    expect(r[0].note).toBe('Größe S');
  });

  test('sorts newest entries first', () => {
    const r = groupLog([
      e({ name: 'a', ts: '2026-03-01T10:00:00.000Z' }),
      e({ name: 'b', ts: '2026-03-09T10:00:00.000Z' })
    ]);
    expect(r.map(x => x.name)).toEqual(['b', 'a']);
  });

  test('does not mutate the input', () => {
    const input = [e({ qty: 1 }), e({ qty: 2 })];
    groupLog(input);
    expect(input.map(x => x.qty)).toEqual([1, 2]);
  });
});

describe('Ingredient parsing (parseIngredients)', () => {
  const stock = [
    { id: 's1', name: 'Basmatireis' },
    { id: 's2', name: 'Milch' }
  ];

  test('removes quantities and units', () => {
    const r = parseIngredients('200 g Linsen\n2 Zwiebeln\n1 EL Öl\n0,5 l Milch', []);
    expect(r.map(x => x.name)).toEqual(['Linsen', 'Zwiebeln', 'Öl', 'Milch']);
    expect(r.every(x => x.qty === 1 && x.stockId === '')).toBe(true);
  });

  test('handles bullet points, parentheses and comma-separated additions', () => {
    const r = parseIngredients('- Salz\n• ½ Bund Petersilie (frisch)\nEier, Größe M', []);
    expect(r.map(x => x.name)).toEqual(['Salz', 'Petersilie', 'Eier']);
  });

  test('matches ingredient names against inventory using partial matches', () => {
    const r = parseIngredients('250 g Reis\n1 l Milch\n3 Tomaten', stock);
    expect(r[0]).toEqual({ stockId: 's1', name: 'Basmatireis', qty: 1 });
    expect(r[1]).toEqual({ stockId: 's2', name: 'Milch', qty: 1 });
    expect(r[2]).toMatchObject({ stockId: '', name: 'Tomaten' });
  });

  test('ignores duplicates and empty lines', () => {
    const r = parseIngredients('Salz\n\nsalz\n  \n2 Salz', []);
    expect(r).toHaveLength(1);
  });

  test('preserves words that begin with a unit abbreviation', () => {
    const r = parseIngredients('Gurke\nLauch\nLinsen\nEssig', []);
    expect(r.map(x => x.name)).toEqual(['Gurke', 'Lauch', 'Linsen', 'Essig']);
  });

  test('handles empty input', () => {
    expect(parseIngredients('', [])).toEqual([]);
    expect(parseIngredients(null, [])).toEqual([]);
  });
});

describe('Ingredient normalization and matching', () => {
  test('cleanIngs removes empty entries and rounds quantities to at least one', () => {
    const r = cleanIngs([
      { stockId: '', name: '', qty: 3 },
      { stockId: '', name: 'Öl', qty: '0,4' },
      { stockId: 's1', name: 'Reis', qty: '2.6' }
    ]);
    expect(r).toEqual([
      { stockId: '', name: 'Öl', qty: 1 },
      { stockId: 's1', name: 'Reis', qty: 3 }
    ]);
  });

  test('resolveStock matches by ID or case-insensitive name', () => {
    const stock = [{ id: 's1', name: 'Reis' }];
    expect(resolveStock(stock, { stockId: 's1', name: 'egal' }).id).toBe('s1');
    expect(resolveStock(stock, { stockId: '', name: ' reis ' }).id).toBe('s1');
    expect(resolveStock(stock, { stockId: 'x', name: 'Nudeln' })).toBeUndefined();
  });
});