import { describe, expect, test } from 'vitest';
import { planPurchase, resolvePurchaseLocation, suggestPurchaseShoppingMatches } from '../../src/domain/purchasePlanning.js';

const product = (fields = {}) => ({
  id: 'product-rice', name: 'Fictional rice', ean: '1234567890123',
  categoryId: 'cat-food', defaultLocationId: null,
  packSize: 500, packUnit: 'g', stockUnit: 'packages', ...fields
});
const location = id => ({ id });
const stock = (fields = {}) => ({
  id: 'stock-rice', productId: 'product-rice', locationId: 'loc-a',
  closed: 3, opened: 1, expiry: null, ...fields
});
const need = (fields = {}) => ({
  id: 'need-rice', kind: 'manual', productId: 'product-rice',
  amount: { basis: 'physical', quantity: 2, unit: 'kg' }, ...fields
});
const snapshot = (fields = {}) => ({
  products: [product()], locations: [location('loc-a'), location('loc-b')],
  categories: [{ id: 'cat-food', defaultLocationId: 'loc-a' }],
  stock: [stock()], shopping: [need()], ...fields
});
const line = (fields = {}) => ({
  id: 'line-1', productId: 'product-rice', shoppingItemIds: ['need-rice'],
  amount: { basis: 'stock', quantity: 2, unit: 'packages' }, ...fields
});
const request = (fields = {}) => ({
  operationId: 'op-1', source: 'manual', acquiredAt: '2026-12-17T10:00:00Z',
  lines: [line()], ...fields
});
const receipt = { fingerprint: 'receipt-1', totalCents: 899, currency: 'EUR', retailer: 'Fictional shop' };

describe('BUG-143 purchase destination resolution', () => {
  test('explicit selection overrides a product default which overrides a category default', () => {
    const data = snapshot();
    const item = product({ defaultLocationId: 'loc-b' });
    expect(resolvePurchaseLocation(data, item, 'loc-a')).toEqual({ locationId: 'loc-a', source: 'explicit' });
    expect(resolvePurchaseLocation(data, item)).toEqual({ locationId: 'loc-b', source: 'product' });
    expect(resolvePurchaseLocation(data, product())).toEqual({ locationId: 'loc-a', source: 'category' });
  });

  test('suggests a unique existing placement without persisting an override', () => {
    const item = product({ categoryId: null });
    const data = snapshot({ products: [item] });
    expect(resolvePurchaseLocation(data, item)).toEqual({ locationId: 'loc-a', source: 'stock' });
    expect(item.defaultLocationId).toBeNull();
    expect(resolvePurchaseLocation({ ...data, stock: [stock(), stock({ id: 's2', locationId: 'loc-b' })] }, item))
      .toEqual({ reason: 'location-required' });
    expect(resolvePurchaseLocation({ ...data, stock: [] }, item)).toEqual({ reason: 'location-required' });
  });

  test('does not silently fall back from an invalid explicit or saved default', () => {
    expect(resolvePurchaseLocation(snapshot(), product(), 'missing')).toEqual({ reason: 'unknown-location' });
    expect(resolvePurchaseLocation(snapshot(), product({ defaultLocationId: 'missing' }))).toEqual({ reason: 'unknown-location' });
  });
});

