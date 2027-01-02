import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { createRecipeActions } from '../../src/features/recipes/recipeActions.js';
import { inventoryEditPayload } from '../../src/services/inventoryWorkflows.js';

const legacy = { id: 'fictional-meal', name: 'Soup', date: '2026-01-01', portions: 4, small: 1,
  location: 'Freezer', box: '', category: '', recipeText: 'Keep notes', recipeUrl: '',
  photoPath: 'fixture/photo', pdfPath: 'fixture/pdf', ingredients: [{ stockId: 'rice', name: 'Rice', qty: 2 }] };
const metadata = { recipeServings: 6, recipeSteps: ['Chop', 'Cook'],
  recipeIngredients: [{ name: 'Tomatoes', qty: 500, unit: 'g' }, { name: 'Salt', qty: null, unit: '' }] };
const draft = { ...metadata, recipeServings: '6', recipeIngredients: [
  { name: 'Tomatoes', qty: '500', unit: 'g' }, { name: 'Salt', qty: '', unit: '' }
] };

function setup(original = legacy, current = original) {
  const data = { freezerMeals: [structuredClone(current)], stock: [] };
  const requests = [], messages = [], writes = [];
  const dependencies = {
    supabase: {}, dataRef: { current: data }, editing: { original: structuredClone(original) },
    beginFileAction: () => ({}), getFileDraft: () => ({ id: 'new-recipe' }),
    currentFileAction: () => true, finishFileAction: () => {}, fileDraftsRef: { current: new Map() },
    editIngredients: original.ingredients, formRetry: () => ({}), setMessage: message => messages.push(message),
    setEditing: () => {}, offerMissing: () => {},
    runInventoryWorkflow: async (action, payload) => { requests.push({ action, payload }); return true; },
    update: async mutate => { const next = structuredClone(data); mutate(next); writes.push(next); return true; },
    mealForm: { ...original, portions: '3', portionsS: '1', recipeDetails: draft }, mealIngredients: original.ingredients
  };
  const save = recipeDetails => createRecipeActions(dependencies).saveMeal(original.id,
    { ...original, portionsM: 3, portionsS: 1, recipeDetails });
  return { data, dependencies, requests, messages, writes, save };
}

