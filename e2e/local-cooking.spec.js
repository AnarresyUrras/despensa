import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const stockId = 'e2e-cooking-rice';
const riceName = 'Fictional browser rice';
const structuredName = 'Fictional browser risotto';
const legacyName = 'Fictional browser casserole';
const requirementId = 'auto:' + stockId;
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
const button = (root, name) => root.getByRole('button', { name, exact: true });
const firstSlot = page => page.getByRole('article', { name: 'Kochen 1', exact: true });

const fixture = {
  stock: [
    {
      id: stockId, name: riceName, location: 'Schrank 1', unit: 'Packungen',
      closed: 3, opened: 1, min: 3, packSize: 500, packUnit: 'g',
      openedRemaining: 250, remainingEstimated: false
    },
    {
      id: 'e2e-cooking-beans', name: 'Fictional browser beans', location: 'Gefrierschrank',
      unit: 'Packungen', closed: 2, opened: 0, min: 0, packSize: 400, packUnit: 'g'
    }
  ],
  catalog: [], freezerMeals: [], freezerLayouts: [], freezerLog: [],
  shopping: [], plan: [], purchases: [], cooks: [], kitchenLayouts: []
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page)) !== null).toBe(true);
  // Only initial setup writes fixtures; subsequent reloads restore actual results.
  await page.evaluate(({ key, data }) => localStorage.setItem(key, JSON.stringify(data)),
    { key: demoKey, data: fixture });
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    expect.objectContaining({ id: stockId, closed: 3, opened: 1, openedRemaining: 250, ean: '', notes: '' }),
    expect.objectContaining({ id: 'e2e-cooking-beans', closed: 2, opened: 0, ean: '', notes: '' })
  ]);
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
});

async function openNewRecipe(page, name) {
  await button(firstSlot(page), 'Rezept wählen – Kochen 1').click();
  await button(page, 'Neues Rezept').click();
  await page.getByRole('textbox', { name: 'Name des Rezepts', exact: true }).fill(name);
}

async function saveAndChooseRecipe(page, name) {
  await button(page, 'Rezept speichern und wählen').click();
  await expect(firstSlot(page).getByText(name, { exact: true })).toBeVisible();
  await expect(button(firstSlot(page), 'Gekocht')).toBeVisible();
  await expect.poll(async () => (await readDemo(page)).cooks).toEqual([
    expect.objectContaining({ id: 'cook:1', slot: 1, name })
  ]);
}

async function finishCooking(page, answers, { structured = false } = {}) {
  const unexpected = [];
  const handle = async dialog => {
    unexpected.push(dialog.type());
    await dialog.dismiss();
  };
  page.on('dialog', handle);
  try {
    await button(firstSlot(page), 'Gekocht').click();
    const completion = page.getByRole('dialog', { name: 'Kochvorgang abschließen' });
    await expect(completion).toBeVisible();
    const fields = [
      ...(structured ? [completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ })] : []),
      completion.getByRole('spinbutton', { name: 'M-Portionen (normal)' }),
      completion.getByRole('spinbutton', { name: 'S-Portionen (klein)' })
    ];
    for (let index = 0; index < answers.length; index += 1) {
      if (answers[index] == null) {
        await button(completion, 'Abbrechen').click();
        await expect(completion).toBeHidden();
        expect(unexpected).toEqual([]);
        return;
      }
      await fields[index].fill(answers[index]);
    }
    const frozen = answers.slice(structured ? 1 : 0).reduce((sum, value) => sum + Number(value), 0);
    await button(completion, frozen === 0 ? 'Gekocht speichern' : 'Weiter').click();
    await expect(completion).toBeHidden();
    expect(unexpected).toEqual([]);
  } finally {
    page.off('dialog', handle);
  }
}

async function assertRestock(page, qty) {
  await expect.poll(async () => (await readDemo(page)).shopping).toEqual([
    expect.objectContaining({ id: requirementId, stockId, name: riceName, auto: true, done: false, qty })
  ]);
}

