import { describe, expect, test, vi } from 'vitest';

import {
  createRecipeActions
} from '../../src/features/recipes/recipeActions.js';

import {
  createFreezerActions
} from '../../src/features/freezer/freezerActions.js';

function setup(over = {}) {
  const data = {
    stock: [],
    freezerMeals: [],
    shopping: [],
    freezerLog: []
  };

  const action = { id: 'fictional-action' };

  const fileDraftsRef = {
    current: new Map([
      ['add-meal', { id: 'fictional-meal' }],
      ['create-recipe', { id: 'fictional-recipe' }]
    ])
  };

  const dependencies = {
    supabase: null,
    dataRef: { current: data },
    fileDraftsRef,
    mealForm: {
      name: 'Fictional meal',
      date: '2026-01-01',
      portions: '3',
      portionsS: '2',
      location: 'Large freezer',
      box: '',
      category: '',
      recipeUrl: 'example.test/recipe',
      recipeText: ''
    },
    mealIngredients: [],
    mealPhotoFile: null,
    mealPdfFile: null,

    beginFileAction: vi.fn(() => action),
    getFileDraft: vi.fn(kind =>
      fileDraftsRef.current.get(kind)
    ),
    prepareFiles: vi.fn(),
    currentFileAction: vi.fn(() => true),
    finishFileAction: vi.fn(),

    setMealForm: vi.fn(),
    setMealPhotoFile: vi.fn(),
    setMealPdfFile: vi.fn(),
    setMealFileKey: vi.fn(),
    setMealIngredients: vi.fn(),
    setShowMealForm: vi.fn(),
    setEditing: vi.fn(),
    setMessage: vi.fn(),

    offerMissing: vi.fn(),
    logMove: vi.fn(),
    runInventoryWorkflow: vi.fn(),
    adjustInventory: vi.fn(),

    update: vi.fn((mutator, onSuccess) => {
      mutator(data);
      onSuccess?.();
      return true;
    }),

    formRetry: vi.fn((kind, values) => ({
      kind,
      signature: JSON.stringify(values)
    })),

    editIngredients: [],
    editPhotoRemove: false,
    editPdfRemove: false,
    editPhotoFile: null,
    editPdfFile: null,
    editing: null,

    ...over
  };

  return {
    data,
    action,
    dependencies,
    recipes: createRecipeActions(dependencies),
    freezer: createFreezerActions(dependencies)
  };
}

describe('ARCH-08: Recipe actions', () => {
  test('delegates cooked meal creation to the cloud workflow without a duplicate local mutation', async () => {
    const { recipes, dependencies } = setup({
      supabase: {}
    });

    await recipes.addMeal({
      preventDefault: vi.fn()
    });

    expect(dependencies.runInventoryWorkflow)
      .toHaveBeenCalledTimes(1);

    const [operation, payload, onSaved] =
      dependencies.runInventoryWorkflow.mock.calls[0];

    expect(operation).toBe('create_cooked_meal');

    expect(payload.meal).toMatchObject({
      id: 'fictional-meal',
      name: 'Fictional meal',
      portions: 5,
      small: 2,
      recipeUrl: 'https://example.test/recipe'
    });

    expect(dependencies.update).not.toHaveBeenCalled();

    expect(dependencies.fileDraftsRef.current.has('add-meal'))
      .toBe(true);

    expect(dependencies.setMealForm)
      .not.toHaveBeenCalled();

    const result = { used: [], missing: [] };

    onSaved(result);

    expect(dependencies.fileDraftsRef.current.has('add-meal'))
      .toBe(false);

    expect(dependencies.setShowMealForm)
      .toHaveBeenCalledWith(false);

    expect(dependencies.offerMissing)
      .toHaveBeenCalledWith(result);
  });

  test('preserves the form and draft when an attachment upload fails', async () => {
    const { recipes, dependencies, action } = setup({
      supabase: {},
      mealPhotoFile: { type: 'image/png' },
      prepareFiles: vi.fn().mockRejectedValue(
        new Error('Fictional upload failure')
      )
    });

    await recipes.addMeal({
      preventDefault: vi.fn()
    });

    expect(dependencies.runInventoryWorkflow)
      .not.toHaveBeenCalled();

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(dependencies.setMealForm)
      .not.toHaveBeenCalled();

    expect(dependencies.setMealPhotoFile)
      .not.toHaveBeenCalled();

    expect(dependencies.fileDraftsRef.current.has('add-meal'))
      .toBe(true);

    expect(dependencies.setMessage)
      .toHaveBeenCalledWith(
        'Fehler beim Speichern: Fictional upload failure'
      );

    expect(dependencies.finishFileAction)
      .toHaveBeenCalledWith(action);
  });

  test('does not save a meal when the file action becomes stale', async () => {
    const { recipes, dependencies } = setup({
      supabase: {},
      mealPhotoFile: { type: 'image/png' },
      prepareFiles: vi.fn().mockResolvedValue({
        photoPath: 'fictional-household/recipes/photo.png',
        pdfPath: ''
      }),
      currentFileAction: vi.fn(() => false)
    });

    await recipes.addMeal({
      preventDefault: vi.fn()
    });

    expect(dependencies.runInventoryWorkflow)
      .not.toHaveBeenCalled();

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(dependencies.setMealForm)
      .not.toHaveBeenCalled();

    expect(dependencies.setMessage)
      .not.toHaveBeenCalled();

    expect(dependencies.finishFileAction)
      .toHaveBeenCalledTimes(1);
  });

  test('creates an empty recipe template without consuming inventory', async () => {
    const { recipes, data, dependencies } = setup();

    const id = await recipes.createRecipe({
      name: ' Fictional recipe ',
      recipeUrl: 'example.test/recipe',
      photo: null,
      pdf: null,
      ingredients: [{
        stockId: '',
        name: 'Rice',
        qty: 2
      }]
    });

    expect(id).toBe('fictional-recipe');

    expect(data.freezerMeals).toHaveLength(1);

    expect(data.freezerMeals[0]).toMatchObject({
      id,
      name: 'Fictional recipe',
      portions: 0,
      small: 0,
      recipeUrl: 'https://example.test/recipe',
      ingredients: [{
        stockId: '',
        name: 'Rice',
        qty: 2
      }]
    });

    expect(dependencies.logMove)
      .not.toHaveBeenCalled();

    expect(dependencies.fileDraftsRef.current.has('create-recipe'))
      .toBe(false);
  });
});