describe('RECIPE-02: cloud recipe persistence', () => {
  test('legacy metadata is compared against null/empty values, not inventory quantities', () => {
    const result = inventoryEditPayload('meal', legacy, metadata);
    assert.deepEqual(result.expected, { portions: 4, small: 1, recipeServings: null, recipeSteps: [], recipeIngredients: [] });
    assert.deepEqual(result.changes, metadata);
  });

  test('clears explicit servings and preserves an already unknown serving count', () => {
    const result = inventoryEditPayload('meal', { ...legacy, ...metadata }, { recipeServings: null });
    assert.deepEqual(result.changes, { recipeServings: null });
    assert.equal(result.expected.recipeServings, 6);
    assert.deepEqual(inventoryEditPayload('meal', { ...legacy, recipeServings: null }, { recipeServings: null }).changes, {});
    assert.deepEqual(inventoryEditPayload('meal', legacy, { recipeServings: null }).changes, {});
  });

  test('sends only recipe metadata through the existing guarded edit workflow', async () => {
    const { save, requests, writes, data, messages } = setup();
    await save(draft);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].action, 'edit_inventory_item');
    assert.deepEqual(requests[0].payload.changes, metadata);
    assert.deepEqual(data.freezerMeals[0], legacy);
    assert.equal(writes.length, 0);
    assert.deepEqual(messages, []);
  });

  test('uses the editor snapshot rather than overwriting newly added remote metadata', async () => {
    const { save, requests } = setup(legacy, { ...legacy, ...metadata });
    await save({ recipeServings: '', recipeSteps: [], recipeIngredients: [] });
    assert.deepEqual(requests[0].payload.changes, {});
  });

  test('rejects invalid metadata before any cloud write', async () => {
    const { save, requests, writes, messages } = setup();
    await save({ ...draft, recipeServings: '0' });
    assert.equal(requests.length, 0);
    assert.equal(writes.length, 0);
    assert.match(messages[0], /Rezeptportionen/);
  });

  test('creates an uncooked recipe with structured data and zero physical portions', async () => {
    const { dependencies, requests, writes } = setup();
    const id = await createRecipeActions(dependencies).createRecipe({ name: 'New soup', recipeUrl: '', ingredients: [], recipeDetails: draft });
    assert.equal(id, 'new-recipe');
    assert.equal(requests.length, 0);
    const meal = writes[0].freezerMeals.at(-1);
    assert.deepEqual({ ...metadata }, Object.fromEntries(Object.keys(metadata).map(key => [key, meal[key]])));
    assert.equal(meal.portions, 0);
    assert.equal(meal.small, 0);
    assert.deepEqual(meal.ingredients, []);
  });

  test('preserves extracted recipe text and both attachments on explicit creation', async () => {
    const { dependencies, writes } = setup();
    const photo = {}, pdf = {};
    dependencies.prepareFiles = async () => ({ photoPath: 'fixture/new-photo', pdfPath: 'fixture/new-pdf' });
    await createRecipeActions(dependencies).createRecipe({ name: 'Imported soup', recipeUrl: '', photo, pdf, ingredients: [],
      recipeDetails: draft, recipeText: 'Original extracted source' });
    const meal = writes[0].freezerMeals.at(-1);
    assert.equal(meal.recipeText, 'Original extracted source');
    assert.equal(meal.photoPath, 'fixture/new-photo');
    assert.equal(meal.pdfPath, 'fixture/new-pdf');
    assert.deepEqual(meal.ingredients, []);
    assert.equal(meal.portions, 0);
  });

  test('passes culinary metadata to cooked-meal creation without changing inventory counts', async () => {
    const { dependencies, requests, writes } = setup();
    await createRecipeActions(dependencies).addMeal({ preventDefault() {} });
    assert.equal(requests[0].action, 'create_cooked_meal');
    const meal = requests[0].payload.meal;
    assert.deepEqual(meal.recipeIngredients, metadata.recipeIngredients);
    assert.deepEqual(meal.ingredients, legacy.ingredients);
    assert.equal(meal.portions, 4);
    assert.equal(writes.length, 0);
  });
});

describe('RECIPE-04 normalized recipe library', () => {
  function normalizedSetup(meal) {
    const result = setup(meal);
    result.data.storageVersion = 2;
    result.data.products = [{ id: 'product:rice', name: 'Rice', ean: '123' }];
    result.dependencies.runInventoryWorkflow = async (action, payload, onSaved) => {
      result.requests.push({ action, payload });
      onSaved?.();
      return true;
    };
    return result;
  }

  test('creates zero-portion recipe via metadata RPC and never consumes stock', async () => {
    const { dependencies, requests, writes } = normalizedSetup(legacy);
    dependencies.getFileDraft = () => ({ id: '12345678-1234-1234-1234-123456789abc' });
    const id = await createRecipeActions(dependencies).createRecipe({
      name: 'New soup', category: 'Suppe', ingredients: [], recipeUrl: '', recipeDetails: draft
    });
    assert.equal(id, '12345678-1234-1234-1234-123456789abc');
    assert.equal(requests[0].action, 'mutate_normalized_recipe');
    assert.equal(requests[0].payload.expected, null);
    assert.equal(requests[0].payload.changes.category, 'Suppe');
    assert.ok(!('portions' in requests[0].payload.changes));
    assert.deepEqual(writes, []);
  });

  test('retains a product-only ingredient when saving metadata on a recipe with frozen portions', async () => {
    const recipe = { ...legacy, ingredients: [{ productId: 'product:rice', name: 'Rice', qty: 2 }] };
    const { dependencies, requests, writes } = normalizedSetup(recipe);
    const success = await createRecipeActions(dependencies).saveLibraryRecipe(recipe, {
      ...recipe, name: 'Renamed', ingredients: structuredClone(recipe.ingredients), recipeDetails: draft
    });
    assert.equal(success, true);
    assert.equal(requests[0].action, 'mutate_normalized_recipe');
    assert.deepEqual(requests[0].payload.changes.ingredients, recipe.ingredients);
    assert.deepEqual(requests[0].payload.expected, recipe);
    for (const field of ['portions', 'small', 'box', 'location', 'date']) assert.ok(!(field in requests[0].payload.changes));
    assert.deepEqual(writes, []);
  });

  test('only requests deletion for a zero-portion recipe without plan dependencies', async () => {
    const recipe = { ...legacy, portions: 0, small: 0 };
    const { dependencies, data, requests } = normalizedSetup(recipe);
    data.cooks = [{ mealId: recipe.id }];
    assert.equal(await createRecipeActions(dependencies).deleteLibraryRecipe(recipe), false);
    assert.equal(requests.length, 0);
    data.cooks = [];
    assert.equal(await createRecipeActions(dependencies).deleteLibraryRecipe(recipe), true);
    assert.deepEqual(requests[0], { action: 'mutate_normalized_recipe', payload: { id: recipe.id, expected: recipe, changes: null } });
  });
});

