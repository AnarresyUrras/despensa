import { describe, expect, test } from 'vitest';
import { matchRecipeIngredient } from '../../src/features/recipes/ingredientMatching.js';

const stock = [
  { id: 's1', name: 'Mehl', unit: 'Packungen', closed: 2, opened: 0 },
  { id: 's2', name: 'Milch', unit: 'Kartons', closed: 1, opened: 0 },
  { id: 's3', name: 'Ei', unit: 'Stück', closed: 6, opened: 0 }
];

describe('RECIPE-03: ingredient matching', () => {
  test('matches an exact product name', () => {
    const result = matchRecipeIngredient(
      { name: 'Mehl', qty: 250, unit: 'g' }, stock
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('s1');
  });

  test('normalizes casing and whitespace', () => {
    const result = matchRecipeIngredient(
      { name: '  MEHL  ', qty: 250, unit: 'g' }, stock
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('s1');
  });

  test('does not silently select duplicate product names', () => {
    const duplicate = {
      ...stock[0],
      id: 's4'
    };

    const result = matchRecipeIngredient(
      { name: 'Mehl', qty: 250, unit: 'g' },
      [...stock, duplicate]
    );

    expect(result.status).toBe('ambiguous');
    expect(result.stockId).toBeNull();
    expect(result.candidates).toHaveLength(2);
  });

  test('does not automatically match different products', () => {
    const result = matchRecipeIngredient(
      { name: 'Hafermilch', qty: 250, unit: 'ml' }, stock
    );

    expect(result.status).toBe('unmatched');
    expect(result.stockId).toBeNull();
  });

  test('handles unknown products', () => {
    const result = matchRecipeIngredient(
      { name: 'Safran', qty: null, unit: '' }, stock
    );

    expect(result.status).toBe('unmatched');
    expect(result.stockId).toBeNull();
  });

  test('handles empty inventory', () => {
    const result = matchRecipeIngredient(
      { name: 'Mehl', qty: 250, unit: 'g' }, []
    );

    expect(result.status).toBe('unmatched');
    expect(result.candidates).toEqual([]);
  });

  test('matches products even when stock is depleted', () => {
    const result = matchRecipeIngredient(
      { name: 'Ei', qty: 1, unit: '' },
      [{ ...stock[2], closed: 0, opened: 0 }]
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('s3');
  });

  test('does not mutate the ingredient or inventory', () => {
    const ingredient = { name: 'Mehl', qty: 250, unit: 'g' };
    const originalIngredient = structuredClone(ingredient);
    const originalStock = structuredClone(stock);

    matchRecipeIngredient(ingredient, stock);

    expect(ingredient).toEqual(originalIngredient);
    expect(stock).toEqual(originalStock);
  });
});

describe('RECIPE-03: suggested ingredient matching', () => {
  const tomatoes = [
    { id: 't1', name: 'Stückige Tomaten Mutti' },
    { id: 't2', name: 'Stückige Tomaten ja!' },
    { id: 't3', name: 'Passierte Tomaten Mutti' }
  ];

  test('suggests a branded product for a generic ingredient', () => {
    const result = matchRecipeIngredient(
      { name: 'Stückige Tomaten' },
      [tomatoes[0]]
    );

    expect(result.status).toBe('suggested');
    expect(result.stockId).toBeNull();
    expect(result.candidates).toEqual([tomatoes[0]]);
  });

  test('suggests multiple compatible brand variants', () => {
    const result = matchRecipeIngredient(
      { name: 'Stückige Tomaten' },
      tomatoes
    );

    expect(result.status).toBe('suggested');
    expect(result.stockId).toBeNull();
    expect(result.candidates).toEqual(tomatoes.slice(0, 2));
  });

  test('prioritizes exact matches over suggestions', () => {
    const exact = { id: 't4', name: 'Stückige Tomaten' };

    const result = matchRecipeIngredient(
      { name: 'Stückige Tomaten' },
      [...tomatoes, exact]
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('t4');
  });

  test('does not match substrings inside compound words', () => {
    const result = matchRecipeIngredient(
      { name: 'Milch' },
      [{ id: 'm1', name: 'Hafermilch' }]
    );

    expect(result.status).toBe('unmatched');
    expect(result.candidates).toEqual([]);
  });

  test('does not confuse paprika with paprika powder', () => {
    const result = matchRecipeIngredient(
      { name: 'Paprika' },
      [{ id: 'p1', name: 'Paprikapulver' }]
    );

    expect(result.status).toBe('unmatched');
  });

  test('suggests products with additional descriptive words', () => {
    const product = { id: 't5', name: 'Bio Stückige Tomaten Alnatura' };

    const result = matchRecipeIngredient(
      { name: 'Stückige Tomaten' },
      [product]
    );

    expect(result.status).toBe('suggested');
    expect(result.stockId).toBeNull();
    expect(result.candidates).toEqual([product]);
  });

  test('normalizes casing and repeated whitespace for suggestions', () => {
    const result = matchRecipeIngredient(
      { name: '  STÜCKIGE   TOMATEN  ' },
      tomatoes
    );

    expect(result.status).toBe('suggested');
    expect(result.candidates).toEqual(tomatoes.slice(0, 2));
  });

  test('does not match products containing only some ingredient words', () => {
    const result = matchRecipeIngredient(
      { name: 'Stückige Tomaten' },
      [{ id: 't6', name: 'Getrocknete Tomaten' }]
    );

    expect(result.status).toBe('unmatched');
  });

  test('does not automatically confirm a single suggestion', () => {
    const result = matchRecipeIngredient(
      { name: 'Reis' },
      [{ id: 'r1', name: 'Basmati Reis' }]
    );

    expect(result.status).toBe('suggested');
    expect(result.stockId).toBeNull();
  });

  test('does not suggest products for an empty ingredient name', () => {
    const result = matchRecipeIngredient(
      { name: '   ' },
      tomatoes
    );

    expect(result.status).toBe('unmatched');
    expect(result.candidates).toEqual([]);
  });
});

describe('RECIPE-03: confirmed product equivalences', () => {
  const flour = {
    id: 'f1',
    name: 'Weizenmehl Typ 405'
  };

  const tomatoes = [
    { id: 't1', name: 'Stückige Tomaten Mutti' },
    { id: 't2', name: 'Stückige Tomaten ja!' }
  ];

  test('matches a previously confirmed equivalence', () => {
    const result = matchRecipeIngredient(
      { name: 'Mehl' },
      [flour],
      [{ ingredientName: 'Mehl', stockId: 'f1' }]
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('f1');
    expect(result.candidates).toEqual([flour]);
  });

  test('normalizes confirmed ingredient names', () => {
    const result = matchRecipeIngredient(
      { name: '  MEHL  ' },
      [flour],
      [{ ingredientName: 'mehl', stockId: 'f1' }]
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('f1');
  });

  test('supports multiple confirmed commercial products', () => {
    const result = matchRecipeIngredient(
      { name: 'Stückige Tomaten' },
      tomatoes,
      [
        { ingredientName: 'Stückige Tomaten', stockId: 't1' },
        { ingredientName: 'Stückige Tomaten', stockId: 't2' }
      ]
    );

    expect(result.status).toBe('ambiguous');
    expect(result.stockId).toBeNull();
    expect(result.candidates).toEqual(tomatoes);
  });

  test('includes exact and confirmed equivalent products', () => {
    const exact = { id: 'f2', name: 'Mehl' };

    const result = matchRecipeIngredient(
      { name: 'Mehl' },
      [exact, flour],
      [{ ingredientName: 'Mehl', stockId: 'f1' }]
    );

    expect(result.status).toBe('ambiguous');
    expect(result.stockId).toBeNull();
    expect(result.candidates).toEqual([exact, flour]);
  });

  test('does not duplicate candidates with multiple matching rules', () => {
    const exact = { id: 'f2', name: 'Mehl' };

    const result = matchRecipeIngredient(
      { name: 'Mehl' },
      [exact],
      [
        { ingredientName: 'Mehl', stockId: 'f2' },
        { ingredientName: 'MEHL', stockId: 'f2' }
      ]
    );

    expect(result.status).toBe('matched');
    expect(result.candidates).toEqual([exact]);
  });

  test('preserves confirmed mappings after product renaming', () => {
    const renamed = {
      ...flour,
      name: 'Bio Weizenmehl 405'
    };

    const result = matchRecipeIngredient(
      { name: 'Mehl' },
      [renamed],
      [{ ingredientName: 'Mehl', stockId: 'f1' }]
    );

    expect(result.status).toBe('matched');
    expect(result.stockId).toBe('f1');
  });

  test('reports deleted equivalent products as unmatched', () => {
    const result = matchRecipeIngredient(
      { name: 'Mehl' },
      [],
      [{ ingredientName: 'Mehl', stockId: 'f1' }]
    );

    expect(result.status).toBe('unmatched');
    expect(result.stockId).toBeNull();
  });

  test('does not transfer equivalences to unrelated ingredients', () => {
    const result = matchRecipeIngredient(
      { name: 'Zucker' },
      [flour],
      [{ ingredientName: 'Mehl', stockId: 'f1' }]
    );

    expect(result.status).toBe('unmatched');
  });

  test('does not mutate confirmed equivalences', () => {
    const equivalences = [
      { ingredientName: 'Mehl', stockId: 'f1' }
    ];

    const original = structuredClone(equivalences);

    matchRecipeIngredient(
      { name: 'Mehl' },
      [flour],
      equivalences
    );

    expect(equivalences).toEqual(original);
  });
});
