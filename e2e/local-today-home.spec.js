import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('task-first overview keeps daily actions prominent and weekly controls intact without writes', async ({ page }, testInfo) => {
  const desktop = testInfo.project.name === 'chromium-desktop';
  await page.setViewportSize(desktop ? { width: 1440, height: 900 } : { width: 393, height: 852 });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.evaluate(key => {
    const day = offset => {
      const now = new Date();
      now.setDate(now.getDate() + offset);
      return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    };
    const cook = { id: 'm2', name: 'Fictional risotto to cook', date: day(-1), portions: 0, small: 0,
      recipeServings: 4, recipeSteps: ['Fictional cooking step'], recipeIngredients: [{ name: 'Fictional rice', qty: 100, unit: 'g', stockId: 's1' }] };
    const prepared = { ...cook, id: 'm1', name: 'Fictional prepared soup', portions: 4 };
    localStorage.setItem(key, JSON.stringify({
      stock: [{ id: 's1', name: 'Fictional rice', location: 'Schrank 1', unit: 'Packungen', closed: 3, opened: 0,
        packSize: 500, packUnit: 'g', expiry: day(0), min: 0 }],
      freezerMeals: [prepared, cook], catalog: [], freezerLog: [],
      plan: [{ id: 'plan:' + day(0), date: day(0), mealId: prepared.id, mealName: prepared.name, portions: 2, done: false }],
      cooks: [{ id: 'cook:1', slot: 1, mealId: cook.id, name: cook.name }],
      shopping: Array.from({ length: 6 }, (_, index) => ({ id: 's-list-' + index, name: 'Fictional grocery ' + index, qty: 1, done: false })),
      purchases: []
    }));
  }, key);
  await page.reload();
  const home = page.locator('.dashboard-page');
  await expect(home.getByRole('heading', { level: 1, name: 'Heute', exact: true })).toBeVisible();
  const today = home.getByRole('region', { name: 'Heute auf dem Tisch' });
  const cooking = home.getByRole('region', { name: 'Kochplan für die Woche' });
  const alerts = home.getByRole('region', { name: 'Läuft bald ab' });
  const shopping = home.getByRole('region', { name: 'Offene Einkaufsliste' });
  const calendar = home.getByRole('region', { name: 'Essensplan' });
  const summary = home.locator('.dashboard-summary');
  const daily = [today, cooking, alerts, shopping];
  await expect(today.getByText('Fictional prepared soup')).toBeVisible();
  await expect(cooking.getByText('Fictional risotto to cook')).toBeVisible();
  await expect(shopping.getByText('6 offen')).toBeVisible();
  await expect(home.locator('[data-dashboard-section="shopping"]')).toHaveCount(0);
  await expect(button(home, 'Einkaufsliste öffnen')).toHaveCount(1);

  const rectangles = await Promise.all([...daily, calendar, summary].map(scope => scope.boundingBox()));
  for (const rect of rectangles) expect(rect).not.toBeNull();
  if (desktop) {
    expect(Math.abs(rectangles[0].y - rectangles[1].y)).toBeLessThanOrEqual(2);
    expect(rectangles[1].x).toBeGreaterThanOrEqual(rectangles[0].x + rectangles[0].width);
    expect(Math.abs(rectangles[2].y - rectangles[3].y)).toBeLessThanOrEqual(2);
    expect(rectangles[3].x).toBeGreaterThanOrEqual(rectangles[2].x + rectangles[2].width);
  } else {
    for (let index = 1; index < rectangles.length; index++) {
      expect(rectangles[index].y).toBeGreaterThanOrEqual(rectangles[index - 1].y + rectangles[index - 1].height);
    }
  }
  expect(rectangles[4].y).toBeGreaterThanOrEqual(Math.max(rectangles[2].y + rectangles[2].height, rectangles[3].y + rectangles[3].height));
  expect(rectangles[5].y).toBeGreaterThanOrEqual(rectangles[4].y + rectangles[4].height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(desktop ? 1440 : 393);
  const primary = [button(today, 'Heutiges Essen ändern'), button(cooking, 'Kochmodus starten')];
  if (desktop) primary.push(button(alerts, 'Vorrat ansehen'), button(shopping, 'Einkaufsliste öffnen'));
  for (const action of primary) {
    const rect = await action.boundingBox();
    expect(rect.height).toBeGreaterThanOrEqual(44);
    expect(rect.y + rect.height).toBeLessThanOrEqual(desktop ? 900 : 780);
  }

  const before = await readDemo(page);
  await button(today, 'Heutiges Essen ändern').click();
  const planner = page.getByRole('dialog');
  await expect(planner).toBeVisible();
  await button(planner, 'Essensplanung schließen').click();
  await expect(planner).toBeHidden();
  expect(await readDemo(page)).toEqual(before);
  await button(shopping, 'Einkaufsliste öffnen').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Einkaufsliste' })).toBeVisible();
  expect(await readDemo(page)).toEqual(before);
});