test('matches a structured ingredient, cancels cooking without writes, then deducts whole packages and freezes portions', async ({ page }) => {
  const initial = await readDemo(page);
  await openNewRecipe(page, structuredName);
  const editor = page.getByRole('region', { name: 'Kochrezept', exact: true });
  await editor.getByRole('spinbutton', { name: 'Rezept ergibt (Portionen)', exact: true }).fill('4');
  await button(editor, 'Rezeptzutat hinzufügen').click();
  await editor.getByRole('textbox', { name: 'Rezeptzutat 1', exact: true }).fill('Browser rice');
  await editor.getByRole('textbox', { name: 'Menge der Rezeptzutat 1', exact: true }).fill('1000');
  await editor.getByRole('textbox', { name: 'Einheit der Rezeptzutat 1', exact: true }).fill('g');
  await expect(editor.getByText('Vorschlag: ' + riceName, { exact: true })).toBeVisible();
  const accept = editor.getByRole('checkbox', { name: 'Vorschlag für Zutat 1 übernehmen: ' + riceName, exact: true });
  await expect(accept).not.toBeChecked();
  await accept.click();
  await expect(editor.getByRole('combobox', { name: 'Vorratsprodukt 1', exact: true })).toHaveValue(stockId);
  await expect(editor.getByRole('checkbox', { name: 'Zuordnung wiederverwenden 1', exact: true })).toBeChecked();

  await saveAndChooseRecipe(page, structuredName);
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    expect.objectContaining({
      name: structuredName, portions: 0, small: 0, recipeServings: 4,
      recipeIngredients: [{ name: 'Browser rice', qty: 1000, unit: 'g', stockId, reuseMapping: true }]
    })
  ]);
  await button(firstSlot(page), 'Zutaten und Vorrat').click();
  await expect(firstSlot(page).getByText('Rezept: 1000 g', { exact: true })).toBeVisible();
  await expect(firstSlot(page).getByText('Vorrat: 1750 g', { exact: true })).toBeVisible();
  await expect(firstSlot(page).getByText('Ausreichend', { exact: true })).toBeVisible();
  const planned = await readDemo(page);
  expect(planned.cooks[0].mealId).toBe(planned.freezerMeals[0].id);
  expect(planned.stock).toEqual(initial.stock);
  expect(planned.freezerLog).toEqual([]);
  expect(planned.shopping).toEqual([]);

  // Cancel after confirming the cooked yield and medium freezer portions.
  await finishCooking(page, ['4', '2', null], { structured: true });
  expect(await readDemo(page)).toEqual(planned);
  await expect(button(firstSlot(page), 'Gekocht')).toBeVisible();

  await finishCooking(page, ['4', '2', '1'], { structured: true });
  await expect.poll(async () => (await readDemo(page)).cooks).toEqual([]);
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    { ...planned.stock[0], closed: 1 }, planned.stock[1]
  ]);
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    expect.objectContaining({ ...planned.freezerMeals[0], date: expect.any(String), portions: 3, small: 1 })
  ]);
  await assertRestock(page, 1);
  const completed = await readDemo(page);
  expect(completed.freezerLog).toHaveLength(2);
  expect(completed.freezerLog).toEqual(expect.arrayContaining([
    expect.objectContaining({ scope: 'stock', type: 'out', name: riceName, qty: 2, count: 1 }),
    expect.objectContaining({ scope: 'freezer', type: 'in', name: structuredName, qty: 3, count: 1 })
  ]));
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
  await assertRestock(page, 1);
  const restored = await readDemo(page);
  expect(restored.stock).toEqual(completed.stock);
  expect(restored.freezerMeals).toEqual(completed.freezerMeals);
  expect(restored.freezerLog).toEqual(completed.freezerLog);
  expect(restored.cooks).toEqual([]);
  expect(restored.purchases).toEqual([]);
  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Gefrierschrank').click();
  await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill(structuredName);
  await expect(button(page, 'Details: ' + structuredName)).toBeVisible();
  await expect(page.getByText('2× M · 1× S', { exact: true })).toBeVisible();
});

