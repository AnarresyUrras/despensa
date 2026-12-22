import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const poll = read => expect.poll(read, { timeout: 20000 });

test('allocates pantry and freezer packages to one ingredient, then atomically consumes both on cooking', async ({ page, pairedHousehold: households }) => {
  test.setTimeout(150000);
  const { a, b, shared } = households;
  async function rpc(action, payload, id = randomUUID()) {
    const { data, error } = await a.client.rpc(action, { p_household_id: shared.id, p_operation_id: id, p_payload: payload });
    expect(error, action).toBeNull();
    return data;
  }
  async function rows(kind, id, client = a.client) {
    let query = client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind', kind);
    if (id) query = query.eq('id', id);
    const { data, error } = await query;
    expect(error).toBeNull();
    return data.map(row => row.data);
  }
  const pantry = (await rows('location')).find(row => row.type === 'cabinet');
  const layoutId = 'freezer-layout:' + randomUUID(), boxId = 'freezer-box:' + randomUUID();
  await rpc('mutate_normalized_freezer_layout', {
    id: layoutId, expectedLayouts: await rows('freezer_layout'),
    next: { id: layoutId, name: 'Fixture split freezer', levels: 1, rows: 1, columns: 1,
      compartments: [{ id: boxId, name: 'Fixture split box', level: 0, row: 0, column: 0 }] }
  });
  const base = { ean: '', stockUnit: 'packages', packUnit: 'g', closed: 1, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: '' };
  const corn = await rpc('create_normalized_manual_stock', { ...base, name: 'Fixture corn', packSize: 300,
    locationId: pantry.id, freezerLayoutId: null, freezerBoxId: null });
  const beans = await rpc('create_normalized_manual_stock', { ...base, name: 'Fixture beans', packSize: 500,
    locationId: null, freezerLayoutId: layoutId, freezerBoxId: boxId });
  const mealId = randomUUID(), name = 'Fixture split recipe';
  await rpc('mutate_normalized_recipe', { id: mealId, expected: null, changes: {
    name, ingredients: [], recipeServings: 2, recipeSteps: ['Mix and cook.'],
    recipeIngredients: [{ name: 'Fixture vegetables', qty: 800, unit: 'g' }]
  } }, mealId);
  await rpc('set_normalized_cooking_slot', { slot: 1, mealId, expected: null });
  await signIn(page, a);
  const slot = page.getByRole('article', { name: 'Kochen 1', exact: true });
  await button(slot, 'Zutaten und Vorrat').click();
  await slot.getByRole('button', { name: /Aus Vorrat auswählen/ }).click();
  const search = slot.getByRole('searchbox');
  await expect(search).toHaveValue('Fixture vegetables');
  await search.fill('');
  const sources = slot.getByRole('group', { name: 'Vorrat und TK durchsuchen' });
  await button(sources, 'Vorrat').click();
  await slot.getByRole('radio', { name: /Fixture corn/ }).check();
  await expect(slot.getByRole('textbox', { name: 'Menge (g)' })).toHaveValue('300');
  await button(slot, 'Menge übernehmen').click();
  await button(sources, 'TK').click();
  await slot.getByRole('radio', { name: /Fixture beans/ }).check();
  await button(slot, 'Für dieses Rezept verwenden').click();
  const ingredients = [
    expect.objectContaining({ name: 'Fixture vegetables', qty: 300, unit: 'g', stockId: corn.stockId, productId: corn.productId }),
    expect.objectContaining({ name: 'Fixture vegetables', qty: 500, unit: 'g', stockId: beans.stockId, productId: beans.productId })
  ];
  await poll(() => rows('meal', mealId, b.client)).toEqual([expect.objectContaining({ recipeIngredients: ingredients })]);
  for (const stockId of [corn.stockId, beans.stockId]) expect(await rows('stock', stockId)).toEqual([expect.objectContaining({ closed: 1 })]);
  await page.reload();
  await expect(slot.getByText(name, { exact: true })).toBeVisible();
  await button(slot, 'Gekocht').click();
  const completion = page.getByRole('dialog', { name: 'Kochvorgang abschließen' });
  await button(completion, 'Abbrechen').click();
  for (const stockId of [corn.stockId, beans.stockId]) expect(await rows('stock', stockId)).toEqual([expect.objectContaining({ closed: 1 })]);
  await button(slot, 'Gekocht').click();
  await completion.getByRole('spinbutton', { name: /Anzahl zum Einfrieren/ }).fill('0');
  await button(completion, 'Gekocht speichern').click();
  await poll(() => rows('cook', 'cook:1')).toEqual([]);
  for (const stockId of [corn.stockId, beans.stockId]) await poll(() => rows('stock', stockId, b.client)).toEqual([expect.objectContaining({ closed: 0 })]);
  await page.reload();
  await nav(page, 'Vorrat');
  expect(await rows('meal', mealId)).toEqual([expect.objectContaining({ recipeIngredients: ingredients })]);
});
