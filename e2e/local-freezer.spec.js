import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const freezerName = 'Fictional browser freezer';
const mealName = 'Fictional browser soup';
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
const button = (root, name) => root.getByRole('button', { name, exact: true });
const boxRegion = (page, name, portions) =>
  page.getByRole('region', { name: `${name}, ${portions} Portionen`, exact: true });
const mealTile = (region, portions, medium, small) =>
  button(region, `${mealName} zuordnen / verschieben, ${portions} Portionen (${medium} M, ${small} S)`);

async function openFreezer(page, view = 'Bestand') {
  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Gefrierschrank').click();
  await button(page, view).click();
  await expect(page.getByRole('heading', { name: 'Gefrierbestand' })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page)) !== null).toBe(true);
  // Seed an empty, fictional household once; reloads must not reset mutations.
  await page.evaluate(key => {
    localStorage.setItem(key, JSON.stringify({
      stock: [], freezerMeals: [], freezerLayouts: [], freezerLog: [],
      catalog: [], shopping: [], plan: [], purchases: [], cooks: [], kitchenLayouts: []
    }));
  }, demoKey);
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page))?.freezerMeals).toEqual([]);
});

async function createFreezer(page) {
  await openFreezer(page, 'Lagerorte');
  await button(page, 'Gefrierschrank hinzufügen').click();
  await page.getByRole('textbox', { name: 'Name des Gefrierschranks', exact: true }).fill(freezerName);
  await button(page, 'Spalten erhöhen').click();
  await button(page, 'Speichern').click();
  await expect.poll(async () => (await readDemo(page)).freezerLayouts).toEqual([
    expect.objectContaining({
      name: freezerName, levels: 1, rows: 1, columns: 2,
      compartments: [
        expect.objectContaining({ name: 'Box 1', level: 0, row: 0, column: 0 }),
        expect.objectContaining({ name: 'Box 2', level: 0, row: 0, column: 1 })
      ]
    })
  ]);
  await expect(boxRegion(page, 'Box 1', 0)).toBeVisible();
  await expect(boxRegion(page, 'Box 2', 0)).toBeVisible();
  return (await readDemo(page)).freezerLayouts[0];
}

async function createMeal(page, layout) {
  await button(page, 'Bestand').click();
  await button(page, 'Zubereitung erfassen').click();
  await page.getByRole('textbox', { name: 'Name des Gerichts', exact: true }).fill(mealName);
  await page.getByRole('spinbutton', { name: 'Portionen M (normal)', exact: true }).fill('2');
  await page.getByRole('spinbutton', { name: 'Portionen S (klein)', exact: true }).fill('1');
  await button(page, 'Box auswählen: Box 1').click();
  await button(page, 'Gericht speichern').click();
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    expect.objectContaining({
      name: mealName, portions: 3, small: 1, location: freezerName,
      box: layout.compartments[0].id
    })
  ]);
  await expect.poll(async () => (await readDemo(page)).freezerLog).toEqual([
    expect.objectContaining({ scope: 'freezer', name: mealName, type: 'in', qty: 3, count: 1 })
  ]);
  await expect(button(page, 'Zubereitung erfassen')).toBeVisible();
  return (await readDemo(page)).freezerMeals[0];
}

test('creates a mapped cooked meal, consumes one medium portion and restores the result after reload', async ({ page }) => {
  const layout = await createFreezer(page);
  const meal = await createMeal(page, layout);

  // The real search expands matching inventory groups on desktop and mobile.
  await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill(mealName);
  await button(page, `Details: ${mealName}`).click();
  await expect(page.getByText('2× M · 1× S', { exact: true })).toBeVisible();
  await button(page, '1 M entnehmen').click();
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([
    { ...meal, portions: 2 }
  ]);
  await expect.poll(async () => (await readDemo(page)).freezerLog).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ scope: 'freezer', name: mealName, type: 'in', qty: 3, count: 1 }),
      expect.objectContaining({ scope: 'freezer', name: mealName, type: 'out', qty: 1, count: 1 })
    ])
  );
  expect((await readDemo(page)).freezerLog).toHaveLength(2);
  await expect(page.getByText('1× M · 1× S', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await openFreezer(page, 'Lagerorte');
  await expect(mealTile(boxRegion(page, 'Box 1', 2), 2, 1, 1)).toBeVisible();
  await expect(boxRegion(page, 'Box 2', 0)).toBeVisible();
  const after = await readDemo(page);
  expect(after.freezerMeals).toEqual([{ ...meal, portions: 2 }]);
  expect(after.freezerLayouts).toEqual([layout]);
  expect(after.freezerLog).toHaveLength(2);
});

