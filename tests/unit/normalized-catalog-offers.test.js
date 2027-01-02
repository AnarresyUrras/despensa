import { describe, expect, test } from 'vitest';
import { catalogCents, inspectCatalogPackageCorrection, isNormalizedCatalogOfferMutation, normalizedOfferEdit, normalizedOfferObservation,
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

test('confirmed compatible purchases initialize an estimated usual but never invent a target price', () => {
  const unknown = { key: 'paid-1', productId: id, date: '2026-03-16', retailer: { label: 'Fixture market' },
    source: 'purchase', kind: 'unknown', amountCents: 299, packSize: 400, packUnit: 'g', packageCount: 2 };
  const [row, unpriced] = projectNormalizedOffers([product, { ...product, id: otherId }], new Map(), [unknown]);
  expect(row).toMatchObject({ hasReferencePrice: true, usualPrice: 1.5, usualEstimated: true, targetPrice: null, bestPrice: 1.495,
    lastPaid: unknown, offerSnapshot: null, priceHistory: [] });
  expect(unpriced.hasReferencePrice).toBe(false);
  expect(verdictFor(row, 1.5, 400)).toMatchObject({kind:'bad'});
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

test('keeps incompatible paid history visible without comparing it, preserves explicit manual prices and exact deletable history', () => {
  const paid = { key: 'paid-2', productId: id, date: '2026-03-17', retailer: { label: 'Fixture market' },
    source: 'purchase', kind: 'regular', amountCents: 200, packSize: 400, packUnit: 'g', packageCount: 1 };
  const [zero] = projectNormalizedOffers([product], new Map(), [{ ...paid, amountCents: 0 }]);
  expect(zero.hasReferencePrice).toBe(false);
  const incompatible = { ...paid, packUnit: 'ml' };
  const [historical] = projectNormalizedOffers([product], new Map(), [incompatible]);
  expect(historical).toMatchObject({ hasReferencePrice: true, lastPaid: incompatible, lastPaidComparable: false,
    usualPrice: null, targetPrice: null, bestPrice: null, comparisonHistory: [], offerSnapshot: null });
  expect(lastPrice(historical, incompatible.retailer.label)).toBeUndefined();
  expect(verdictFor(historical, 2, 400)).toBeNull();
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

test('edits existing package metadata with no manual price and no target, without creating an offer', () => {
  const [row] = projectNormalizedOffers([product]);
  const draft = { ...form, usualPrice: '', targetPrice: '', packSize: '500' };
  const request = normalizedOfferEdit(observeNormalizedOffer(row), draft, id, [location]);
  expect(request).toMatchObject({ expectedProduct: product, expectedOffer: null,
    product: { ...product, name: 'Brown rice', packSize: 500 }, offer: null });
  expect(isNormalizedCatalogOfferMutation(request)).toBe(true);
  expect(normalizedOfferEdit(null, draft, id, [location])).toBeNull();
  expect(normalizedOfferEdit(observeNormalizedOffer(row), { ...draft, targetPrice: '1' }, id, [location])).toBeNull();
  expect(normalizedOfferEdit(observeNormalizedOffer(row), { ...draft, usualPrice: '0' }, id, [location])).toBeNull();
  expect(isNormalizedCatalogOfferMutation({ ...request, expectedOffer: prices })).toBe(false);
});


test('requires a current stock correction snapshot and preserves compatible measured rest quantities', () => {
  const [row] = projectNormalizedOffers([product]);
  const observed = observeNormalizedOffer(row);
  const draft = { ...form, usualPrice: '', targetPrice: '', packSize: '500' };
  const stockA = { id: 'stock-a', productId: id, closed: 3, opened: 1, openedRemaining: 300, remainingEstimated: true };
  const stockB = { id: 'stock-b', productId: id, closed: 1, opened: 0, openedRemaining: null };
  const data = { stock: [stockB, { ...stockB, productId: otherId }, stockA] };
  const request = normalizedOfferEdit(observed, draft, id, [location]);
  const correction = inspectCatalogPackageCorrection(data, request);
  expect(correction).toEqual({ expectedStocks: [stockA, stockB] });
  expect(correction.expectedStocks[0]).not.toBe(stockA);
  expect(isNormalizedCatalogOfferMutation({ ...request, ...correction })).toBe(true);
  expect(isNormalizedCatalogOfferMutation({ ...request, expectedStocks: [stockA, stockA] })).toBe(false);
  expect(isNormalizedCatalogOfferMutation({ ...request, expectedStocks: [{ ...stockA, productId: otherId }] })).toBe(false);
  expect(inspectCatalogPackageCorrection(data, normalizedOfferEdit(observed, { ...draft, packSize: '300' }, id, [location])))
    .toMatchObject({ expectedStocks: [stockA, stockB] });
  for (const change of [{ packSize: '299' }, { unit: 'ml' }, { packSize: '' }]) {
    expect(inspectCatalogPackageCorrection(data, normalizedOfferEdit(observed, { ...draft, ...change }, id, [location])))
      .toEqual({ error: 'catalog.validation.packageRemainder' });
  }
  expect(inspectCatalogPackageCorrection(data, normalizedOfferEdit(observed, { ...draft, packSize: String(Number.MAX_SAFE_INTEGER) }, id, [location])))
    .toEqual({ error: 'catalog.validation.packageCapacity' });
  expect(inspectCatalogPackageCorrection(data, normalizedOfferEdit(observed, { ...draft, packSize: '400' }, id, [location]))).toBeNull();
  expect(inspectCatalogPackageCorrection({ stock: [] }, request)).toEqual({ expectedStocks: [] });
  const closedOnly = { stock: [stockB] };
  expect(inspectCatalogPackageCorrection(closedOnly, normalizedOfferEdit(observed, { ...draft, unit: 'ml' }, id, [location])))
    .toEqual({ expectedStocks: [stockB] });
});


test('current volume is not inferred for a historical pieces-only purchase after a correction', () => {
  const bottle = { ...product, packSize: 500, packUnit: 'ml' };
  const paid = { key: 'paid-pieces', productId: id, date: '2026-03-16', retailer: { label: 'Fixture market' },
    source: 'purchase', kind: 'unknown', amountCents: 396, packSize: 1, packUnit: 'pieces', packageCount: 4 };
  const [corrected] = projectNormalizedOffers([bottle], new Map(), [paid]);
  expect(corrected).toMatchObject({ hasReferencePrice: true, lastPaid: paid, lastPaidComparable: false,
    usualPrice: null, bestPrice: null, targetPrice: null, comparisonHistory: [] });
  expect(lastPrice(corrected, 'Fixture market')).toBeUndefined();
  expect(normalizedOfferPurchaseDraft(corrected, 'Fixture market', { ...paid, unit: 'pieces', size: 1 })).toBeNull();
  const measured = { ...paid, date: '2026-03-17', packSize: 500, packUnit: 'ml', kind: 'regular' };
  const [withVolume] = projectNormalizedOffers([bottle], new Map(), [measured, paid]);
  expect(withVolume).toMatchObject({ hasReferencePrice: true, lastPaid: measured, lastPaidComparable: true,
    usualPrice: 0.99, usualEstimated: true, bestPrice: 0.99 });
  expect(withVolume.comparisonHistory).toHaveLength(1);
});

test('uses the earliest eligible paid price until a regular purchase is confirmed; excludes promotions and ambiguous coupons', () => {
  const unknown = { key: 'first', productId: id, date: '2026-03-16', retailer: {label:'Fixture market'},
    source:'purchase', kind:'unknown', amountCents:396, packSize:400, packUnit:'g', packageCount:4 };
  const later = {...unknown,key:'later',date:'2026-03-17',amountCents:800};
  const promotion = {...unknown,key:'promo',date:'2026-03-15',kind:'promotion',amountCents:100};
  const coupon = {...unknown,key:'coupon',date:'2026-03-14',unallocatedCoupon:true};
  const project = (history, pricing=new Map()) => projectNormalizedOffers([product],pricing,history)[0];
  expect(project([later,unknown,promotion,coupon])).toMatchObject({usualPrice:.99,usualEstimated:true,offerSnapshot:null});
  expect(project([promotion,coupon]).usualPrice).toBeNull();
  expect(project([{...later,kind:'regular'},unknown]).usualPrice).toBe(2);
  expect(project([later]).usualPrice).toBe(2);
  expect(project([unknown],new Map([[id,prices]])).usualPrice).toBe(prices.usualCents/100);
});

test('saves and clears an explicit usual retailer without touching history or target', () => {
  const offer = { ...prices, observations: [observation] };
  const [row] = projectNormalizedOffers([product], new Map([[id, offer]]), []);
  const request = normalizedOfferEdit(observeNormalizedOffer(row), { ...form, usualRetailer: 'Lidl' }, id, [location]);
  expect(request.offer).toEqual({ ...offer, usualCents: 510, targetCents: 320, usualRetailer: 'Lidl' });
  expect(isNormalizedCatalogOfferMutation(request)).toBe(true);
  const [updated] = projectNormalizedOffers([product], new Map([[id, request.offer]]), []);
  expect(updated.usualRetailer).toBe('Lidl');
  expect(normalizedOfferObservation(updated, { removeId: observation.id }).offer.usualRetailer).toBe('Lidl');
  const cleared = normalizedOfferEdit(observeNormalizedOffer(updated), { ...form, usualRetailer: '' }, id, [location]);
  expect(cleared.offer.usualRetailer).toBeNull();
  expect(cleared.offer.observations).toEqual([observation]);
  expect(projectNormalizedOffers([product], new Map([[id, cleared.offer]]), [])[0].usualRetailer).toBeNull();
  expect(normalizedOfferEdit(observeNormalizedOffer(updated), { ...form, usualRetailer: 'Unknown market' }, id, [location])).toBeNull();
  expect(normalizedOfferEdit(observeNormalizedOffer(updated), { ...form, usualRetailer: 'Fixture market' }, id, [location], [{ name: 'Fixture market' }]).offer.usualRetailer).toBe('Fixture market');
  expect(normalizedOfferEdit(observeNormalizedOffer(row), { ...form, usualRetailer: 'Andere' }, id, [location])).toBeNull();
  expect(isNormalizedCatalogOfferMutation({ ...request, offer: { ...request.offer, usualRetailer: 17 } })).toBe(false);
  const [untracked] = projectNormalizedOffers([product]);
  expect(normalizedOfferEdit(observeNormalizedOffer(untracked), { ...form, usualPrice: '', targetPrice: '', usualRetailer: 'Lidl' }, id, [location])).toBeNull();
});

test('estimated usual retailer is only the actual single known source, not last paid or a mixed average', () => {
  const known = { key: 'first', productId: id, date: '2026-03-16', retailer: { id: 'lidl', label: 'Lidl' },
    source: 'purchase', kind: 'unknown', amountCents: 396, packSize: 400, packUnit: 'g', packageCount: 4 };
  const later = { ...known, key: 'later', date: '2026-03-17', retailer: { id: 'rewe', label: 'Rewe' } };
  const project = (history, pricing=new Map()) => projectNormalizedOffers([product], pricing, history)[0];
  expect(project([later, known])).toMatchObject({ usualPrice: .99, usualEstimated: true, usualRetailer: 'Lidl' });
  expect(project([{ ...known, kind: 'regular' }, { ...later, kind: 'regular' }]).usualRetailer).toBeNull();
  expect(project([{ ...known, retailer: {id: null, label: ''} }]).usualRetailer).toBeNull();
  expect(project([known], new Map([[id, prices]])).usualRetailer).toBeNull();
  expect(project([known], new Map([[id, {...prices, usualRetailer: 'Rewe'}]])).usualRetailer).toBe('Rewe');
  const estimated = project([known]);
  expect(normalizedOfferEdit(observeNormalizedOffer(estimated), form, id, [location]).offer.usualRetailer).toBeUndefined();
});

test('average grams per item can save and clear without inventing a usual price', () => {
  const [untracked] = projectNormalizedOffers([product], new Map(), []);
  const draft = {...form,usualPrice:'',targetPrice:'',averageItemGrams:'100,5'};
  const request = normalizedOfferEdit(observeNormalizedOffer(untracked),draft,id,[location]);
  expect(request).toMatchObject({product:{...product,name:draft.name,averageItemGrams:100.5},offer:null});
  expect(isNormalizedCatalogOfferMutation(request)).toBe(true);
  for(const averageItemGrams of ['0','-1','1e2','100g','Infinity','9007199254740992']){
    expect(normalizedOfferEdit(observeNormalizedOffer(untracked),{...draft,averageItemGrams},id,[location])).toBeNull();
  }
  expect(isNormalizedCatalogOfferMutation({...request,product:{...request.product,averageItemGrams:'100'}})).toBe(false);
  const [saved] = projectNormalizedOffers([request.product],new Map(),[]);
  expect(normalizedOfferEdit(observeNormalizedOffer(saved),{...draft,averageItemGrams:''},id,[location]).product.averageItemGrams).toBeNull();
  const oldDraft={...draft}; delete oldDraft.averageItemGrams;
  expect(normalizedOfferEdit(observeNormalizedOffer(saved),oldDraft,id,[location]).product.averageItemGrams).toBe(100.5);
});

test('clearing average grams leaves existing manual usual, target, supermarket and observations unchanged',()=>{
  const existing={...product,averageItemGrams:90};
  const offer={...prices,usualRetailer:'Rewe',observations:[observation]};
  const [row]=projectNormalizedOffers([existing],new Map([[id,offer]]),[]);
  const request=normalizedOfferEdit(observeNormalizedOffer(row),{
    name:existing.name,packSize:String(existing.packSize),unit:'g',defaultLocationId:locationId,
    usualPrice:'5.00',usualRetailer:'Rewe',targetPrice:'3.00',averageItemGrams:''
  },id,[location]);
  expect(request).toEqual({id,expectedProduct:existing,expectedOffer:offer,
    product:{...existing,averageItemGrams:null},offer});
});
