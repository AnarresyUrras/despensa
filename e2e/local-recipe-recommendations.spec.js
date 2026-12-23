import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const fixture = { stock: [{ id: 's1', name: 'Fictional rice', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Packungen', packSize: 500, packUnit: 'g' }],
  freezerMeals: [{ id: 'r1', name: 'Fictional risotto', date: '2026-01-01', portions: 0, small: 0, category: 'Vegetarisch', recipeServings: 2,
    recipeIngredients: [{ name: 'Fictional rice', qty: 300, unit: 'g' }], recipeSteps: ['Cook the rice.'] }],
  shopping: [], cooks: [], catalog: [], plan: [], freezerLog: [] };
const read = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const button = (root, name) => root.getByRole('button', { name, exact: true });

test('recommendation preview and explicit shortage confirmation fit desktop and narrow mobile without consuming stock', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(({ key, fixture }) => localStorage.setItem(key, JSON.stringify(fixture)), { key, fixture });
  await page.reload();
  if (testInfo.project.name.includes('mobile')) await page.setViewportSize({ width: 320, height: 720 });
  await button(page, 'Rezepte').click();
  await button(page, 'Was kann ich kochen?').click();
  await page.getByLabel('Gewünschte Portionen').fill('4');
  await page.getByRole('button', { name: /Fictional risotto/ }).click();
  const recommendation = page.getByRole('region', { name: 'Vorratsempfehlung' });
  await expect(recommendation.getByText('Fehlt: 100 g')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const before = await read(page);
  page.once('dialog', dialog => dialog.dismiss());
  await button(recommendation, 'Fehlmengen übernehmen').click();
  expect(await read(page)).toEqual(before);
  page.once('dialog', dialog => dialog.accept());
  await button(recommendation, 'Fehlmengen übernehmen').click();
  await expect.poll(async () => (await read(page)).shopping).toEqual([expect.objectContaining({ name: 'Fictional rice', qty: 100, unit: 'g' })]);
  await expect(button(recommendation, 'Fehlmengen übernehmen')).toHaveCount(0);
  expect((await read(page)).stock).toEqual(before.stock);
  expect((await read(page)).freezerMeals).toEqual(before.freezerMeals);
  const after = await read(page);
  for (const [locale, recipes, toggle, heading, ready] of [
    ['es', 'Recetas', '¿Qué puedo cocinar?', 'Recomendación según existencias', 'Todas las cantidades disponibles'],
    ['en', 'Recipes', 'What can I cook?', 'Stock-based recommendation', 'All quantities available']
  ]) {
    await page.evaluate(locale => localStorage.setItem('squiroo:locale:v1:guest', locale), locale);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await button(page, recipes).click();
    await button(page, toggle).click();
    await page.getByRole('button', { name: /Fictional risotto/ }).click();
    await expect(page.getByRole('region', { name: heading }).getByText(ready)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await read(page)).toEqual(after);
  }
});