test('cancels a freezer transfer without writes, then moves only the selected portions', async ({ page }) => {
  const layout = await createFreezer(page);
  const meal = await createMeal(page, layout);
  const before = await readDemo(page);
  await button(page, 'Lagerorte').click();

  async function prepareTransfer() {
    await mealTile(boxRegion(page, 'Box 1', 3), 3, 2, 1).click();
    const form = page.getByRole('form', { name: 'Gericht verschieben' });
    await button(form, 'S-Portionen verringern').click();
    await button(form, 'Box auswählen: Box 2').click();
    await expect(button(form, 'Speichern')).toBeEnabled();
    await expect(form.getByText('1 Portionen verbleiben · 2 Portionen verschieben', { exact: true })).toBeVisible();
    return form;
  }

  const draft = await prepareTransfer();
  expect(await readDemo(page)).toEqual(before);
  await button(draft, 'Abbrechen').click();
  await expect(draft).toHaveCount(0);
  await expect(mealTile(boxRegion(page, 'Box 1', 3), 3, 2, 1)).toBeVisible();
  await expect(boxRegion(page, 'Box 2', 0)).toBeVisible();
  expect(await readDemo(page)).toEqual(before);

  const confirmed = await prepareTransfer();
  await button(confirmed, 'Speichern').click();
  const expectedMeal = {
    ...meal,
    portionLocations: [
      { location: freezerName, box: layout.compartments[0].id, medium: 0, small: 1 },
      { location: freezerName, box: layout.compartments[1].id, medium: 2, small: 0 }
    ]
  };
  await expect.poll(async () => (await readDemo(page)).freezerMeals).toEqual([expectedMeal]);
  await expect(confirmed).toHaveCount(0);
  await expect(mealTile(boxRegion(page, 'Box 1', 1), 1, 0, 1)).toBeVisible();
  await expect(mealTile(boxRegion(page, 'Box 2', 2), 2, 2, 0)).toBeVisible();
  expect((await readDemo(page)).freezerLog).toEqual(before.freezerLog);

  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await openFreezer(page, 'Lagerorte');
  await expect(mealTile(boxRegion(page, 'Box 1', 1), 1, 0, 1)).toBeVisible();
  await expect(mealTile(boxRegion(page, 'Box 2', 2), 2, 2, 0)).toBeVisible();
  expect((await readDemo(page)).freezerMeals).toEqual([expectedMeal]);
  expect((await readDemo(page)).freezerLog).toEqual(before.freezerLog);
});

test('places a measured pantry ingredient in the freezer map without counting it as a cooked portion', async ({ page }) => {
  const layout = await createFreezer(page);
  await button(page.getByRole('navigation', { name: 'Hauptnavigation' }), 'Vorrat').click();
  await button(page, 'Manuell hinzufügen').click();
  const form = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  await form.getByRole('textbox', { name: 'Produkt', exact: true }).fill('Fictional frozen peas');
  await form.getByRole('combobox', { name: 'Lagerort', exact: true }).selectOption({ label: 'Tiefkühlfach (TK)' });
  await button(form, 'Box auswählen: Box 2').click();
  await form.getByRole('spinbutton', { name: 'Füllmenge', exact: true }).fill('700');
  await form.getByRole('combobox', { name: 'Füllmengeneinheit', exact: true }).selectOption('g');
  await button(form, 'Im Bestand speichern').click();
  await expect.poll(async () => (await readDemo(page)).stock).toEqual([
    expect.objectContaining({ name: 'Fictional frozen peas', freezerBoxId: layout.compartments[1].id,
      packSize: 700, packUnit: 'g', closed: 1 })
  ]);
  await page.reload();
  await openFreezer(page);
  const inventory = page.getByRole('group', { name: `Bestand – ${freezerName}`, exact: true });
  await expect(inventory.getByText('Fictional frozen peas', { exact: true })).toBeVisible();
  await expect(inventory.getByText('Zutat · 700 g · Box 2', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Gericht oder Zutat suchen…', exact: true }).fill('frozen peas');
  await expect(inventory.getByText('Fictional frozen peas', { exact: true })).toBeVisible();
  await button(page, 'Lagerorte').click();
  await expect(boxRegion(page, 'Box 2', 0).getByText('Fictional frozen peas', { exact: true })).toBeVisible();
  await expect(boxRegion(page, 'Box 2', 0).getByText('Zutat · 700 g', { exact: true })).toBeVisible();
  await expect(page.getByText('0 Portionen fertiger Gerichte', { exact: true })).toBeVisible();
  expect((await readDemo(page)).freezerMeals).toEqual([]);
});
