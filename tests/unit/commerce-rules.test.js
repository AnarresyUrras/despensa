import { describe, expect, test, vi } from 'vitest';

import {
  verdictFor,
  lastPrice,
  shopsOf,
  offerStock,
  recordPrice,
  removePrice
} from '../../src/features/catalog/priceRules.js';

import {
  purchasePackPrice,
  applyLocalPurchase
} from '../../src/features/spending/purchaseRules.js';

import {
  selectMonthPurchases,
  summarizeSpending
} from '../../src/features/spending/spendingSelectors.js';

const product = (over = {}) => ({
  id: 'fictional-product',
  name: 'Rice',
  packSize: 500,
  usualPrice: 4,
  targetPrice: 3,
  bestPrice: 3,
  defaultLocation: 'Schrank 1',
  ean: 'fictional-barcode',
  priceHistory: [],
  ...over
});

describe('ARCH-07: Catalog pricing rules', () => {
  test('compares prices using equivalent pack sizes and existing thresholds', () => {
    const p = product();

    expect(verdictFor(p, 6, 1000).kind).toBe('good');
    expect(verdictFor(p, 3.68, 500).kind).toBe('mid');
    expect(verdictFor(p, 3.9, 500).kind).toBe('mid');
    expect(verdictFor(p, 4, 500).kind).toBe('bad');

    expect(verdictFor(p, 8, 1000).kind).toBe('bad');
    expect(verdictFor(p, 3).kind).toBe('good');
  });

  test('retrieves the last shop observation without modifying history', () => {
    const p = product({
      priceHistory: [
        { shop: 'Rewe', price: 4 },
        { shop: 'Other shop', price: 3 },
        { shop: 'rewe', price: 2 }
      ]
    });

    const before = structuredClone(p);

    expect(lastPrice(p, 'REWE').price).toBe(2);
    expect(lastPrice(p, 'Unknown')).toBeUndefined();

    expect(shopsOf(p)).toEqual([
      'Rewe', 'Kaufland', 'Lidl', 'Norma', 'Other shop'
    ]);

    expect(p).toEqual(before);
  });

  test('aggregates matching stock across locations', () => {
    const stock = [
      { name: 'Rice', closed: 3, opened: 1, location: 'A' },
      { name: 'Rice', closed: 2, opened: 0, location: 'B' },
      { name: 'Pasta', closed: 10, opened: 1, location: 'A' },
      { name: 'rice', closed: 10, opened: 1, location: 'C' }
    ];

    expect(offerStock(stock, product())).toBe(6);
    expect(offerStock(stock, product({ name: 'Missing' }))).toBe(0);
  });

  test('retains the last 150 observations and updates the best price', () => {
    const p = product({
      priceHistory: Array.from(
        { length: 150 },
        (_, index) => ({
          date: '2026-01-01',
          price: 4,
          shop: 'Rewe',
          index
        })
      )
    });

    const d = { catalog: [p] };

    recordPrice(d, p, 'Lidl', 2.49);

    expect(p.priceHistory).toHaveLength(150);
    expect(p.priceHistory[0].index).toBe(1);

    expect(p.priceHistory.at(-1)).toMatchObject({
      price: 2.49,
      size: 500,
      shop: 'Lidl'
    });

    expect(p.bestPrice).toBe(2.49);

    recordPrice(d, p, 'Rewe', 3.5);

    expect(p.bestPrice).toBe(2.49);
  });

  test('deletes only the first matching price observation', () => {
    const observation = {
      date: '2026-01-01',
      shop: 'Rewe',
      price: 3
    };

    const p = product({
      priceHistory: [
        { ...observation, size: 500 },
        { ...observation, size: 1000 },
        { ...observation, shop: 'Lidl' }
      ]
    });

    removePrice({ catalog: [p] }, p, observation);

    expect(p.priceHistory).toEqual([
      { ...observation, size: 1000 },
      { ...observation, shop: 'Lidl' }
    ]);

    expect(p.bestPrice).toBe(3);
  });
});

