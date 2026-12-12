import { describe, expect, test } from 'vitest';
import { fromRows, toRows } from '../../src/domain/householdData.js';

const householdId = 'fictional-household';
const clientId = 'fictional-client';
const row = (kind, data) => ({
  household_id: householdId,
  client: clientId,
  id: data.id,
  kind,
  data
});

const roundTrip = rows => toRows(fromRows(rows), householdId, clientId);

const product = row('product', {
  id: 'product-rice', name: 'Fictional rice', unit: 'Packungen', min: 2
});

const recipe = row('recipe', {
  id: 'recipe-soup', name: 'Fictional soup', ingredients: [],
  recipeText: 'Fictional instructions',
  photoPath: 'fictional-household/recipes/soup.png',
  pdfPath: 'fictional-household/recipes/soup.pdf'
});

describe('DOMAIN-01: independent batch persistence', () => {
  test('round-trips two stock batches with independent dates and locations', () => {
    const first = row('stock_batch', {
      id: 'stock-batch-a', productId: product.id,
      closed: 3, opened: 1, expiry: '2027-01-10', location: 'Schrank 1'
    });
    const second = row('stock_batch', {
      id: 'stock-batch-b', productId: product.id,
      closed: 2, opened: 0, expiry: '2027-03-10', location: 'Schrank 2'
    });
    const actual = roundTrip([product, first, second]);

    expect(actual.filter(r => r.kind === 'product')).toEqual([product]);
    expect(actual.filter(r => r.kind === 'stock_batch')).toHaveLength(2);
    expect(actual).toEqual(expect.arrayContaining([first, second]));
  });

  test('round-trips separate cooked batches without duplicating recipe metadata', () => {
    const first = row('cooked_batch', {
      id: 'cooked-batch-a', recipeId: recipe.id, medium: 2, small: 1,
      preparedOn: '2026-11-01', frozenOn: '2026-11-02',
      location: 'Großer Gefrierschrank', box: 'A'
    });
    const second = row('cooked_batch', {
      id: 'cooked-batch-b', recipeId: recipe.id, medium: 3, small: 2,
      preparedOn: '2026-11-15', frozenOn: null, location: null, box: ''
    });
    const actual = roundTrip([recipe, first, second]);

    expect(actual.filter(r => r.kind === 'recipe')).toEqual([recipe]);
    expect(actual.filter(r => r.kind === 'cooked_batch')).toHaveLength(2);
    expect(actual).toEqual(expect.arrayContaining([first, second]));
  });

  test('retains products and recipes with attachments even without physical stock', () => {
    const actual = roundTrip([product, recipe]);

    expect(actual.filter(r => r.kind === 'product')).toEqual([product]);
    expect(actual.filter(r => r.kind === 'recipe')).toEqual([recipe]);
    expect(actual.filter(r => ['stock_batch', 'cooked_batch'].includes(r.kind)))
      .toEqual([]);
  });
});