test('imports a legacy ingredient, removes and reselects the plan, then cooks without freezing portions', async ({ page }) => {
  const initial = await readDemo(page);
  await openNewRecipe(page, legacyName);
  await page.getByText('Zutatenliste einfügen (z. B. aus Chefkoch kopiert)', { exact: true }).click();
  await page.getByPlaceholder('200 g Linsen\n2 Zwiebeln\n1 EL Öl').fill('200 g ' + riceName);
  await button(page, 'Zutaten übernehmen').click();
  await expect(page.getByRole('combobox')).toHaveValue(stockId);
  await page.getByTitle('Menge', { exact: true }).fill('2');
  await saveAndChooseRecipe(page, legacyName);
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    expect.objectContaining({
      name: legacyName, portions: 0,
      ingredients: [{ stockId, name: riceName, qty: 2 }]
    })
  ]);
  await assertRestock(page, 1);
  const planned = await readDemo(page);
  expect(planned.stock).toEqual(initial.stock);
  expect(planned.freezerLog).toEqual([]);

  await button(firstSlot(page), 'Entfernen – Kochen 1').click();
  await expect.poll(async () => (await readDemo(page)).cooks).toEqual([]);
  await expect.poll(async () => (await readDemo(page)).shopping).toEqual([]);
  expect((await readDemo(page)).freezerMeals).toEqual(planned.freezerMeals);
  expect((await readDemo(page)).stock).toEqual(initial.stock);

  await button(firstSlot(page), 'Rezept wählen – Kochen 1').click();
  await page.getByRole('button', { name: /^Fictional browser casserole/ }).click();
  await expect(button(firstSlot(page), 'Gekocht')).toBeVisible();
  await assertRestock(page, 1);

  await finishCooking(page, ['0', '0']);
  await expect.poll(async () => (await readDemo(page)).cooks).toEqual([]);
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    { ...initial.stock[0], closed: 2, opened: 0, openedRemaining: null, remainingEstimated: false },
    initial.stock[1]
  ]);
  await expect.poll(async () => (await readDemo(page)).freezerLog).toEqual([
    expect.objectContaining({ scope: 'stock', type: 'out', name: riceName, qty: 2, count: 1 })
  ]);
  await assertRestock(page, 1);
  const completed = await readDemo(page);
  expect(completed.freezerMeals).toEqual(planned.freezerMeals);
  expect(completed.shopping[0].note).toBe('Mindestbestand');

  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
  await assertRestock(page, 1);
  const restored = await readDemo(page);
  expect(restored.stock).toEqual(completed.stock);
  expect(restored.freezerMeals).toEqual(completed.freezerMeals);
  expect(restored.freezerLog).toEqual(completed.freezerLog);
  expect(restored.cooks).toEqual([]);
  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Einkaufsliste').click();
  await expect(button(page, riceName + ' abhaken')).toBeVisible();
  await expect(page.getByText('Mindestbestand', { exact: true })).toBeVisible();
});