describe('BUG-143 common purchase plan', () => {
  test('two 500 g packs fulfill only one kg of a two kg requirement, preserving open stock', () => {
    const data = snapshot();
    const input = request();
    const before = structuredClone([data, input]);
    const plan = planPurchase(data, input);
    expect(plan.status).toBe('ready');
    expect(plan.stockCredits).toEqual([expect.objectContaining({
      stockId: 'stock-rice', productId: 'product-rice', locationId: 'loc-a',
      addedClosed: 2, expectedClosed: 3, expectedOpened: 1
    })]);
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 1 }]);
    expect(plan.purchases).toEqual([expect.objectContaining({
      lineId: 'line-1', packageCount: 2, packSize: 500, packUnit: 'g',
      paidCents: null, source: 'manual',
      fulfilledShopping: [{ id: 'need-rice', quantity: 1, basis: 'physical', unit: 'kg' }]
    })]);
    expect(plan.expenses).toEqual([]);
    expect([data, input]).toEqual(before);
    expect(planPurchase(data, input)).toEqual(plan);
  });

  test('fully covered item is removed, excess acquired stock is retained', () => {
    const plan = planPurchase(snapshot(), request({ lines: [line({
      amount: { basis: 'stock', quantity: 5, unit: 'packages' }
    })] }));
    expect(plan.stockCredits[0].addedClosed).toBe(5);
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 0 }]);
  });

  test('never allocates the same quantity to two manual requirements', () => {
    const data = snapshot({ shopping: [need(), need({ id: 'need-2', amount: { basis: 'physical', quantity: 500, unit: 'g' } })] });
    const plan = planPurchase(data, request({ lines: [line({ shoppingItemIds: ['need-rice', 'need-2'] })] }));
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 1 }]);
    expect(plan.stockCredits[0].addedClosed).toBe(2);
  });

  test('does not subtract purchase fulfillment from derived needs; recomputation uses committed stock', () => {
    const data = snapshot({ shopping: [need({ kind: 'derived' })] });
    const plan = planPurchase(data, request());
    expect(plan.status).toBe('ready');
    expect(plan.shoppingUpdates).toEqual([]);
    expect(plan.recomputeDerivedRequirements).toBe(true);
  });

  test('requires an exact whole pack conversion for a physical acquisition', () => {
    const good = planPurchase(snapshot(), request({ lines: [line({ amount: { basis: 'physical', quantity: 1, unit: 'kg' } })] }));
    expect(good.stockCredits[0].addedClosed).toBe(2);
    for (const amount of [
      { basis: 'physical', quantity: 750, unit: 'g' },
      { basis: 'physical', quantity: 500, unit: 'ml' },
      { basis: 'stock', quantity: 1.5, unit: 'packages' },
      { basis: 'stock', quantity: 2, unit: 'cans' },
      { basis: 'stock', quantity: -2, unit: 'packages' }
    ]) expect(planPurchase(snapshot(), request({ lines: [line({ amount })] }))).toMatchObject({ status: 'review-required' });
  });

  test('unknown package size permits compatible stock counts, but cannot claim culinary fulfillment', () => {
    const data = snapshot({ products: [product({ packSize: null, packUnit: null })] });
    expect(planPurchase(data, request())).toMatchObject({ status: 'review-required', reason: 'package-metadata-required' });
    const plan = planPurchase({ ...data, shopping: [need({ amount: { basis: 'stock', quantity: 1, unit: 'packages' } })] }, request());
    expect(plan.stockCredits[0].addedClosed).toBe(2);
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 0 }]);
  });

  test('explicit expiry never credits an incompatible stock record; ambiguity requires a selection', () => {
    const plan = planPurchase(snapshot(), request({ lines: [line({ expiry: '2027-01-01' })] }));
    expect(plan.stockCredits[0]).toMatchObject({ stockId: null, expiry: '2027-01-01', addedClosed: 2 });
    const ambiguous = snapshot({ stock: [stock(), stock({ id: 'stock-other' })] });
    expect(planPurchase(ambiguous, request())).toMatchObject({ status: 'review-required', reason: 'ambiguous-stock' });
    expect(planPurchase(ambiguous, request({ lines: [line({ stockId: 'stock-other' })] })).stockCredits[0].stockId).toBe('stock-other');
  });

  test('requires explicit product resolution instead of guessing from a name or conflicting identity', () => {
    expect(planPurchase(snapshot(), request({ lines: [line({ productId: null })] })))
      .toMatchObject({ status: 'review-required', reason: 'product-required' });
    expect(planPurchase(snapshot(), request({ lines: [line({ productId: 'product-missing' })] })))
      .toMatchObject({ status: 'review-required', reason: 'unknown-product' });
    expect(planPurchase(snapshot(), request({ lines: [line({ ean: 'different' })] })))
      .toMatchObject({ status: 'review-required', reason: 'product-barcode-conflict' });
  });

  test('explicit unclassified new product and selected location create product/stock proposals', () => {
    const fresh = product({ id: 'product-new', ean: '', categoryId: null });
    const data = snapshot({ shopping: [need({ productId: null })] });
    const plan = planPurchase(data, request({ lines: [line({
      productId: null, newProduct: fresh, locationId: 'loc-b'
    })] }));
    expect(plan.status).toBe('ready');
    expect(plan.productCreations).toEqual([fresh]);
    expect(plan.stockCredits[0]).toMatchObject({ stockId: null, productId: fresh.id, locationId: 'loc-b' });
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 1 }]);
    expect(data.products).toHaveLength(1);
  });

  test('receipt includes extra products and expense-only lines while counting the paid total once', () => {
    const milk = product({ id: 'product-milk', ean: '987', packSize: 1000, packUnit: 'ml' });
    const plan = planPurchase(snapshot({ products: [product(), milk] }), request({
      source: 'receipt', receipt, lines: [
        line({ paidCents: 300 }),
        line({ id: 'line-2', productId: milk.id, shoppingItemIds: [], paidCents: 200 }),
        { id: 'line-3', expenseOnly: true, paidCents: 399 }
      ]
    }));
    expect(plan.status).toBe('ready');
    expect(plan.stockCredits.map(x => x.productId)).toEqual(['product-rice', 'product-milk']);
    expect(plan.purchases).toHaveLength(2);
    expect(plan.expenses).toEqual([{ totalCents: 899, currency: 'EUR', receiptFingerprint: 'receipt-1' }]);
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 1 }]);
  });

  test('accumulates multiple credits to the same target without creating duplicate stock rows or overfulfilling', () => {
    const plan = planPurchase(snapshot({ stock: [] }), request({
      source: 'receipt', receipt, lines: [line(), line({ id: 'line-2' })]
    }));
    expect(plan.stockCredits).toHaveLength(1);
    expect(plan.stockCredits[0]).toMatchObject({ stockId: null, addedClosed: 4 });
    expect(plan.shoppingUpdates).toEqual([{ id: 'need-rice', remainingQuantity: 0 }]);
  });

  test('cancellation, duplicates and unresolved lines never expose partial write proposals', () => {
    const data = snapshot();
    expect(planPurchase(data, request({ cancelled: true }))).toEqual({ status: 'cancelled' });
    expect(planPurchase({ ...data, recordedOperationIds: ['op-1'] }, request())).toEqual({ status: 'already-confirmed' });
    expect(planPurchase({ ...data, recordedReceiptFingerprints: ['receipt-1'] }, request({ source: 'receipt', receipt })))
      .toMatchObject({ status: 'review-required', reason: 'receipt-already-recorded' });
    const failure = planPurchase(data, request({
      source: 'receipt', receipt, lines: [line(), line({ id: 'line-2', productId: 'missing' })]
    }));
    expect(failure).toEqual({ status: 'review-required', reason: 'unknown-product', lineId: 'line-2' });
  });
});

