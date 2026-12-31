import { describe, expect, test } from 'vitest';
import { productPriceTimeline, comparablePriceTrends, priceTimelineWindow } from '../../src/domain/productPriceTimeline.js';

const products = [{ id: 'rice' }, { id: 'milk' }, { id: 'eggs' }];
const retailers = [{ id: 'rewe', name: 'REWE', aliases: ['Rewe Markt'] }, { id: 'lidl', name: 'Lidl', aliases: [] }];
const line = (extra = {}) => ({ id: 'line', productId: 'rice', packSize: 500, packageCount: 2, packUnit: 'g', amountCents: 320, onOffer: false, ...extra });
const receipt = (id, date, lines, extra = {}) => ({ id, date, currency: 'EUR', retailerId: 'rewe', store: 'REWE',
  totalCents: lines.reduce((sum, row) => sum + row.amountCents, 0), couponCents: 0, lines, ...extra });
const today = '2026-03-31';
const fixture = (purchases = [], pricing = new Map(), voided = new Set()) =>
  productPriceTimeline({ data: { storageVersion: 2, products, retailers, purchases }, pricing, voided, today });

describe('confirmed product price timeline', () => {
  test('derives net paid and manually observed prices independently, with pack quantities and provenance', () => {
    const purchase = receipt('shop', today, [line(), line({ id: 'deposit', productId: null, amountCents: 25 })], { couponCents: 50, totalCents: 295 });
    const data = fixture([purchase, purchase], new Map([['rice', { observations: [{ id: 'manual', date: today, shop: 'Rewe Markt', size: 400, unit: 'g', amountCents: 100 }] }]]));
    expect(data).toHaveLength(2);
    expect(data.find(row => row.source === 'purchase')).toMatchObject({ amountCents: 320, comparableQuantity: 1, unitCents: 320,
      retailer: { id: 'rewe' }, kind: 'regular', unit: 'kg', packageCount: 2, unallocatedCoupon:true });
    expect(data.find(row => row.source === 'catalog')).toMatchObject({ amountCents: 100, unitCents: 250,
      retailer: { id: 'rewe' }, kind: 'observed' });
  });

  test('excluded voids, unconfirmed inputs, unknown units, future dates, totals that cannot reconcile and deleted products', () => {
    const purchases = [
      receipt('voided', today, [line()]), receipt('future', '2026-04-01', [line()]),
      receipt('badunit', today, [line({ packUnit: 'bag' })]), receipt('missing', today, [line({ packSize: null })]),
      receipt('unknown', today, [line({ productId: 'not-present' })]), receipt('duplicate', today, [line(), line()]),
      receipt('unreconciled', today, [line()], { totalCents: 1 }), receipt('invaliddate', '2026-02-31', [line()])
    ];
    expect(fixture(purchases, new Map(), new Set(['voided']))).toEqual([]);
    expect(fixture(purchases, new Map(), null)).toBeNull();
    expect(productPriceTimeline({ data: { storageVersion: 1 }, pricing: new Map(), voided: new Set(), today })).toBeNull();
    expect(fixture([], null)).toBeNull();
  });

  test('normalizes volume and piece prices without conflating sizes, keeps discount and unknown status apart', () => {
    const actual = fixture([receipt('shop', today, [
      line({ id: 'milk', productId: 'milk', amountCents: 300, packSize: 750, packUnit: 'ml', onOffer: true }),
      line({ id: 'eggs', productId: 'eggs', amountCents: 450, packSize: 6, packUnit: 'pieces', onOffer: null })
    ])]);
    expect(actual.find(row => row.productId === 'milk')).toMatchObject({ kind: 'promotion', unit: 'l', unitCents: 200 });
    expect(actual.find(row => row.productId === 'eggs')).toMatchObject({ kind: 'unknown', unit: 'piece', unitCents: 37.5 });
    expect(comparablePriceTrends(actual, today, 30).comparable).toEqual([]);
  });

  test('ranks changes from equal adjacent periods using only same regular retailer/unit and quantity-weighted prices', () => {
    const observations = fixture([
      receipt('a', '2026-02-15', [line({ amountCents: 100, packageCount: 1 })]),
      receipt('b', '2026-02-20', [line({ amountCents: 600, packSize: 1000, packageCount: 2 })]),
      receipt('c', '2026-03-10', [line({ amountCents: 420 })]),
      receipt('d', '2026-03-11', [line({ amountCents: 1, onOffer: true })]),
      receipt('e', '2026-03-12', [line({ amountCents: 1, onOffer: null })]),
      receipt('f', '2026-03-10', [line({ amountCents: 1, packUnit: 'ml' })]),
      receipt('g', '2026-03-10', [line({ amountCents: 1 })], { retailerId: 'lidl' }),
      receipt('h', '2026-01-30', [line({ amountCents: 10000 })])
    ]);
    const result = comparablePriceTrends(observations, today, 30);
    expect(result.baselineEnd).toBe('2026-03-01');
    expect(result.comparable).toHaveLength(1);
    expect(result.candidates).toBe(3);
    const [row] = result.comparable;
    expect(row).toMatchObject({ productId: 'rice', unit: 'kg', beforeCents: 280, afterCents: 420, change: 50 });
    expect(row.periods.map(p => p.count)).toEqual([2, 1]);
    expect(priceTimelineWindow(observations, today, 30)).toHaveLength(5);
  });
});

test('invoice deposit returns and bonus tender never distort confirmed product price history',()=>{
  const r=receipt('invoice',today,[line({amountCents:400,packSize:500,packageCount:1}),line({id:'refund',productId:null,amountCents:-50,invoiceAdjustment:'deposit-return'})],{invoice:{source:'rewe-delivery',bonusCents:100,cardCents:250}});
  expect(fixture([r])).toEqual([expect.objectContaining({productId:'rice',amountCents:400,unitCents:800})]);
  expect(fixture([{...r,invoice:undefined}])).toEqual([]);
});
