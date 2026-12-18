import { expect, test } from 'vitest';
import { createReviewedReceiptDraft, prepareReviewedReceiptPurchase, reviewedReceiptCredits } from '../../src/domain/receipts/reviewedReceiptPurchase.js';
import { shoppingPurchaseExpectation, shoppingStockSelection } from '../../src/domain/reviewedShoppingPurchase.js';

const location = { id: 'loc', name: 'Cans' };
const beans = { id: 'stock', name: 'Beans', location: 'Cans', unit: 'Dosen', packSize: 400, packUnit: 'g', closed: 1, opened: 0 };
const shopping = { id: 'list', name: 'Beans', qty: 2000, unit: 'g', done: false };
const data = { categories: [location], stock: [beans], shopping: [shopping], freezerLog: [] };
const receipt = { retailer: 'REWE', date: '2026-12-17', totalCents: 500, items: [
  { description: 'Beans', kind: 'product', quantity: 2, unit: 'Stk', amountCents: 300 },
  { description: 'Rice', kind: 'product', quantity: 1, unit: 'Stk', amountCents: 250 },
  { description: 'Discount', kind: 'discount', amountCents: -50 }
] };
const newRice = { stockId: null, name: 'Rice', locationId: 'loc', unit: 'Packungen', packSize: '500', packUnit: 'g', expiry: '' };
function draft() {
  const review = createReviewedReceiptDraft(receipt, data);
  review.items[0] = { ...review.items[0], destination: 'stock', target: shoppingStockSelection(beans, data.categories), shopping: shoppingPurchaseExpectation(shopping), packages: '2' };
  review.items[1] = { ...review.items[1], destination: 'stock', target: newRice, shopping: null, packages: '1' };
  return review;
}

test('suggests unique shopping and stock matches but requires explicit destination and quantity confirmation', () => {
  const review = createReviewedReceiptDraft(receipt, data);
  expect(review.items[0]).toMatchObject({ shopping: shoppingPurchaseExpectation(shopping), target: shoppingStockSelection(beans, data.categories), packages: '', destination: '' });
  expect(review.items[1]).toMatchObject({ shopping: null, destination: '' });
  expect(() => prepareReviewedReceiptPurchase(review, data)).toThrow();
});

test('prepares matched actual packages, extra products and signed financial lines without catalog', () => {
  const before = structuredClone(data);
  const payload = prepareReviewedReceiptPurchase(draft(), data);
  expect(payload).toMatchObject({ retailer: 'REWE', date: '2026-12-17', totalCents: 500, items: [
    { destination: 'stock', shopping: shoppingPurchaseExpectation(shopping), target: shoppingStockSelection(beans, data.categories), packages: 2, amountCents: 300 },
    { destination: 'stock', shopping: null, target: { ...newRice, packSize: 500 }, packages: 1, amountCents: 250 },
    { destination: 'expense', amountCents: -50 }
  ] });
  expect(data).toEqual(before);
});

test('rejects stale shopping, reused shopping allocation, invalid packages and unreviewed expense choice', () => {
  const changed = { ...data, shopping: [{ ...shopping, qty: 1600 }] };
  expect(() => prepareReviewedReceiptPurchase(draft(), changed)).toThrow();
  for (const change of [
    review => { review.items[1].shopping = shoppingPurchaseExpectation(shopping); },
    review => { review.items[0].packages = '1.5'; },
    review => { review.items[0].destination = 'expense'; }
  ]) {
    const review = draft();
    change(review);
    expect(() => prepareReviewedReceiptPurchase(review, data)).toThrow();
  }
});

test('rejects ambiguous shopping and stock name suggestions', () => {
  const review = createReviewedReceiptDraft(receipt, { ...data,
    shopping: [...data.shopping, { ...shopping, id: 'list-other' }],
    stock: [...data.stock, { ...beans, id: 'stock-other' }] });
  expect(review.items[0].shopping).toBeNull();
  expect(review.items[0].target.stockId).toBeNull();
});

test('retains repeated financial lines and aggregates identical explicit shopping allocations', () => {
  const review = draft();
  review.items.push({ ...review.items[0], id: 3, amount: '3,00', packages: '3' });
  review.total = '8,00';
  const payload = prepareReviewedReceiptPurchase(review, data);
  expect(payload.items).toHaveLength(4);
  expect(reviewedReceiptCredits(payload.items)[0]).toMatchObject({ line: 1, shopping: { id: 'list' }, packages: 5 });
});
