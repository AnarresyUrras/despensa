import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const name = 'Fiktiver Kartoffel-Gemüse-Auflauf mit Champignons';
const freezer = 'Fiktiver Gefrierschrank';
const btn = (root, label) => root.getByRole('button', { name: label, exact: true });
const readDemo = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const widths = [320, 390, 768, 1024, 1200, 1440];

async function navigate(page, label) {
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  if (!await btn(nav, label).isVisible()) await btn(nav, 'Mehr').click();
  await btn(nav, label).click();
  await expect(nav.locator('button[aria-current=page]')).toHaveAttribute('aria-label', label);
}

async function setup(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => await readDemo(page) !== null).toBe(true);
  await page.evaluate(({ key, name, freezer }) => {
    const d = new Date();
    const date = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const compartments = [0, 1, 2].map(level => ({ id: 'freezer-box:qa-' + level, name: 'Box ' + (level + 1), level, row: 0, column: 0 }));
    const layout = { id: 'freezer-layout:qa', name: freezer, levels: 3, rows: 1, columns: 1, preferred: false, compartments };
    const meal = { id: 'meal-qa', name, date, location: freezer, box: compartments[0].id, portions: 24, small: 0,
      portionLocations: compartments.map(box => ({ location: freezer, box: box.id, medium: 8, small: 0 })) };
    localStorage.setItem(key, JSON.stringify({ stock: [], catalog: [{ id: 'qa-catalog', name: 'Fiktive Nudeln', defaultLocation: 'Schrank 1', packSize: 500, unit: 'g', usualPrice: 2.5, targetPrice: 2 }], freezerMeals: [meal], freezerLayouts: [layout],
      freezerLog: [{ id: 'qa-log', scope: 'freezer', name, type: 'in', qty: 24, count: 1, ts: d.toISOString() }],
      shopping: [], plan: [{ id: 'plan:' + date, date, mealId: meal.id, mealName: meal.name, portions: 2, done: false }],
      purchases: [], cooks: [], kitchenLayouts: [] }));
  }, { key, name, freezer });
  await page.reload();
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect(page.locator('.plan-card.today')).toContainText(name);
}

async function pageFits(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
}

test('freezer levels reflow at six widths with readable planned portions and reachable actions', async ({ page }) => {
  await setup(page);
  await navigate(page, 'Gefrierschrank');
  await btn(page, 'Bestand').click();
  await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill(name);
  const columns = page.getByRole('group', { name: 'Bestand – ' + freezer });
  await expect(columns.getByRole('region')).toHaveCount(3);
  const before = await readDemo(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 824 });
    await pageFits(page, width);
    const geometry = await columns.evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth,
      children: [...node.children].map(c => ({ x: c.offsetLeft, y: c.offsetTop, width: c.clientWidth })) }));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 1);
    if (width === 320) expect(new Set(geometry.children.map(c => c.x)).size).toBe(2);
    if (width === 390) expect(new Set(geometry.children.map(c => c.x)).size).toBe(3);
    for (const region of await columns.getByRole('region').all()) {
      const planned = region.getByText('2 geplant (gesamt)', { exact: true });
      await expect(planned).toBeVisible();
      const bounds = await planned.boundingBox();
      expect(bounds.width).toBeGreaterThanOrEqual(70);
      expect(bounds.height).toBeLessThanOrEqual(48);
      const details = btn(region, 'Details: ' + name);
      await details.focus();
      await details.press('Space');
      await expect(details).toHaveAttribute('aria-expanded', 'true');
      const actions = region.locator('.meal-actions button:visible');
      expect(await actions.count()).toBeGreaterThan(0);
      for (const action of await actions.all()) {
        const bounds = await action.boundingBox();
        expect(bounds.width).toBeGreaterThanOrEqual(44);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      }
      await details.press('Enter');
      await expect(details).toHaveAttribute('aria-expanded', 'false');
    }
    await btn(page, 'Lagerorte').click();
    await expect(page.getByRole('region', { name: 'Box 1, 8 Portionen' })).toBeVisible();
    await pageFits(page, width);
    await page.getByRole('button', { name: /^Bewegungen/ }).click();
    await pageFits(page, width);
    await btn(page, 'Bestand').click();
    await page.getByRole('textbox', { name: 'Gericht suchen…', exact: true }).fill(name);
  }
  expect(await readDemo(page)).toEqual(before);
});