test('keeps planned portions through Cooking Mode and stores the actual yield in the chosen compartment', async ({ page }) => {
  const name = 'Fictional browser batch';
  const mealId = 'e2e-cooking-batch';
  const originalBox = 'freezer-box:e2e-large';
  const targetBox = 'freezer-box:e2e-small';
  const data = {
    ...fixture,
    freezerMeals: [{
      id: mealId, name, date: '2026-01-01', portions: 2, small: 0,
      location: 'Large freezer', box: originalBox, recipeServings: 4,
      recipeIngredients: [{ name: riceName, qty: 1000, unit: 'g', stockId }],
      recipeSteps: ['Wash rice', 'Cook rice']
    }],
    freezerLayouts: [
      { id: 'freezer-layout:e2e-large', name: 'Large freezer', preferred: true,
        levels: 1, rows: 1, columns: 1,
        compartments: [{ id: originalBox, name: 'Storage', level: 0, row: 0, column: 0 }] },
      { id: 'freezer-layout:e2e-small', name: 'Small freezer', initialFreezing: true,
        levels: 1, rows: 1, columns: 1,
        compartments: [{ id: targetBox, name: 'Freezing', level: 0, row: 0, column: 0 }] }
    ],
    cooks: [{ id: 'cook:1', slot: 1, mealId, instanceId: 'e2e-cooking-instance', name }]
  };
  // Seed the existing recipe and freezer configuration before starting the user journey.
  await page.evaluate(({ key, data }) => localStorage.setItem(key, JSON.stringify(data)), { key: demoKey, data });
  await page.reload();
  await expect(firstSlot(page).getByText(name, { exact: true })).toBeVisible();
  const before = await readDemo(page);
  const unexpectedDialogs = [];
  page.on('dialog', async dialog => {
    unexpectedDialogs.push(dialog.type());
    await dialog.dismiss();
  });

  const start = () => button(firstSlot(page), 'Kochmodus starten').click();
  const mode = page.getByRole('main', { name: 'Kochmodus', exact: true });
  const ingredients = mode.getByRole('region', { name: 'Zutaten', exact: true });
  const portions = mode.getByLabel('Portionen', { exact: true });
  const ingredientTab = button(mode, 'Zutaten');
  const stepsTab = button(mode, 'Zubereitung');
  const showIngredients = async () => {
    if (await ingredientTab.isVisible()) await ingredientTab.click();
  };
  const showSteps = async () => {
    if (await stepsTab.isVisible()) await stepsTab.click();
  };

  await start();
  await showIngredients();
  await expect(portions).toHaveText('4');
  await expect(ingredients.getByText('1000 g', { exact: true })).toBeVisible();
  await button(mode, 'Portion reduzieren').click();
  await button(mode, 'Portion reduzieren').click();
  await expect(portions).toHaveText('2');
  await expect(ingredients.getByText('500 g', { exact: true })).toBeVisible();
  await showSteps();
  await expect(portions).toHaveText('2');
  await button(mode, 'Kochmodus verlassen').click();
  await start();
  await expect(portions).toHaveText('2');
  await showIngredients();
  await expect(ingredients.getByText('500 g', { exact: true })).toBeVisible();
  await ingredients.getByRole('checkbox', { name: /Fictional browser rice/ }).check();
  await showSteps();

  await expect(mode.getByText('Schritt 1 von 2', { exact: true })).toBeVisible();
  await expect(button(mode, 'Gekocht')).toHaveCount(0);
  await button(mode, 'Weiter').click();
  await expect(mode.getByText('Schritt 2 von 2', { exact: true })).toBeVisible();
  await button(mode,'Timer').click();
  await mode.getByLabel('Name',{exact:true}).fill('Fixture simmer');
  await mode.getByLabel('Minuten',{exact:true}).fill('25');
  await button(mode,'Timer hinzufügen').click();
  await page.reload();
  await expect(mode.getByText('Schritt 2 von 2',{exact:true})).toBeVisible();
  await expect(portions).toHaveText('2');
  await expect(mode.getByRole('group',{name:'Fixture simmer',exact:true}).getByRole('timer')).toHaveText(/^(24:[0-5][0-9]|25:00)$/);
  await showIngredients();
  await expect(ingredients.getByRole('checkbox',{name:/Fictional browser rice/})).toBeChecked();
  await showSteps();
  expect(await readDemo(page)).toEqual(before);
  const completion = page.getByRole('dialog', { name: 'Kochvorgang abschließen' });
  const total = completion.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ });
  const destination = page.getByRole('dialog', { name: 'Gefrierschrank auswählen' });

  await button(mode, 'Gekocht').click();
  await expect(total).toHaveValue('2');
  await button(completion, 'Abbrechen').click();
  await expect(completion).toBeHidden();
  await expect(mode.getByText('Schritt 2 von 2', { exact: true })).toBeVisible();
  expect(await readDemo(page)).toEqual(before);

  const enterYield = async () => {
    await button(mode, 'Gekocht').click();
    await expect(total).toHaveValue('2');
    await total.fill('4');
    await completion.getByRole('spinbutton', { name: 'M-Portionen (normal)' }).fill('1');
    await completion.getByRole('spinbutton', { name: 'S-Portionen (klein)' }).fill('1');
    await button(completion, 'Weiter').click();
    await expect(destination).toBeVisible();
  };

  await enterYield();
  await expect(button(destination, 'Small freezer')).toHaveAttribute('aria-pressed', 'true');
  await button(destination, 'Fach auswählen: Freezing').click();
  await button(destination, 'Abbrechen').click();
  await expect(destination).toBeHidden();
  await expect(mode.getByText('Schritt 2 von 2', { exact: true })).toBeVisible();
  await expect(portions).toHaveText('2');
  await showIngredients();
  await expect(ingredients.getByRole('checkbox', { name: /Fictional browser rice/ })).toBeChecked();
  await showSteps();
  expect(await readDemo(page)).toEqual(before);

  await enterYield();
  const confirm = button(destination, 'Einfrieren bestätigen');
  await expect(confirm).toBeDisabled();
  await button(destination, 'Large freezer').click();
  await button(destination, 'Fach auswählen: Storage').click();
  await expect(confirm).toBeEnabled();
  await button(destination, 'Small freezer').click();
  await expect(confirm).toBeDisabled();
  await button(destination, 'Fach auswählen: Freezing').click();
  await confirm.click();
  await expect(mode).toBeHidden();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
  await expect.poll(async () => (await readDemo(page)).cooks).toEqual([]);

  // The actual four portions require two whole packages, not the one planned package.
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    { ...before.stock[0], closed: 1 }, before.stock[1]
  ]);
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    expect.objectContaining({
      id: mealId, portions: 4, small: 1, recipeServings: 4,
      recipeIngredients: before.freezerMeals[0].recipeIngredients,
      portionLocations: [
        { location: 'Large freezer', box: originalBox, medium: 2, small: 0 },
        { location: 'Small freezer', box: targetBox, medium: 1, small: 1 }
      ]
    })
  ]);
  const completed = await readDemo(page);
  expect(completed.freezerLog).toHaveLength(2);
  expect(completed.freezerLog).toEqual(expect.arrayContaining([
    expect.objectContaining({ scope: 'stock', type: 'out', name: riceName, qty: 2 }),
    expect.objectContaining({ scope: 'freezer', type: 'in', name, location: 'Small freezer', qty: 2 })
  ]));
  await page.reload();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
  await expect.poll(() => readDemo(page)).toEqual(completed);
  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Gefrierschrank').click();
  await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill(name);
  await expect(page.getByText('1× M · 1× S', { exact: true })).toBeVisible();
  expect(unexpectedDialogs).toEqual([]);
});

