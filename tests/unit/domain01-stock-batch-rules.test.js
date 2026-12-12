import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  convertLegacyStock,
  createStockBatch,
  requireCompatibleStockUnit
} from '../../src/domain/stockBatches.js';

const legacy = {
  id: 17, name: 'Fictional rice', ean: '1234567890123',
  unit: 'Packungen', min: 2, closed: 3, opened: 1,
  location: 'Shelf A', expiry: '2027-01-10', notes: 'Fictional note',
  customMetadata: { brand: 'Fictional brand' }
};

const input = {
  id: 'batch-a', productId: 'product-a', closed: 2, opened: 1,
  expiry: '2027-01-10', location: 'Shelf A', notes: 'Note'
};

test('creates a product and a separate batch without changing the source', () => {
  const source = structuredClone(legacy);
  const result = convertLegacyStock(source, 'batch-17');
  assert.deepEqual(result, {
    product: {
      id: '17', name: legacy.name, ean: legacy.ean, unit: 'Packungen',
      min: 2, customMetadata: legacy.customMetadata
    },
    batch: {
      id: 'batch-17', productId: '17', closed: 3, opened: 1,
      location: 'Shelf A', expiry: '2027-01-10', notes: 'Fictional note'
    },
    unallocatedMetadata: null
  });
  assert.deepEqual(source, legacy);
  result.product.customMetadata.brand = 'Changed';
  assert.deepEqual(source, legacy);
});

test('preserves empty products and reports metadata without inventing a batch', () => {
  const result = convertLegacyStock({ ...legacy, closed: 0, opened: 0 });
  assert.equal(result.product.id, '17');
  assert.equal(result.product.min, 2);
  assert.equal(result.batch, null);
  assert.deepEqual(result.unallocatedMetadata, {
    location: 'Shelf A', expiry: '2027-01-10', notes: 'Fictional note'
  });
});

test('does not merge legacy rows with matching names or barcodes', () => {
  const a = convertLegacyStock(legacy, 'batch-17');
  const b = convertLegacyStock({ ...legacy, id: '18' }, 'batch-18');
  assert.notEqual(a.product.id, b.product.id);
  assert.notEqual(a.batch.productId, b.batch.productId);
});

test('keeps unknown dates and locations unknown', () => {
  const { batch } = convertLegacyStock({ ...legacy, expiry: '', location: undefined }, 'batch-17');
  assert.equal(batch.expiry, null);
  assert.equal(batch.location, null);
});

test('normalizes known aliases without changing quantity semantics', () => {
  for (const [source, canonical] of [
    ['paquetes', 'Packungen'], ['latas', 'Dosen'], ['tarros', 'Gläser'],
    ['bolsas', 'Beutel'], ['unidades', 'Stück'], ['ud', 'Stück'],
    ['Stk', 'Stück'], ['cajas', 'Kartons']
  ]) {
    assert.equal(convertLegacyStock({ ...legacy, unit: source }, 'batch-17').product.unit, canonical);
    assert.equal(requireCompatibleStockUnit(canonical, source), canonical);
  }
});

test('rejects unknown or incompatible units instead of converting quantities', () => {
  for (const unit of [undefined, '', 'g', 'ml', 'kg', 'unknown']) {
    assert.throws(() => convertLegacyStock({ ...legacy, unit }, 'batch-17'), /unit/i);
  }
  assert.throws(() => requireCompatibleStockUnit('Dosen', 'Packungen'), /incompatible/i);
});

test('rejects invalid quantities, totals and minimum stock', () => {
  for (const closed of [-1, 0.5, '2', NaN, Infinity, undefined]) {
    assert.throws(() => convertLegacyStock({ ...legacy, closed }, 'batch-17'), /quantity/i);
  }
  assert.throws(() => createStockBatch({ ...input, closed: Number.MAX_SAFE_INTEGER }), /total/i);
  assert.throws(() => createStockBatch({ ...input, closed: 0, opened: 0 }), /total/i);
  assert.throws(() => convertLegacyStock({ ...legacy, min: -1 }, 'batch-17'), /quantity/i);
});

test('rejects invalid dates, locations and colliding batch identities', () => {
  assert.throws(() => createStockBatch({ ...input, expiry: '2027-02-29' }), /date/i);
  assert.throws(() => createStockBatch({ ...input, location: 42 }), /location/i);
  assert.throws(() => convertLegacyStock(legacy, '17'), /collides/i);
  assert.throws(() => convertLegacyStock({ ...legacy, id: null }, 'batch-17'), /identifier/i);
});