test('keyboard opens and dismisses planning and mobile navigation, restores focus, and preserves drafts and data', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 824 });
  await setup(page);
  const before = await readDemo(page);
  const edit = page.getByRole('button', { name: /^Ändern –/ }).first();
  await edit.focus();
  await edit.press('Space');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const close = btn(dialog, 'Essensplanung schließen');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
  const input = dialog.getByRole('textbox');
  await input.focus();
  await input.pressSequentially('Kartoffel Gemüse');
  await expect(input).toHaveValue('Kartoffel Gemüse');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  expect(await readDemo(page)).toEqual(before);

  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  const more = btn(nav, 'Mehr');
  await more.focus();
  await more.press('Space');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(btn(nav, 'Angebote')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(more).toBeFocused();
  await expect(btn(nav, 'Angebote')).toBeHidden();
  await btn(nav, 'Einkaufsliste').focus();
  await btn(nav, 'Einkaufsliste').press('Enter');
  const shoppingInput = page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true });
  await shoppingInput.fill('Fiktiver Tee');
  await btn(page, 'Hinzufügen').focus();
  await btn(page, 'Hinzufügen').press('Space');
  const check = btn(page, 'Fiktiver Tee abhaken');
  await expect(check).toHaveCount(1);
  await check.focus();
  await check.press('Space');
  const completed = page.getByRole('button', { name: 'Erledigt 1' });
  await expect(completed).toBeFocused();
  await completed.press('Enter');
  await expect(btn(page, 'Fiktiver Tee abhaken aufheben')).toHaveAttribute('aria-pressed', 'true');
  expect((await readDemo(page)).shopping).toHaveLength(1);
  await navigate(page, 'Gefrierschrank');
  await btn(page, 'Lagerorte').click();
  await btn(page, 'Gefrierschrank hinzufügen').click();
  const preferred = page.getByRole('checkbox', { name: 'Bevorzugter Gefrierschrank' });
  await expect(preferred).not.toBeChecked();
  await preferred.focus();
  await preferred.press('Space');
  await expect(preferred).toBeChecked();
  await preferred.press('Space');
  await expect(preferred).not.toBeChecked();
  await btn(page, 'Abbrechen').click();
  expect((await readDemo(page)).freezerLayouts).toEqual(before.freezerLayouts);
  expect((await readDemo(page)).freezerMeals).toEqual(before.freezerMeals);
});

test('rendered portion and footer text meet WCAG AA contrast', async ({ page }) => {
  await setup(page);
  const ratio = async locator => locator.evaluate(node => {
    const rgb = value => value.match(/[\d.]+/g).map(Number);
    const luminance = value => rgb(value).slice(0, 3).map(v => {
      v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const foreground = getComputedStyle(node).color;
    let current = node;
    while (current && rgb(getComputedStyle(current).backgroundColor)[3] === 0) current = current.parentElement;
    const background = getComputedStyle(current).backgroundColor;
    const pair = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (pair[0] + 0.05) / (pair[1] + 0.05);
  });
  for (const locator of [page.locator('footer span'), page.locator('.plan-card.today .dashboard-plan-details small').first()]) {
    expect(await ratio(locator)).toBeGreaterThanOrEqual(4.5);
  }
  await navigate(page, 'Gefrierschrank');
  await page.getByRole('textbox', { name: 'Gericht suchen…' }).fill(name);
  expect(await ratio(page.getByText('2 geplant (gesamt)', { exact: true }).first())).toBeGreaterThanOrEqual(4.5);
  await navigate(page, 'Ausgaben');
  expect(await ratio(page.locator('.ux07-metric[data-highlighted=true] > div > span'))).toBeGreaterThanOrEqual(4.5);
  expect(await ratio(page.locator('.ux07-metric[data-highlighted=true] > div > small'))).toBeGreaterThanOrEqual(4.5);
  await navigate(page, 'Angebote');
  const selected = page.locator('.ux07-product[aria-pressed=true]');
  await expect(selected).toBeVisible();
  expect(await ratio(selected.locator('small').first())).toBeGreaterThanOrEqual(4.5);
});

test('all eight main navigation destinations fit at the six supported widths', async ({ page }) => {
  test.setTimeout(60_000);
  await setup(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 824 });
    for (const label of ['Übersicht', 'Vorrat', 'Gefrierschrank', 'Rezepte', 'Einkaufsliste', 'Angebote', 'Ausgaben', 'Einstellungen']) {
      await navigate(page, label);
      await pageFits(page, width);
      await expect(page.getByRole('main')).toBeVisible();
    }
  }
});
