import { describe, expect, test } from 'vitest';
import { catalogCents, isNormalizedCatalogOfferMutation, normalizedOfferEdit, normalizedOfferObservation,
  normalizedOfferPurchaseDraft, normalizedOfferStockCommand, observeNormalizedOffer,
  projectNormalizedOffers } from '../../src/features/catalog/normalizedOffers.js';
import { lastPrice, offerStock, verdictFor } from '../../src/features/catalog/priceRules.js';
import { isExistingStockPayload } from '../../src/domain/normalizedExistingStock.js';

const id = 'product-00000000-0000-4000-8000-000000000001';
const locationId = 'loc-00000000-0000-4000-8000-000000000002';
const otherId = 'product-00000000-0000-4000-8000-000000000003';
const observationId = '00000000-0000-4000-8000-000000000004';
const location = { id: locationId, type: 'custom', customName: 'Cabinet', name: 'Cabinet' };
const product = { id, name: 'Rice', ean: '123', defaultLocationId: locationId, categoryId: null,
  packSize: 400, packUnit: 'g', stockUnit: 'bags', usage: 'ingredient' };
const prices = { usualCents: 500, targetCents: 300, observations: [] };
const observation = { id: observationId, date: '2026-03-16', shop: 'Fixture market', amountCents: 275, size: 400, unit: 'g' };
const form = { name: 'Brown rice', ean: '123', usualPrice: '5,10', targetPrice: '3.20',
  packSize: '400', unit: 'g', defaultLocationId: locationId };

describe('normalized catalog and offers', () => {
  test('keeps normalized wire records intact and saves money in cents from the exact observation', () => {
    const [row] = projectNormalizedOffers([product], new Map([[id, prices]]));
    const request = normalizedOfferEdit(observeNormalizedOffer(row), form, id, [location]);
    expect(request).toMatchObject({ id, expectedProduct: product, expectedOffer: prices,
      product: { ...product, name: 'Brown rice' }, offer: { usualCents: 510, targetCents: 320, observations: [] } });
    expect(isNormalizedCatalogOfferMutation(request)).toBe(true);
    expect(normalizedOfferEdit(null, { ...form, usualPrice: '2.001' }, id, [location])).toBeNull();
    expect(normalizedOfferEdit(null, { ...form, defaultLocationId: 'stale' }, id, [location])).toBeNull();
    expect(catalogCents('0.01')).toBe(1);
    expect(catalogCents('9.5')).toBe(950);
    expect(catalogCents('9e1')).toBeNull();
  });

  test('keeps incompatible historical observations but does not quote them as current package prices', () => {
    const old = { ...observation, id: '00000000-0000-4000-8000-000000000008', unit: 'ml', amountCents: 105 };
    const [row] = projectNormalizedOffers([product], new Map([[id, { ...prices, observations: [observation, old] }]]));
    expect(row.priceHistory).toHaveLength(2);
    expect(lastPrice(row, observation.shop)).toMatchObject({ id: observation.id, price: 2.75 });
    expect(row.bestPrice).toBe(2.75);
    const remove = normalizedOfferObservation(row, { removeId: observation.id });
    expect(remove.offer.observations).toEqual([old]);
    expect(remove.expectedOffer.observations).toHaveLength(2);
  });

  test('initializes a reference price from the first quote and keeps stock identity distinct from names', () => {
    const [row] = projectNormalizedOffers([product]);
    expect(normalizedOfferObservation(row, { id: observationId, shop: observation.shop, date: observation.date,
      draftPrice: '2,75' })).toMatchObject({ offer: { usualCents: 275, targetCents: 0, observations: [observation] } });
    expect(offerStock([{ name: 'Rice', productId: otherId, closed: 3, opened: 4 },
      { name: 'Renamed', productId: id, closed: 1, opened: 2 }], row)).toBe(3);
  });

  test('builds a checked stock placement or normalized review without spending from catalog stock', () => {
    const [row] = projectNormalizedOffers([product]);
    const data = { products: [product], locations: [location], stock: [] };
    const command = normalizedOfferStockCommand(data, row);
    expect(command.action).toBe('create_existing_normalized_stock');
    expect(isExistingStockPayload(command.payload)).toBe(true);
    expect(normalizedOfferStockCommand({ ...data, stock: [{ id: 'stock-one', locationId, productId: id }] }, row))
      .toEqual({ action: 'adjust_normalized_closed_stock', payload: { stockId: 'stock-one', delta: 1 } });
    expect(normalizedOfferStockCommand({ ...data, locations: [] }, row)).toBeNull();
    const draft = normalizedOfferPurchaseDraft(row, observation.shop, observation, () => observationId);
    expect(draft).toMatchObject({ expectedTotal: '2.75', lines: [{ amount: '2.75', destination: 'existing', productId: id,
      locationId, packageCount: '1', packSize: '400', packUnit: 'g' }] });
    expect(normalizedOfferPurchaseDraft(row, observation.shop, { ...observation, size: 399 })).toBeNull();
  });

  test('can give an old catalog-only master a stock unit without changing its identity', () => {
    const [row] = projectNormalizedOffers([{ ...product, stockUnit: null }]);
    expect(normalizedOfferEdit(observeNormalizedOffer(row), form, id, [location]).product)
      .toMatchObject({ id, stockUnit: 'packages', usage: 'ingredient', ean: product.ean });
  });
});