test('finds and assigns a freezer product to a differently named missing ingredient and retains it on reload', async ({ page }) => {
  const name = 'Fictional browser ingredient link';
  const ingredientName = 'Risotto grain or equivalent';
  await openNewRecipe(page, name);
  const editor = page.getByRole('region', { name: 'Kochrezept', exact: true });
  await button(editor, 'Rezeptzutat hinzufügen').click();
  await editor.getByRole('textbox', { name: 'Rezeptzutat 1', exact: true }).fill(ingredientName);
  await editor.getByRole('textbox', { name: 'Menge der Rezeptzutat 1', exact: true }).fill('500');
  await editor.getByRole('textbox', { name: 'Einheit der Rezeptzutat 1', exact: true }).fill('g');
  await saveAndChooseRecipe(page, name);
  const before = await readDemo(page);
  await button(firstSlot(page), 'Zutaten und Vorrat').click();
  await button(page, `Aus Vorrat auswählen: ${ingredientName} – ${name}`).click();
  const hits = page.getByRole('group', { name: 'Passende Produkte', exact: true });
  await expect(page.getByRole('combobox', { name: 'Vorratsprodukt', exact: true })).toHaveCount(0);
  await expect(button(page, 'Für dieses Rezept verwenden')).toBeDisabled();
  await page.getByRole('searchbox', { name: 'Vorrat und TK durchsuchen', exact: true }).fill('TK beans');
  await expect(hits.getByRole('radio', { name: /browser rice/ })).toHaveCount(0);
  const hit = hits.getByRole('radio', { name: /browser beans.*Gefrierschrank/ });
  await expect(hit).toBeVisible();
  await hit.check();
  await expect(hit).toBeChecked();
  expect((await readDemo(page)).freezerMeals[0].recipeIngredients[0]).not.toHaveProperty('stockId');
  await button(page, 'Für dieses Rezept verwenden').click();
  await expect(firstSlot(page).getByText('Alle Zutaten vorhanden', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page)).freezerMeals[0].recipeIngredients).toEqual([
    { name: ingredientName, qty: 500, unit: 'g', stockId: 'e2e-cooking-beans' }
  ]);
  const after = await readDemo(page);
  expect(after.stock).toEqual(before.stock);
  expect(after.shopping).toEqual(before.shopping);
  expect(after.freezerLog).toEqual(before.freezerLog);
  await page.reload();
  await expect(firstSlot(page).getByText('Alle Zutaten vorhanden', { exact: true })).toBeVisible();
  await button(firstSlot(page), 'Zutaten und Vorrat').click();
  await expect(firstSlot(page).getByText('Vorrat: 800 g', { exact: true })).toBeVisible();
});

