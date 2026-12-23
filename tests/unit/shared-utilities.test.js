import { describe, test, expect, vi } from 'vitest';
import { num } from '../../src/utils/numbers.js';
import { parsePrice, euro, fmtUnitPrice } from '../../src/utils/prices.js';
import { today, daysSince, daysUntil, fmtDate, fmtDateTime, addDays, localDay, dayLabel, shiftMonth, monthLabel, monthShort } from '../../src/utils/dates.js';
import { ageKey, expiryInfo } from '../../src/utils/expiry.js';
import { shopColor, shopKeys } from '../../src/utils/shops.js';
import { LOC_PANTRY, LOC_FRIDGE, MEAL_LOCATIONS } from '../../src/constants/locations.js';
import { STOCK_UNITS, CATALOG_UNITS } from '../../src/constants/units.js';
import { SHOPS, PURCHASE_SHOPS } from '../../src/constants/shops.js';
import { COOK_SLOTS, DEFAULT_PORTIONS } from '../../src/constants/mealPlanning.js';

const flat = value => value.replace(/\s/g, ' ');

function atFixedDate(callback) {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    callback();
  } finally {
    vi.useRealTimers();
  }
}

describe('Shared utility characterization (ARCH-02)', () => {
  test('preserves numeric coercion and nonnegative quantity behavior', () => {
    expect(num(' 1,25 ')).toBe(1.25);
    expect(num(null)).toBe(0);
    expect(num('1,2,3')).toBe(0);
    expect(num(-0.5)).toBe(0);
    expect(num(0)).toBe(0);
  });

  test('preserves signed price parsing and malformed input fallback', () => {
    expect(parsePrice('-1,25')).toBe(-1.25);
    expect(parsePrice(' 2,50 ')).toBe(2.5);
    expect(parsePrice('1,2,3')).toBe(0);
    expect(parsePrice(null)).toBe(0);
  });

  test('preserves German currency formatting and package size fallback', () => {
    expect(flat(euro(1234.5))).toBe('1.234,50 €');
    expect(flat(euro(-1.5))).toBe('-1,50 €');
    expect(flat(euro(undefined))).toBe('0,00 €');
    expect(flat(fmtUnitPrice(2, 0, 'g'))).toBe('2.000,00 € / kg');
    expect(flat(fmtUnitPrice(3, 2, 'Packung'))).toBe('1,50 € / Packung');
  });

  test('handles leap days, calendar boundaries and invalid date input', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(shiftMonth('2026-01', 12)).toBe('2027-01');
    expect(shiftMonth('2026-01', 0)).toBe('2026-01');
    expect(() => addDays('invalid', 1)).toThrow(RangeError);
    expect(() => localDay('invalid')).toThrow(RangeError);
  });

  test('uses the local calendar day instead of the UTC day', () => {
    const localLate = new Date(2026, 11, 10, 23, 59, 0);
    const localEarly = new Date(2026, 11, 10, 0, 1, 0);
    expect(localDay(localLate.toISOString())).toBe('2026-12-10');
    expect(localDay(localEarly.toISOString())).toBe('2026-12-10');
  });

  test('preserves exact expiry warning boundaries', () => atFixedDate(() => {
    const day = offset => addDays('2026-12-10', offset);
    expect(expiryInfo(day(-1))).toEqual({ kind: 'bad', text: 'abgelaufen (1 T.)' });
    expect(expiryInfo(day(0))).toEqual({ kind: 'bad', text: 'läuft heute ab' });
    expect(expiryInfo(day(3))).toEqual({ kind: 'bad', text: 'noch 3 T.' });
    expect(expiryInfo(day(4))).toEqual({ kind: 'warn', text: 'noch 4 T.' });
    expect(expiryInfo(day(14))).toEqual({ kind: 'warn', text: 'noch 14 T.' });
    expect(expiryInfo(day(15))).toBeNull();
    expect(expiryInfo('invalid')).toBeNull();
  }));

  test('preserves exact age classification boundaries', () => atFixedDate(() => {
    const day = offset => addDays('2026-12-10', offset);
    expect(ageKey(day(-90))).toBe('new');
    expect(ageKey(day(-91))).toBe('mid');
    expect(ageKey(day(-180))).toBe('mid');
    expect(ageKey(day(-181))).toBe('old');
    expect(ageKey('invalid')).toBe('new');
  }));
});


describe('Extracted module contracts', () => {
  test('date helpers retain their local-calendar and German formatting contracts', () => atFixedDate(() => {
    expect(today()).toBe('2026-12-10');
    expect(daysSince('2026-12-09')).toBe(1);
    expect(daysUntil('2026-12-14')).toBe(4);
    expect(fmtDate('')).toBe('');
    const date = new Date(2026, 11, 10, 0, 0, 0);
    expect(fmtDate('2026-12-10')).toBe(date.toLocaleDateString('de-DE'));
    expect(dayLabel('2026-12-10')).toBe('Do, ' + date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }));
    expect(monthLabel('2026-12')).toBe('Dezember 2026');
    expect(monthShort('2026-12')).toBe(date.toLocaleDateString('de-DE', { month: 'short' }));
    const timestamp = new Date(2026, 11, 10, 12, 34, 0);
    expect(fmtDateTime(timestamp.toISOString())).toBe(timestamp.toLocaleString('de-DE', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }));
  }));

  test('shop ordering preserves configured order and unknown-shop order', () => {
    const byShop = { UnknownB: 1, Aldi: 1, Lidl: 1, Rewe: 1, UnknownA: 1, Andere: 1 };
    expect(shopKeys(byShop)).toEqual(['Rewe', 'Lidl', 'Aldi', 'Andere', 'UnknownB', 'UnknownA']);
    expect(Object.keys(byShop)).toEqual(['UnknownB', 'Aldi', 'Lidl', 'Rewe', 'UnknownA', 'Andere']);
    expect(shopKeys({})).toEqual([]);
    expect(shopColor('Rewe')).toBe('var(--color-shop-rewe, #d32f2f)');
    expect(shopColor('Unknown')).toBe('var(--color-shop-other, #9e9e9e)');
    expect(shopColor('__proto__')).toBe('var(--color-shop-other, #9e9e9e)');
  });

  test('shared configuration preserves German labels and application defaults', () => {
    expect(LOC_PANTRY).toBe('Schrank 1');
    expect(LOC_FRIDGE).toBe('Kühlschrank');
    expect(MEAL_LOCATIONS).toEqual(['Großer Gefrierschrank', 'Kleiner Gefrierschrank']);
    expect(STOCK_UNITS).toEqual(['Packungen', 'Dosen', 'Gläser', 'Beutel', 'Stück', 'Kartons']);
    expect(CATALOG_UNITS).toEqual(['g', 'ml', 'Stk']);
    expect(SHOPS).toEqual(['Rewe', 'Kaufland', 'Lidl', 'Norma']);
    expect(PURCHASE_SHOPS).toEqual([...SHOPS, 'Aldi', 'Andere']);
    expect([COOK_SLOTS, DEFAULT_PORTIONS]).toEqual([2, 2]);
  });
});