describe('ARCH-07: Purchase and spending rules', () => {
  test('converts an observed price to the catalog pack size', () => {
    const p = product();

    expect(purchasePackPrice(p, {
      size: 1000, price: 6
    })).toBe(3);

    expect(purchasePackPrice(p, {
      price: 2.5
    })).toBe(2.5);
  });

  test('registers a local purchase and increments only the matching location', () => {
    const p = product();

    const existing = {
      id: 'stock-1',
      name: 'Rice',
      location: 'Schrank 1',
      closed: 2,
      opened: 1
    };

    const other = {
      id: 'stock-2',
      name: 'Rice',
      location: 'Other',
      closed: 8,
      opened: 0
    };

    const d = {
      purchases: [],
      stock: [existing, other]
    };

    const logMove = vi.fn();

    applyLocalPurchase(d, p, 'Rewe', 3, 2.5, logMove);

    expect(d.purchases).toHaveLength(1);

    expect(d.purchases[0]).toMatchObject({
      productId: p.id,
      shop: 'Rewe',
      qty: 3,
      price: 2.5,
      usual: 4,
      saving: 4.5
    });

    expect(existing.closed).toBe(5);
    expect(existing.opened).toBe(1);
    expect(other.closed).toBe(8);
    expect(d.stock).toHaveLength(2);

    expect(logMove).toHaveBeenCalledTimes(1);

    expect(logMove).toHaveBeenCalledWith(
      d, existing, 'in', 3, 'Eingekauft bei Rewe', 'stock'
    );
  });

  test('creates stock for a new purchase and never records negative savings', () => {
    const p = product();
    const d = { purchases: [], stock: [] };

    const logMove = vi.fn();

    applyLocalPurchase(d, p, 'Lidl', 2, 5, logMove);

    expect(d.purchases[0].saving).toBe(0);

    expect(d.stock).toHaveLength(1);

    expect(d.stock[0]).toMatchObject({
      name: p.name,
      location: p.defaultLocation,
      ean: p.ean,
      closed: 2,
      opened: 0
    });

    expect(logMove).toHaveBeenCalledTimes(1);
  });

  test('calculates monthly totals and six-month history across a year boundary', () => {
    const purchases = [
      { date: '2027-01-02', shop: 'Rewe', price: 3, qty: 2, saving: 1 },
      { date: '2027-01-10', shop: 'Lidl', price: 4, qty: 3, saving: 2 },
      { date: '2026-12-20', shop: 'Rewe', price: 5, qty: 1 },
      { date: '2026-07-01', shop: 'Norma', price: 99, qty: 1 }
    ];

    const before = structuredClone(purchases);

    const month = selectMonthPurchases(purchases, '2027-01');

    expect(month.map(x => x.date)).toEqual([
      '2027-01-10',
      '2027-01-02'
    ]);

    const summary = summarizeSpending(
      month, purchases, '2027-01'
    );

    expect(summary.spendTotal).toBe(18);
    expect(summary.saveTotal).toBe(3);

    expect(summary.spendByShop).toEqual([
      ['Lidl', 12],
      ['Rewe', 6]
    ]);

    expect(summary.last6.map(x => x.ym)).toEqual([
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01'
    ]);

    expect(summary.last6.map(x => x.total)).toEqual([
      0, 0, 0, 0, 5, 18
    ]);

    expect(summary.maxMonth).toBe(18);
    expect(summary.legendShops).toEqual(['Rewe', 'Lidl']);
    expect(purchases).toEqual(before);
  });

  test('returns an empty spending summary with a nonzero chart scale', () => {
    const summary = summarizeSpending([], [], '2027-01');

    expect(summary.spendTotal).toBe(0);
    expect(summary.saveTotal).toBe(0);
    expect(summary.spendByShop).toEqual([]);
    expect(summary.legendShops).toEqual([]);
    expect(summary.maxMonth).toBe(1);
    expect(summary.last6.map(x => x.total)).toEqual([
      0, 0, 0, 0, 0, 0
    ]);
  });
});