test('splits an ingredient between pantry and freezer, then confirms both deductions exactly once', async ({ page }) => {
  const name = 'Fictional browser split';
  const ingredient = 'Gemüsemischung aus dem Vorrat und dem Gefrierschrank';
  await openNewRecipe(page, name);
  const editor = page.getByRole('region', { name: 'Kochrezept', exact: true });
  await button(editor, 'Rezeptzutat hinzufügen').click();
  await editor.getByRole('textbox', { name: 'Rezeptzutat 1', exact: true }).fill(ingredient);
  await editor.getByRole('textbox', { name: 'Menge der Rezeptzutat 1', exact: true }).fill('900');
  await editor.getByRole('textbox', { name: 'Einheit der Rezeptzutat 1', exact: true }).fill('g');
  await saveAndChooseRecipe(page, name);
  const before = await readDemo(page);
  const slot = firstSlot(page);
  await button(slot, 'Zutaten und Vorrat').click();
  await button(slot, `Aus Vorrat auswählen: ${ingredient} – ${name}`).click();
  const search = slot.getByRole('searchbox');
  await expect(search).toHaveValue(ingredient);
  await search.fill('rice');
  await button(slot, 'Vorrat').click();
  await slot.getByRole('radio', { name: /browser rice/ }).check();
  await slot.getByRole('textbox', { name: 'Menge (g)' }).fill('500');
  await button(slot, 'Menge übernehmen').click();
  await expect(slot.getByText('Noch offen: 400 g')).toBeVisible();
  await button(slot, 'TK').click();
  await slot.getByRole('radio', { name: /browser beans/ }).check();
  await expect(slot.getByText('Noch offen: 0 g')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await button(slot, 'Für dieses Rezept verwenden').click();
  await expect(slot.getByText('Alle Zutaten vorhanden')).toBeVisible();
  await finishCooking(page, [null]);
  expect((await readDemo(page)).stock).toEqual(before.stock);
  await finishCooking(page, ['0', '0']);
  await expect.poll(async () => (await readDemo(page)).cooks).toEqual([]);
  await page.reload();
  await expect(button(firstSlot(page), 'Rezept wählen – Kochen 1')).toBeVisible();
  expect((await readDemo(page)).stock.map(item => item.closed)).toEqual([2, 1]);
});

test('orders recipe editor choices and ingredient lookup alphabetically before limiting results', async ({page})=>{
  const initial=await readDemo(page);
  const variants=['Zeta','Alpha 10','Beta','Alpha 2'].map((name,index)=>({
    ...initial.stock[0],id:'e2e-order-'+index,name,min:0
  }));
  const seeded={...initial,stock:[...initial.stock,...variants]};
  await page.evaluate(({key,data})=>localStorage.setItem(key,JSON.stringify(data)),{key:demoKey,data:seeded});
  await page.reload();
  await openNewRecipe(page,'Fictional order recipe');
  const editor=page.getByRole('region',{name:'Kochrezept',exact:true});
  await button(editor,'Rezeptzutat hinzufügen').click();
  await editor.getByRole('textbox',{name:'Rezeptzutat 1',exact:true}).fill('Different ingredient');
  await editor.getByRole('textbox',{name:'Menge der Rezeptzutat 1',exact:true}).fill('500');
  await editor.getByRole('textbox',{name:'Einheit der Rezeptzutat 1',exact:true}).fill('g');
  const choices=editor.getByRole('combobox',{name:'Vorratsprodukt 1',exact:true});
  expect(await choices.locator('option').evaluateAll(options=>options.map(option=>option.value))).toEqual([
    '',variants[3].id,variants[1].id,variants[2].id,'e2e-cooking-beans',stockId,variants[0].id
  ]);
  await expect(choices).toHaveValue('');
  await saveAndChooseRecipe(page,'Fictional order recipe');
  const before=await readDemo(page);
  const slot=firstSlot(page);
  await button(slot,'Zutaten und Vorrat').click();
  await button(slot,'Aus Vorrat auswählen: Different ingredient – Fictional order recipe').click();
  await slot.getByRole('searchbox').fill('');
  await button(slot,'Vorrat').click();
  const radios=slot.getByRole('group',{name:'Vorrat',exact:true}).getByRole('radio');
  const ids=()=>radios.evaluateAll(elements=>elements.map(element=>element.value));
  expect(await ids()).toEqual([variants[3].id,variants[1].id,variants[2].id,stockId]);
  await button(slot,'Weitere Treffer anzeigen (1)').click();
  expect(await ids()).toEqual([variants[3].id,variants[1].id,variants[2].id,stockId,variants[0].id]);
  await radios.last().check();
  await button(slot,'Für dieses Rezept verwenden').click();
  await expect(slot.getByText('Alle Zutaten vorhanden')).toBeVisible();
  expect((await readDemo(page)).freezerMeals[0].recipeIngredients[0]).toMatchObject({name:'Different ingredient',qty:500,unit:'g',stockId:variants[0].id});
  expect((await readDemo(page)).stock).toEqual(before.stock);
  expect((await readDemo(page)).freezerLog).toEqual(before.freezerLog);
});