test('confirmed comparable purchases supply a reference but never invent a usual or target price', () => {
  const unknown = { key: 'paid-1', productId: id, date: '2026-03-16', retailer: { label: 'Fixture market' },
    source: 'purchase', kind: 'unknown', amountCents: 299, packSize: 400, packUnit: 'g', packageCount: 2 };
  const [row, unpriced] = projectNormalizedOffers([product, { ...product, id: otherId }], new Map(), [unknown]);
  expect(row).toMatchObject({ hasReferencePrice: true, usualPrice: null, targetPrice: null, bestPrice: 1.495,
    lastPaid: unknown, offerSnapshot: null, priceHistory: [] });
  expect(unpriced.hasReferencePrice).toBe(false);
  expect(verdictFor(row, 1.495, 400)).toBeNull();
  expect(normalizedOfferObservation(row, { id: observationId, shop: observation.shop, date: observation.date,
    draftPrice: '2,75' })).toBeNull();
  const edit = normalizedOfferEdit(observeNormalizedOffer(row), { ...form, targetPrice: '' }, id, [location]);
  expect(edit.offer).toEqual({ usualCents: 510, targetCents: 0, observations: [] });
  const last = lastPrice(row, 'Fixture market');
  expect(last).toMatchObject({ source: 'purchase', price: 1.495, amountCents: 299, packageCount: 2 });
  expect(normalizedOfferPurchaseDraft(row, 'Fixture market', last, () => observationId)).toMatchObject({
    expectedTotal: '2.99', lines: [{ amount: '2.99', packageCount: '2' }]
  });
});

test('rejects zero or incompatible references, keeps explicit manual prices and exact deletable history', () => {
  const paid = { key: 'paid-2', productId: id, date: '2026-03-17', retailer: { label: 'Fixture market' },
    source: 'purchase', kind: 'regular', amountCents: 200, packSize: 400, packUnit: 'g', packageCount: 1 };
  const [zero] = projectNormalizedOffers([product], new Map(), [{ ...paid, amountCents: 0 }, { ...paid, packUnit: 'ml' }]);
  expect(zero.hasReferencePrice).toBe(false);
  const [targetOnly] = projectNormalizedOffers([product], new Map([[id, {usualCents:0,targetCents:100,observations:[]}]]), []);
  expect(targetOnly.hasReferencePrice).toBe(false);
  const [regular] = projectNormalizedOffers([product], new Map(), [paid]);
  expect(regular.usualPrice).toBe(2);
  expect(regular.targetPrice).toBeNull();
  const offer = {...prices, observations: [observation]};
  const [manual] = projectNormalizedOffers([product], new Map([[id, offer]]), [paid]);
  expect(manual).toMatchObject({ usualPrice: 5, targetPrice: 3, bestPrice: 2, offerSnapshot: offer });
  expect(normalizedOfferObservation(manual, { removeId: observation.id }).offer.observations).toEqual([]);
});
