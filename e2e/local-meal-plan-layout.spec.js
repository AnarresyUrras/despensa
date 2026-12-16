import { test, expect } from './local-fixtures.js';

const demoKey = 'vorratsmanager:v2:demo';
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
const planner = page => page.getByRole('region', { name: 'Essensplan', exact: true });
const editButton = row => row.getByRole('button', { name: /^Ändern –/ });
const removeButton = row => row.getByRole('button', { name: /^Entfernen –/ });
const plannedRows = page => planner(page).locator('.plan-card').filter({ has: page.getByRole('button', { name: /^Ändern –/ }) });

async function openFixture(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo(page)) !== null).toBe(true);
  await page.evaluate(key => {
    const date = offset => {
      const day = new Date();
      day.setDate(day.getDate() + offset);
      return new Date(day.getTime() - day.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    };
    const freezerMeals = [
      { id: 'e2e-meal-plan-lentils', name: 'Linsen', date: date(-1), portions: 8, small: 0, location: 'Großer Gefrierschrank' },
      { id: 'e2e-meal-plan-long', name: 'Fictional vegetable casserole with mushrooms and potatoes', date: date(-1), portions: 8, small: 0, location: 'Großer Gefrierschrank' }
    ];
    const plan = freezerMeals.map((meal, index) => ({
      id: `plan:${date(index)}`, date: date(index), mealId: meal.id, mealName: meal.name, portions: 2, done: false
    }));
    localStorage.setItem(key, JSON.stringify({ stock: [], catalog: [], freezerMeals, freezerLayouts: [], freezerLog: [],
      shopping: [], plan, purchases: [], cooks: [], kitchenLayouts: [] }));
  }, demoKey);
  await page.reload();
  await expect(planner(page)).toBeVisible();
  await expect(plannedRows(page)).toHaveCount(2);
}

for (const width of [393, 320]) {
  test(`mobile meal plan keeps accessible actions beside recipe details at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-mobile', 'Mobile viewport contract');
    await page.setViewportSize({ width, height: 852 });
    await openFixture(page);
    const rows = plannedRows(page);
    await expect(rows.first().getByText('Heute', { exact: true })).toBeVisible();
    await expect(rows.first().getByText('Linsen', { exact: true })).toBeVisible();
    await expect(rows.nth(1).getByText('Fictional vegetable casserole with mushrooms and potatoes', { exact: true })).toBeVisible();
    for (const row of await rows.all()) {
      const entry = await row.locator('.dashboard-plan-entry').boundingBox();
      const date = await row.locator('.plan-head').boundingBox();
      const edit = await editButton(row).boundingBox();
      const remove = await removeButton(row).boundingBox();
      const card = await row.boundingBox();
      expect(date.x + date.width).toBeLessThanOrEqual(entry.x + 1);
      expect(entry.x + entry.width).toBeLessThanOrEqual(edit.x + 1);
      expect(edit.y).toBeLessThan(entry.y + entry.height);
      expect(edit.y + edit.height).toBeGreaterThan(entry.y);
      expect(remove.x).toBeGreaterThanOrEqual(edit.x + edit.width - 1);
      expect(Math.abs(edit.y - remove.y)).toBeLessThanOrEqual(1);
      for (const action of [edit, remove]) {
        expect(action.width).toBeGreaterThanOrEqual(44);
        expect(action.height).toBeGreaterThanOrEqual(44);
        expect(action.x + action.width).toBeLessThanOrEqual(card.x + card.width + 1);
      }
      await expect(row.getByText('2 Portionen', { exact: true })).toBeVisible();
      await expect(row.getByText('Ändern', { exact: true })).toBeHidden();
    }
    if (width === 393) expect((await rows.first().boundingBox()).height).toBeLessThanOrEqual(95);
    expect(await planner(page).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const before = await readDemo(page);
    await editButton(rows.first()).click();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(plannedRows(page)).toHaveCount(2);
    expect((await readDemo(page)).plan).toEqual(before.plan);
    await removeButton(rows.first()).click();
    await expect.poll(async () => (await readDemo(page)).plan).toHaveLength(1);
    expect((await readDemo(page)).freezerMeals).toEqual(before.freezerMeals);
    await expect(planner(page).getByRole('button', { name: /^Essen planen –/ })).toHaveCount(1);
    page.once('dialog', dialog => dialog.accept());
    await planner(page).getByRole('button', { name: 'Vorschlag für nächsten freien Tag' }).click();
    await expect.poll(async () => (await readDemo(page)).plan).toHaveLength(2);
    expect((await readDemo(page)).freezerMeals).toEqual(before.freezerMeals);
  });
}

test('desktop meal plan retains the labeled edit action', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Desktop viewport contract');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFixture(page);
  const row = plannedRows(page).first();
  await expect(row.getByText('Ändern', { exact: true })).toBeVisible();
  await expect(editButton(row)).toBeEnabled();
  await expect(removeButton(row)).toBeEnabled();
});
