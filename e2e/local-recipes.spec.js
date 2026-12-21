import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const fixture = {
  stock: [], catalog: [], freezerLayouts: [], freezerLog: [], shopping: [], plan: [], purchases: [], cooks: [], kitchenLayouts: [],
  freezerMeals: [
    { id: 'm1', name: 'Fictional soup', category: 'Suppe', portions: 0, small: 0, date: '2026-01-01',
      recipeServings: 4, recipeIngredients: [{ name: 'Carrot', qty: 100, unit: 'g' }], recipeSteps: ['Cook carrots'] },
    { id: 'm2', name: 'Fictional ingredient', freezerItemType: 'ingredient', portions: 2, small: 0, date: '2026-01-01' }
  ]
};
const read = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const navigate = page => page.getByRole('button', { name: 'Rezepte', exact: true }).click();

test('recipes are reachable, responsive, and saved independently of freezer stock', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(({ key, fixture }) => localStorage.setItem(key, JSON.stringify(fixture)), { key, fixture });
  await page.reload();
  const mobile = testInfo.project.name.includes('mobile');
  if (mobile) await page.setViewportSize({ width: 320, height: 720 });
  await navigate(page);
  await expect(page.getByRole('heading', { name: 'Rezepte', exact: true })).toBeVisible();
  const before = await read(page);
  await expect(page.getByRole('button', { name: /Fictional ingredient/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Fictional soup/ }).click();
  await expect(page.getByText('Cook carrots')).toBeVisible();
  await expect(page.getByText('100 g')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await read(page)).toEqual(before);
  if (mobile) await page.getByRole('button', { name: 'Alle Rezepte' }).click();
  await page.getByRole('button', { name: 'Neues Rezept', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name des Rezepts', exact: true }).fill('Fictional pasta');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect.poll(async () => (await read(page)).freezerMeals.find(meal => meal.name === 'Fictional pasta')?.portions).toBe(0);
  expect((await read(page)).stock).toEqual(before.stock);
  expect((await read(page)).freezerLog).toEqual(before.freezerLog);
  await page.reload();
  await navigate(page);
  await expect(page.getByRole('button', { name: /Fictional pasta/ })).toBeVisible();
});