describe('BUG-414: stale normalized recipe save after rejected queue discard',()=>{
  const recipe={...legacy,ingredients:[],recipeIngredients:[{name:'Vollkornbaguette',qty:150,unit:'g'}],recipeServings:2,recipeSteps:['Serve']};
  const form={...recipe,recipeDetails:{recipeServings:'2',recipeSteps:['Serve'],recipeIngredients:[{name:'Vollkornbaguette',qty:'1',unit:'Stk'}]}};
  function staleSetup(){
    const result=setup(recipe,{...recipe,recipeText:'Changed elsewhere'});
    result.data.storageVersion=2;
    result.data.products=[];
    result.dependencies.runInventoryWorkflow=async(action,payload,onSaved)=>{
      result.requests.push({action,payload});
      onSaved?.();
      return true;
    };
    return result;
  }

  test('retains the editor draft and prevents resubmitting its stale expected snapshot after discard/refresh',async()=>{
    const {dependencies,requests,messages,data,writes}=staleSetup();
    const actions=createRecipeActions(dependencies);
    const original=structuredClone(recipe),draftCopy=structuredClone(form);
    assert.equal(await actions.saveLibraryRecipe(original,form),false);
    assert.equal(await actions.saveLibraryRecipe(original,form),false);
    assert.deepEqual(requests,[]);
    assert.deepEqual(writes,[]);
    assert.match(messages.at(-1),/Öffne das Rezept erneut/i);
    assert.deepEqual(form,draftCopy);
    assert.deepEqual(original,recipe);
    assert.equal(data.freezerMeals[0].recipeText,'Changed elsewhere');
    // Explicitly reopen the current row and reapply the user's intended unit.
    const fresh=structuredClone(data.freezerMeals[0]);
    assert.equal(await actions.saveLibraryRecipe(fresh,{...form,recipeText:fresh.recipeText}),true);
    assert.equal(requests.length,1);
    assert.deepEqual(requests[0].payload.expected,fresh);
    assert.deepEqual(requests[0].payload.changes.recipeIngredients,[{name:'Vollkornbaguette',qty:1,unit:'Stk'}]);
    assert.equal(requests[0].payload.changes.recipeText,'Changed elsewhere');
  });

  test('a remote change during attachment preparation also prevents a queued stale mutation',async()=>{
    const {dependencies,requests,data,messages}=staleSetup();
    data.freezerMeals=[structuredClone(recipe)];
    dependencies.prepareFiles=async()=>{
      data.freezerMeals[0].recipeText='Changed while preparing file';
      return {photoPath:'fixture/new-photo',pdfPath:'fixture/pdf'};
    };
    assert.equal(await createRecipeActions(dependencies).saveLibraryRecipe(recipe,{...form,photo:{}}),false);
    assert.deepEqual(requests,[]);
    assert.match(messages.at(-1),/Öffne das Rezept erneut/i);
  });
});