describe('BUG-143 review and validation safeguards', () => {
  test('matches receipt candidates by product identity, not name or completed entries', () => {
    const data = snapshot({ shopping: [
      need(), need({ id: 'derived', kind: 'derived' }),
      need({ id: 'unmatched', productId: null, name: 'Fictional rice' }),
      need({ id: 'completed', done: true })
    ] });
    expect(suggestPurchaseShoppingMatches(data, 'product-rice')).toEqual(['need-rice', 'derived']);
    expect(suggestPurchaseShoppingMatches(data, null)).toEqual([]);
  });

  test('a purchase cannot satisfy a different resolved product or a completed item', () => {
    for (const item of [need({ productId: 'other' }), need({ done: true })]) {
      const plan = planPurchase(snapshot({ shopping: [item] }), request());
      expect(plan.status).toBe('review-required');
      expect(plan).not.toHaveProperty('stockCredits');
    }
  });

  test('a new product cannot duplicate a known barcode or introduce a broken saved location', () => {
    const draft = product({ id: 'product-new' });
    const data = snapshot();
    const make = newProduct => request({ lines: [line({ productId: null, newProduct })] });
    expect(planPurchase(data, make(draft))).toMatchObject({ reason: 'barcode-already-known' });
    expect(planPurchase(data, make({ ...draft, ean: '', defaultLocationId: 'missing' }))).toMatchObject({ reason: 'unknown-location' });
    expect(planPurchase(data, make({ ...draft, id: 'loc-a', ean: '' }))).toMatchObject({ reason: 'product-id-already-used' });
  });

  test('does not duplicate receipt line identity or register a receipt through the manual route', () => {
    expect(planPurchase(snapshot(), request({ source: 'receipt', receipt, lines: [line(), line()] })))
      .toMatchObject({ status: 'review-required', reason: 'invalid-purchase-line-id' });
    expect(planPurchase(snapshot(), request({ receipt })))
      .toMatchObject({ status: 'review-required', reason: 'purchase-method-conflict' });
  });

  test('explicit manual price creates one expense, while missing price creates none', () => {
    const plan = planPurchase(snapshot(), request({ lines: [line({ paidCents: 159, currency: 'EUR' })] }));
    expect(plan.expenses).toEqual([{ lineId: 'line-1', totalCents: 159, currency: 'EUR' }]);
    expect(plan.purchases[0]).toMatchObject({ paidCents: 159, currency: 'EUR' });
  });

  test('uses the remaining budget across stock and physical dimensions without rounding up', () => {
    const data = snapshot({ shopping: [
      need({ amount: { basis: 'physical', quantity: 250, unit: 'g' } }),
      need({ id: 'need-count', amount: { basis: 'stock', quantity: 2, unit: 'packages' } }),
      need({ id: 'need-last', amount: { basis: 'physical', quantity: 250, unit: 'g' } })
    ] });
    const plan = planPurchase(data, request({ lines: [line({ shoppingItemIds: ['need-rice', 'need-count', 'need-last'] })] }));
    expect(plan.shoppingUpdates).toEqual([
      { id: 'need-rice', remainingQuantity: 0 },
      { id: 'need-count', remainingQuantity: 1 },
      { id: 'need-last', remainingQuantity: 0 }
    ]);
  });

  test('guards stock overflow and invalid dates, never rounds finer physical precision', () => {
    expect(planPurchase(snapshot({ stock: [stock({ closed: Number.MAX_SAFE_INTEGER })] }), request()))
      .toMatchObject({ reason: 'stock-overflow' });
    expect(planPurchase(snapshot(), request({ lines: [line({ expiry: '2027-02-31' })] })))
      .toMatchObject({ reason: 'invalid-expiry' });
    expect(planPurchase(snapshot(), request({ lines: [line({ amount: { basis: 'physical', quantity: 500.0001, unit: 'g' } })] })))
      .toMatchObject({ reason: 'unsupported-quantity-precision' });
  });
});

