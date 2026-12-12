import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildVersionedInventoryPreview } from '../../src/features/household/versionedInventoryPreview.js';
import { selectMonthPurchases, summarizeSpending } from '../../src/features/spending/spendingSelectors.js';
const row = (kind, data) => ({ kind, id: data.id, data });

// A v2 receipt's exact total must take precedence over a derived unit price.
test('batch receipt totals and legacy expenses coexist in the same summary', () => {
  const purchases = [
    { id: 'legacy', date: '2026-12-01', shop: 'Rewe', price: 2, qty: 3, saving: 1 },
    { id: 'batch', date: '2026-12-02', shop: 'Lidl', price: 1.66, qty: 3, totalCents: 499 },
    { id: 'previous', date: '2026-11-02', shop: 'Rewe', price: 1, qty: 2, totalCents: 199 }
  ];
  const before = structuredClone(purchases);
  const summary = summarizeSpending(selectMonthPurchases(purchases, '2026-12'), purchases, '2026-12');
  assert.equal(summary.spendTotal, 10.99);
  assert.equal(summary.saveTotal, 1);
  assert.deepEqual(summary.spendByShop, [['Rewe', 6], ['Lidl', 4.99]]);
  assert.equal(summary.last6.at(-2).total, 1.99);
  assert.equal(summary.last6.at(-1).total, 10.99);
  assert.deepEqual(purchases, before);
});

test('movement history preserves transfer and open events without turning them into consumption', () => {
  const snapshot = { domainVersion: 2, rows: [
    row('log', { id: 'move', type: 'move', scope: 'stock', qty: 2, ts: '2026-12-01T10:00:00Z' }),
    row('log', { id: 'open', type: 'open', scope: 'stock', qty: 1, ts: '2026-12-02T10:00:00Z' }),
    row('log', { id: 'consume', type: 'out', scope: 'freezer', qty: 3, ts: '2026-12-03T10:00:00Z' }),
    row('catalog', { id: 'offer', name: 'Fictional beans', priceHistory: [{ price: 1.99 }] })
  ] };
  const before = structuredClone(snapshot);
  const model = buildVersionedInventoryPreview(snapshot, '2026-12-12', 0);
  assert.deepEqual(model.movements.map(entry => entry.type), ['out', 'open', 'move']);
  model.movements[0].qty = 999;
  assert.deepEqual(snapshot, before);
  assert.deepEqual(model.catalog[0].priceHistory, [{ price: 1.99 }]);
});
