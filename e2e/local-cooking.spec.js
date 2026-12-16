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
      id: 'e2e-cooking-beans', name: 'Fictional browser beans', location: 'Schrank 1',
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
  const expectedMessages = [
    ...(structured ? ['Wie viele Rezeptportionen'] : []),
    'Wie viele M-Portionen',
    'Wie viele S-Portionen'
  ].slice(0, answers.length);
  const received = [];
  const replies = [];
  const handle = dialog => {
    const index = received.length;
    received.push({ type: dialog.type(), message: dialog.message() });
    const answer = answers[index];
    // Unexpected prompts must also be closed so the test cannot hang.
    replies.push(answer == null ? dialog.dismiss() : dialog.accept(answer));
  };
  page.on('dialog', handle);
  try {
    await button(firstSlot(page), 'Gekocht').click();
    await expect.poll(() => received.length).toBe(answers.length);
    await Promise.all(replies);
    expect(received).toEqual(expectedMessages.map(message => ({
      type: 'prompt', message: expect.stringContaining(message)
    })));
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
  await editor.getByRole('combobox', { name: 'Vorratsprodukt 1', exact: true }).selectOption(stockId);
  await editor.getByRole('checkbox', { name: 'Zuordnung wiederverwenden 1', exact: true }).check();

  await saveAndChooseRecipe(page, structuredName);
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    expect.objectContaining({
      name: structuredName, portions: 0, small: 0, recipeServings: 4,
      recipeIngredients: [{ name: 'Browser rice', qty: 1000, unit: 'g', stockId, reuseMapping: true }]
    })
  ]);
  await button(firstSlot(page), 'Zutaten und Vorrat').click();
  await expect(firstSlot(page).getByText('Browser rice: 1000 g', { exact: true })).toBeVisible();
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