describe('ARCH-08: Freezer actions', () => {
  test('uses the dedicated v2 RPC for adding and taking exact sizes without a recipe operation', () => {
    const { freezer, data, dependencies } = setup({ supabase: {} });
    data.storageVersion = 2;
    data.freezerMeals.push({ id: 'existing', name: 'Fictional stew', portions: 2, small: 2 },
      { id: 'empty', name: 'Fictional soup', portions: 0, small: 0 });

    freezer.addMealPortion('existing', 'M');
    freezer.addMealPortion('empty', 'S');
    freezer.takeMeal('existing');
    expect(freezer.takeMeal('empty')).toBe(false);
    expect(freezer.addMealPortion('missing', 'S')).toBe(false);
    expect(freezer.addMealPortion('existing', 'XL')).toBe(false);

    expect(dependencies.runInventoryWorkflow.mock.calls).toEqual([
      ['adjust_normalized_freezer_portion', { mealId: 'existing', size: 'M', delta: 1 }],
      ['adjust_normalized_freezer_portion', { mealId: 'empty', size: 'S', delta: 1 }],
      ['adjust_normalized_freezer_portion', { mealId: 'existing', size: 'any', delta: -1 }]
    ]);
    expect(dependencies.adjustInventory).not.toHaveBeenCalled();
    expect(dependencies.update).not.toHaveBeenCalled();
  });

  test('uses atomic cloud adjustments for medium and small portions', () => {
    const { freezer, data, dependencies } = setup({
      supabase: {}
    });

    data.freezerMeals.push({
      id: 'meal-1',
      name: 'Fictional meal',
      portions: 5,
      small: 2
    });

    freezer.takeMeal('meal-1');
    freezer.takeMeal('meal-1', 'S');
    freezer.addMealPortion('meal-1', 'S');

    expect(dependencies.adjustInventory.mock.calls)
      .toEqual([
        ['meal-1', 'M', -1],
        ['meal-1', 'S', -1],
        ['meal-1', 'S', 1]
      ]);

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(data.freezerMeals[0].portions).toBe(5);
    expect(data.freezerMeals[0].small).toBe(2);
  });

  test('recooks through the existing atomic workflow and respects cancellation', () => {
    const { freezer, dependencies } = setup({
      supabase: {}
    });

    const meal = {
      id: 'meal-1',
      name: 'Fictional meal'
    };

    prompt.mockReturnValueOnce(null);

    freezer.recookMeal(meal);

    expect(dependencies.runInventoryWorkflow)
      .not.toHaveBeenCalled();

    prompt
      .mockReturnValueOnce('3')
      .mockReturnValueOnce('2');

    freezer.recookMeal(meal);

    expect(dependencies.runInventoryWorkflow)
      .toHaveBeenCalledExactlyOnceWith(
        'recook_meal',
        {
          mealId: 'meal-1',
          medium: 3,
          small: 2
        },
        dependencies.offerMissing
      );

    expect(dependencies.update)
      .not.toHaveBeenCalled();
  });
});

describe('v2 freezer batches', () => {
  const v2 = { storageVersion: 2, stock: [], products: [], freezerMeals: [] };
  test('uses the freezer batch RPC with one portion size and a stable operation ID', async () => {
    const { recipes, dependencies } = setup({ supabase: {}, dataRef: { current: v2 } });
    await recipes.addMeal({ preventDefault: vi.fn() });
    expect(dependencies.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
      'create_normalized_freezer_batch', { meal: expect.objectContaining({ id: 'fictional-meal', portions: 3, small: 0 }) },
      expect.any(Function), undefined, 'fictional-meal');
    expect(dependencies.update).not.toHaveBeenCalled();
  });

  test('clears only stored portions of a v2 batch and hides the action for an empty batch', () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    try {
      const fixture = { id: 'fixture', name: 'Frozen food', portions: 3, recipeText: 'Retain this recipe' };
      const { freezer, dependencies } = setup({ supabase: {}, dataRef: { current: v2 } });
      freezer.deleteMeal({ ...fixture, portions: 0 });
      expect(confirm).not.toHaveBeenCalled();
      freezer.deleteMeal(fixture);
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('3'));
      expect(dependencies.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
        'clear_normalized_freezer_batch', { id: fixture.id, expected: fixture });
      expect(dependencies.update).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  test('allows a v2 raw ingredient metadata edit without submitting editable physical quantities', async () => {
    const fixture = { id: 'fixture', name: 'Raw carrots', date: '2026-01-01', portions: 3, freezerItemType: 'ingredient' };
    const { recipes, dependencies } = setup({ supabase: {}, editing: { original: fixture },
      dataRef: { current: { ...v2, freezerMeals: [fixture] } } });
    await recipes.saveMeal(fixture.id, { ...fixture, name: 'Cut carrots', portions: 50, box: 'other', category: '' });
    expect(dependencies.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith('edit_normalized_freezer_ingredient', {
      id: fixture.id, expected: fixture,
      changes: { name: 'Cut carrots', date: fixture.date, category: '', freezerItemType: 'ingredient' }
    }, expect.any(Function));
  });
});
