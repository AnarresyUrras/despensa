import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const readDemo = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('choose tomorrow and another weekday from Today with no intermediate reservation', async ({ page }, testInfo) => {
  const desktop = testInfo.project.name === 'chromium-desktop';
  await page.setViewportSize(desktop ? { width: 1440, height: 900 } : { width: 393, height: 852 });
  await page.goto('/');
  const dates = await page.evaluate(key => {
    const day = offset => {
      const now = new Date();
      now.setDate(now.getDate() + offset);
      return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    };
    const today = day(0), meal = { id: 'm1', name: 'Fictional ready meal', date: day(-1), portions: 10, small: 0 };
    localStorage.setItem(key, JSON.stringify({
      stock: [], catalog: [], shopping: [], freezerLog: [],
      freezerMeals: [meal], cooks: [],
      plan: [{ id: 'plan:' + today, date: today, mealId: meal.id, mealName: meal.name, portions: 2, done: false }]
    }));
    return { today, tomorrow: day(1), later: day(4), cancelled: day(6), beyond: day(8) };
  }, key);
  await page.reload();
  const quick = page.getByRole('group', { name: 'Weitere Tage planen', exact: true });
  const day = date => quick.locator('button[data-date="' + date + '"]');
  await expect(quick.locator('button[data-date]')).toHaveCount(7);
  await expect(day(dates.today)).toHaveCount(0);
  await expect(day(dates.tomorrow)).toBeInViewport();
  await expect(day(dates.tomorrow)).toHaveAccessibleName(/Essen planen: .+,? \d{1,2}\. .+ \d{4}/u);
  const widths = desktop ? [1440] : [393, 320, 393];
  for (const width of widths) {
    await page.setViewportSize({ width, height: desktop ? 900 : 852 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const chip of await quick.locator('button[data-date]').all()) {
      const rect = await chip.boundingBox();
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
    }
  }
  const before = await readDemo(page);
  const picker = page.getByRole('dialog');
  for (const date of [dates.tomorrow, dates.later]) {
    const prior = await readDemo(page);
    await day(date).click();
    await expect(picker.getByLabel('Datum', { exact: true })).toHaveValue(date);
    await picker.getByRole('button', { name: /Fictional ready meal/u }).click();
    await picker.getByLabel('Portionen', { exact: true }).fill('2');
    expect(await readDemo(page)).toEqual(prior);
    await button(picker, 'Speichern').click();
    await expect(picker).toHaveCount(0);
    await expect(day(date)).toHaveAttribute('data-planned', 'true');
    expect((await readDemo(page)).plan).toEqual([...prior.plan, expect.objectContaining({ date, mealId: 'm1', portions: 2, done: false })]);
  }
  const after = await readDemo(page);
  expect(after.plan[0]).toEqual(before.plan[0]);
  expect(after.freezerMeals).toEqual(before.freezerMeals);
  expect(after.stock).toEqual(before.stock);
  await day(dates.cancelled).click();
  await expect(picker.getByLabel('Datum', { exact: true })).toHaveValue(dates.cancelled);
  await button(picker, 'Essensplanung schließen').click();
  await day(dates.tomorrow).click();
  await expect(picker.getByLabel('Datum', { exact: true })).toHaveCount(0);
  await button(picker, 'Essensplanung schließen').click();
  await button(quick, 'Anderes Datum').click();
  await expect(picker.getByLabel('Datum', { exact: true })).toHaveValue(dates.beyond);
  await button(picker, 'Essensplanung schließen').click();
  expect(await readDemo(page)).toEqual(after);
});