describe('BUG-143 explicit target and barcode resolution', () => {
  test('selecting an existing stock row at a different location overrides the category default', () => {
    const data = snapshot({ stock: [stock({ locationId: 'loc-b' })] });
    const plan = planPurchase(data, request({ lines: [line({ stockId: 'stock-rice' })] }));
    expect(plan.status).toBe('ready');
    expect(plan.stockCredits[0]).toMatchObject({ stockId: 'stock-rice', locationId: 'loc-b' });
    expect(planPurchase(data, request({ lines: [line({ stockId: 'stock-rice', locationId: 'loc-a' })] })))
      .toMatchObject({ status: 'review-required', reason: 'stock-target-conflict' });
  });

  test('uses a unique known barcode, but asks when multiple product identities share it', () => {
    const input = request({ lines: [line({ productId: null, ean: '1234567890123' })] });
    expect(planPurchase(snapshot(), input).purchases[0].productId).toBe('product-rice');
    expect(planPurchase(snapshot({ products: [product(), product({ id: 'product-other' })] }), input))
      .toMatchObject({ status: 'review-required', reason: 'ambiguous-product-barcode' });
  });

  test('reuses an explicitly identified product created earlier in a reviewed receipt', () => {
    const fresh = product({ id: 'product-new', ean: '' });
    const plan = planPurchase(snapshot(), request({
      source: 'receipt', receipt, lines: [
        line({ productId: null, newProduct: fresh, shoppingItemIds: [] }),
        line({ id: 'line-2', productId: fresh.id, shoppingItemIds: [] })
      ]
    }));
    expect(plan.status).toBe('ready');
    expect(plan.productCreations).toHaveLength(1);
    expect(plan.stockCredits).toEqual([expect.objectContaining({ productId: fresh.id, stockId: null, addedClosed: 4 })]);
  });
});
