import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const recipeContent = recipes => recipes.map(({ shoppingIntents: _shoppingIntents, ...meal }) => ({
  ...meal, ...(meal.recipeIngredients ? {recipeIngredients:meal.recipeIngredients.map(({shoppingIngredientId: _id,...ingredient})=>ingredient)} : {})
}));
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
  const before = await rows(households, 'meal', mealId);
  await button(page, 'Bestand').click();
  await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill(recipeName);
  const card = page.locator('[data-freezer-meal-id="' + mealId + '"]');
  await expect(card).toBeVisible();
  await expect(card.locator('time')).toHaveAttribute('datetime', before[0].date);
  await button(card, 'Details: ' + recipeName).click();
  await expect(card).not.toContainText('Cook the fixture ingredient.');
  await button(card, 'Rezept öffnen').click();
  const detail = page.getByRole('article', { name: 'Rezeptdetails' });
  await expect(detail.getByRole('heading', { name: recipeName })).toBeVisible();
  await expect(detail).toContainText('Cook the fixture ingredient.');
  expect(await rows(households, 'meal', mealId)).toEqual(before);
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
  expect(recipeContent(await rows(households,'meal',mealId))).toEqual(recipeContent(recipeBefore));
  await page.reload();
  await nav(page, 'Einkaufsliste');
  await expect(button(page, ingredient + ' Aktionen')).toHaveCount(0);
});

