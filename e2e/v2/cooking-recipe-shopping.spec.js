import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const persisted = read => expect.poll(read, { timeout: 15000 });
const firstSlot = page => page.getByRole('article', { name: 'Kochen 1', exact: true });

async function rpc({ a, shared }, action, payload, operationId = randomUUID()) {
  const { data, error } = await a.client.rpc(action, {
    p_household_id: shared.id, p_operation_id: operationId, p_payload: payload
  });
  expect(error, action).toBeNull();
  return data;
}

async function rows({ a, shared }, kind, id) {
  let query = a.client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind', kind);
  if (id) query = query.eq('id', id);
  const { data, error } = await query;
  expect(error).toBeNull();
  return data.map(row => row.data);
}

async function cookingPrerequisites(households, { closed, recipeName, ingredient }) {
  const locationOp = randomUUID();
  await rpc(households, 'manage_normalized_pantry_location', { mode: 'create', name: 'Fixture cooking shelf' }, locationOp);
  const stock = await rpc(households, 'create_normalized_manual_stock', {
    name: ingredient, ean: '', locationId: 'loc-' + locationOp, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const mealId = randomUUID();
  await rpc(households, 'mutate_normalized_recipe', {
    id: mealId, expected: null, changes: { name: recipeName,
      ingredients: [], recipeServings: 4, recipeSteps: ['Cook the fixture ingredient.'],
      recipeIngredients: [{ name: ingredient, qty: 1000, unit: 'g', productId: stock.productId, stockId: stock.stockId }]
    }
  }, mealId);
  await rpc(households, 'set_normalized_cooking_slot', { slot: 1, mealId, expected: null });
  return { mealId, stockId: stock.stockId };
}

test('Gekocht deducts whole packages, freezes the chosen count and persists both after reload', async ({ page, ownerHousehold: households }) => {
  const recipeName = 'Fixture cooked risotto', ingredient = 'Fixture cooking rice';
  const { mealId, stockId } = await cookingPrerequisites(households, { closed: 3, recipeName, ingredient });
  const freezerOp = randomUUID(), freezerId = 'freezer-layout:' + freezerOp, boxId = 'freezer-box:' + freezerOp;
  await rpc(households, 'mutate_normalized_freezer_layout', {
    id: freezerId, expectedLayouts: await rows(households, 'freezer_layout'),
    next: { id: freezerId, name: 'Fixture cooked freezer', levels: 1, rows: 1, columns: 1,
      compartments: [{ id: boxId, name: 'Fixture batch box', level: 0, row: 0, column: 0 }] }
  });

  await signIn(page, households.a);
  await expect(firstSlot(page).getByText(recipeName, { exact: true })).toBeVisible();
  await button(firstSlot(page), 'Gekocht').click();
  const completion = page.getByRole('dialog', { name: 'Kochvorgang abschließen' });
  await completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }).fill('4');
  await completion.getByRole('spinbutton', { name: /Anzahl zum Einfrieren/ }).fill('2');
  await button(completion, 'Weiter').click();
  const destination = page.getByRole('dialog', { name: 'Gefrierschrank auswählen' });
  await button(destination, 'Fach auswählen: Fixture batch box').click();
  await button(destination, 'Einfrieren bestätigen').click();

  await persisted(() => rows(households, 'cook', 'cook:1')).toEqual([]);
  await persisted(() => rows(households, 'stock', stockId)).toEqual([expect.objectContaining({ closed: 1, opened: 0 })]);
  await persisted(() => rows(households, 'meal', mealId)).toEqual([expect.objectContaining({
    name: recipeName, portions: 2, small: 0, box: boxId, location: 'Fixture cooked freezer'
  })]);
  await persisted(() => rows(households, 'log')).toEqual(expect.arrayContaining([
    expect.objectContaining({ scope: 'stock', name: ingredient, type: 'out', qty: 2 }),
    expect.objectContaining({ scope: 'freezer', name: recipeName, type: 'in', qty: 2 })
  ]));
  await page.reload();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
  await nav(page, 'Gefrierschrank');
  await button(page, 'Lagerorte').click();
  await expect(page.getByRole('region', { name: 'Fixture batch box, 2 Portionen', exact: true })
    .getByRole('button', { name: /Fixture cooked risotto/ })).toBeVisible();
});

test('ingredient shortage added from the recipe can be removed without touching the recipe or stock', async ({ page, ownerHousehold: households }) => {
  const recipeName = 'Fixture shortage recipe', ingredient = 'Fixture shortage rice';
  const { mealId, stockId } = await cookingPrerequisites(households, { closed: 1, recipeName, ingredient });
  const stockBefore = await rows(households, 'stock', stockId);
  const recipeBefore = await rows(households, 'meal', mealId);
  const suggestions = async () => (await rows(households, 'shopping')).filter(row => row.name === ingredient);

  await signIn(page, households.a);
  await expect(firstSlot(page).getByText(recipeName, { exact: true })).toBeVisible();
  await button(firstSlot(page), 'Zutaten und Vorrat').click();
  await button(firstSlot(page), 'Zur Einkaufsliste (1)').click();
  await persisted(suggestions).toEqual([expect.objectContaining({ name: ingredient, done: false })]);
  await nav(page, 'Einkaufsliste');
  await button(page, ingredient + ' Aktionen').click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, ingredient + ' entfernen').click();
  await persisted(suggestions).toEqual([]);
  expect(await rows(households, 'stock', stockId)).toEqual(stockBefore);
  expect(await rows(households, 'meal', mealId)).toEqual(recipeBefore);
  await page.reload();
  await nav(page, 'Einkaufsliste');
  await expect(button(page, ingredient + ' Aktionen')).toHaveCount(0);
});