// A small, genuine PDF text stream: the browser's PDF.js worker must read it,
// rather than accepting a fabricated extraction result or an empty attachment.
function recipePdf(lines) {
  const stream = 'BT /F1 14 Tf 50 750 Td ' + lines.map((line, index) =>
    (index ? '0 -25 Td ' : '') + '(' + line.replace(/[\\()]/g, '\\$&') + ') Tj').join('\n') + ' ET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + 'endstream'
  ];
  let doc = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, obj] of objects.entries()) {
    offsets.push(Buffer.byteLength(doc));
    doc += (index + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  }
  const xref = Buffer.byteLength(doc);
  return Buffer.from(doc + 'xref\n0 6\n0000000000 65535 f \n' +
    offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

test('imports real PDF text, reviews ingredient mapping, uses cooking steps and timer, then cooks without freezing', async ({ page, ownerHousehold: households }) => {
  test.setTimeout(120000);
  const title = 'Fixture PDF risotto', ingredient = 'Fixture PDF rice';
  const locationOp = randomUUID();
  await rpc(households, 'manage_normalized_pantry_location', { mode: 'create', name: 'Fixture PDF shelf' }, locationOp);
  const stock = await rpc(households, 'create_normalized_manual_stock', {
    name: ingredient, ean: '', locationId: 'loc-' + locationOp, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 500, packUnit: 'g', closed: 3, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const pdf = recipePdf(['Recipe: ' + title, 'Servings: 4', 'Ingredients', '1000 g ' + ingredient,
    'Instructions', '1. Wash rice.', '2. Cook rice.']);
  await signIn(page, households.a);
  await button(firstSlot(page), 'Rezept wählen – Kochen 1').click();
  await button(page, 'Neues Rezept').click();
  await page.getByLabel('PDF (optional)', { exact: true }).setInputFiles({ name: 'fixture-actual-recipe.pdf', mimeType: 'application/pdf', buffer: pdf });
  const accept = button(page, 'Erkannte Rezeptdaten übernehmen');
  await expect(accept).toBeVisible({ timeout: 30000 });
  await expect(button(page, 'Rezept speichern und wählen')).toBeDisabled();
  await accept.click();
  await expect(page.getByLabel('Name des Rezepts', { exact: true })).toHaveValue(title);
  await expect(page.getByLabel('Rezept ergibt (Portionen)', { exact: true })).toHaveValue('4');
  await expect(page.getByLabel('Rezeptzutat 1', { exact: true })).toHaveValue(ingredient);
  await expect(page.getByLabel('Menge der Rezeptzutat 1', { exact: true })).toHaveValue('1000');
  await expect(page.getByRole('combobox', { name: 'Vorratsprodukt 1', exact: true })).toHaveValue(stock.stockId);
  await expect(page.getByRole('checkbox', { name: 'Zuordnung wiederverwenden 1', exact: true })).toBeChecked();
  await expect(page.getByLabel('Schritt 1', { exact: true })).toHaveValue('Wash rice.');
  await page.getByLabel('Schritt 2', { exact: true }).fill('Cook and serve rice.');
  await button(page, 'Rezept speichern und wählen').click();
  await expect(firstSlot(page).getByText(title, { exact: true })).toBeVisible({ timeout: 25000 });
  await persisted(async () => (await rows(households, 'meal')).find(row => row.name === title)).toMatchObject({
    recipeServings: 4, portions: 0, recipeSteps: ['Wash rice.', 'Cook and serve rice.'],
    recipeIngredients: [expect.objectContaining({ name: ingredient, qty: 1000, reuseMapping: true })]
  });
  const [recipe] = (await rows(households, 'meal')).filter(row => row.name === title);
  expect(recipe.pdfPath).toBeTruthy();
  await button(firstSlot(page), 'Kochmodus starten').click();
  const mode = page.getByRole('main', { name: 'Kochmodus', exact: true });
  const ingredientTab = button(mode, 'Zutaten'), stepsTab = button(mode, 'Zubereitung');
  if (await ingredientTab.isVisible()) await ingredientTab.click();
  const ingredients = mode.getByRole('region', { name: 'Zutaten', exact: true });
  await ingredients.getByRole('checkbox', { name: new RegExp(ingredient) }).check();
  if (await stepsTab.isVisible()) await stepsTab.click();
  await expect(mode.getByText('Schritt 1 von 2', { exact: true })).toBeVisible();
  await expect(mode.getByText('Wash rice.', { exact: true })).toBeVisible();
  await button(mode, 'Timer').click();
  await mode.getByLabel('Name', { exact: true }).fill('Fixture timer');
  await mode.getByLabel('Minuten', { exact: true }).fill('1');
  await button(mode, 'Timer hinzufügen').click();
  const timer = mode.getByRole('group', { name: 'Fixture timer', exact: true });
  await button(timer, 'Fixture timer: Pause').click();
  await expect(button(timer, 'Fixture timer: Start')).toBeVisible();
  const paused = await timer.getByRole('timer').textContent();
  await button(timer, 'Fixture timer: Start').click();
  await expect.poll(() => timer.getByRole('timer').textContent()).not.toBe(paused);
  await button(mode, 'Weiter').click();
  await expect(mode.getByText('Schritt 2 von 2', { exact: true })).toBeVisible();
  await expect(mode.getByText('Cook and serve rice.', { exact: true })).toBeVisible();
  // A phone can discard the entire page while locked. Reload with the actual
  // authenticated household, then verify the timer still uses its deadline.
  const beforeReload = await timer.getByRole('timer').textContent();
  await page.reload();
  await expect(mode.getByText('Schritt 2 von 2', { exact: true })).toBeVisible({timeout:20000});
  await expect(mode.getByText('Cook and serve rice.', { exact: true })).toBeVisible();
  await expect(timer).toBeVisible();
  const seconds = value => String(value).split(':').reduce((total,part)=>total*60+Number(part),0);
  expect(seconds(await timer.getByRole('timer').textContent())).toBeLessThanOrEqual(seconds(beforeReload));
  expect(seconds(await timer.getByRole('timer').textContent())).toBeGreaterThan(0);
  if (await ingredientTab.isVisible()) await ingredientTab.click();
  await expect(ingredients.getByRole('checkbox', { name: new RegExp(ingredient) })).toBeChecked();
  if (await stepsTab.isVisible()) await stepsTab.click();
  expect(await rows(households,'cook','cook:1')).toHaveLength(1);
  expect(await rows(households,'stock',stock.stockId)).toEqual([expect.objectContaining({closed:3,opened:0})]);
  await button(mode, 'Gekocht').click();
  const completion = page.getByRole('dialog', { name: 'Kochvorgang abschließen' });
  await expect(completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ })).toHaveValue('4');
  await completion.getByRole('spinbutton', { name: /Anzahl zum Einfrieren/ }).fill('0');
  await button(completion, 'Gekocht speichern').click();
  await expect(mode).toBeHidden();
  await persisted(() => rows(households, 'cook', 'cook:1')).toEqual([]);
  await persisted(() => rows(households, 'stock', stock.stockId)).toEqual([expect.objectContaining({ closed: 1, opened: 0 })]);
  await persisted(() => rows(households, 'meal', recipe.id)).toEqual([expect.objectContaining({ portions: 0, small: 0, pdfPath: recipe.pdfPath })]);
  expect((await rows(households, 'log')).filter(row => row.scope === 'freezer')).toEqual([]);
  await page.reload();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
});

test('completes only unassigned exact recipe matches and preserves existing links and stock', async ({page, ownerHousehold: households}) => {
  const title = 'Fixture complete ingredient links', pantryName = 'Fixture exact salt';
  const locationOp = randomUUID();
  await rpc(households, 'manage_normalized_pantry_location', {mode:'create',name:'Fixture salt shelf'}, locationOp);
  const stock = await rpc(households,'create_normalized_manual_stock',{
    name:pantryName,ean:'',locationId:'loc-'+locationOp,freezerLayoutId:null,freezerBoxId:null,
    stockUnit:'packages',packSize:500,packUnit:'g',closed:3,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''
  });
  const mealId = randomUUID();
  const original = [
    {name:pantryName,qty:5,unit:'g'},
    {name:'Fixture one-off substitute',qty:10,unit:'g',stockId:stock.stockId,productId:stock.productId},
    {name:'salt',qty:2,unit:'g'},
    {name:'Fixture exact',qty:3,unit:'g'},
    {name:'Manually chosen seasoning',qty:4,unit:'g'}
  ];
  await rpc(households,'mutate_normalized_recipe',{id:mealId,expected:null,changes:{name:title,ingredients:[],
    recipeServings:4,recipeIngredients:original,recipeSteps:['Mix.']}},mealId);
  const before = await Promise.all(['stock','shopping','cook','plan'].map(kind=>rows(households,kind)));
  await signIn(page,households.a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:title}).click();
  await button(page,'Rezept bearbeiten').click();
  const controls = [1,2,3,4,5].map(i=>page.getByRole('combobox',{name:'Vorratsprodukt '+i,exact:true}));
  const assignment = (index,name) => button(page,'Zuordnung für Zutat '+index+': '+name);
  await expect(page.getByRole('region',{name:'Zutaten zuordnen',exact:true})).toBeVisible();
  for (const control of controls) await expect(control).toHaveCount(0);
  const filter = page.getByRole('checkbox',{name:'Nur offene Zuordnungen',exact:true});
  await expect(filter).not.toBeChecked();
  await filter.check();
  await expect(assignment(2,'Fixture one-off substitute')).toHaveCount(0);
  await filter.uncheck();
  await button(page,'Eindeutige Zuordnungen ergänzen').click();
  await assignment(1,pantryName).click();
  await expect(controls[0]).toHaveValue(stock.stockId);
  await expect(page.getByRole('checkbox',{name:'Zuordnung wiederverwenden 1',exact:true})).toBeChecked();
  await assignment(2,'Fixture one-off substitute').click();
  await expect(controls[0]).toHaveCount(0);
  await expect(controls[1]).toHaveValue(stock.stockId);
  await expect(page.getByRole('checkbox',{name:'Zuordnung wiederverwenden 2',exact:true})).not.toBeChecked();
  await assignment(3,'salt').click();
  await expect(controls[2]).toHaveValue('');
  const accept = page.getByRole('checkbox',{name:'Vorschlag für Zutat 4 übernehmen: '+pantryName,exact:true});
  await expect(accept).not.toBeChecked();
  await accept.click();
  await expect(controls[2]).toHaveCount(0);
  await expect(controls[3]).toHaveValue(stock.stockId);
  await expect(page.getByRole('checkbox',{name:'Zuordnung wiederverwenden 4',exact:true})).toBeChecked();
  await assignment(5,'Manually chosen seasoning').click();
  await expect(controls[3]).toHaveCount(0);
  await page.getByRole('searchbox',{name:'Vorrat durchsuchen',exact:true}).fill('Fixture salt shelf');
  const hits = page.getByRole('group',{name:'Suchergebnisse',exact:true});
  await hits.getByRole('button',{name:new RegExp(pantryName)}).click();
  await expect(controls[4]).toHaveValue(stock.stockId);
  await expect(page.getByRole('checkbox',{name:'Zuordnung wiederverwenden 5',exact:true})).toBeChecked();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Accepting changes only the draft; the database is unchanged until save.
  await persisted(async()=> (await rows(households,'meal',mealId))[0]?.recipeIngredients).toEqual(original);
  await button(page,'Speichern').click();
  const expected = [{...original[0],stockId:stock.stockId,productId:stock.productId,reuseMapping:true},original[1],original[2],
    {...original[3],stockId:stock.stockId,productId:stock.productId,reuseMapping:true},
    {...original[4],stockId:stock.stockId,productId:stock.productId,reuseMapping:true}];
  await persisted(async()=> (await rows(households,'meal',mealId))[0]?.recipeIngredients).toEqual(expected);
  await page.reload();await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:title}).click();await button(page,'Rezept bearbeiten').click();
  await assignment(1,pantryName).click();
  await expect(controls[0]).toHaveValue(stock.stockId);
  await assignment(3,'salt').click();
  await expect(controls[2]).toHaveValue('');
  await assignment(4,'Fixture exact').click();
  await expect(controls[3]).toHaveValue(stock.stockId);
  await expect(page.getByRole('checkbox',{name:'Zuordnung wiederverwenden 4',exact:true})).toBeChecked();
  await assignment(5,'Manually chosen seasoning').click();
  await expect(controls[4]).toHaveValue(stock.stockId);
  expect(await Promise.all(['stock','shopping','cook','plan'].map(kind=>rows(households,kind)))).toEqual(before);
});
