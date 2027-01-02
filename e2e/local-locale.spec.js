import { test, expect } from './local-fixtures.js';

test.use({ locale: 'de-DE' });

test('unavailable locale choices do not change the document or demo data after reload', async ({ page }) => {
  const key = 'vorratsmanager:v2:demo';
  const readDemo = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => (await readDemo())?.catalog.length ?? 0).toBeGreaterThan(0);
  const before = await readDemo();
  await page.evaluate(() => localStorage.setItem('squiroo:locale:v1:guest', 'zz-ZZ'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  expect(await readDemo()).toEqual(before);
});

test.describe('Spanish', () => {
  test.use({ locale: 'es-ES' });

  test('fits the core screens and preserves demo records when switching languages', async ({ page }, testInfo) => {
    await page.setViewportSize(testInfo.project.name === 'chromium-mobile'
      ? { width: 320, height: 800 }
      : { width: 1280, height: 720 });
    const readDemo = () => page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const nav = page.getByRole('navigation', { name: 'Navegación principal' });
    const navigate = async label => {
      const button = nav.getByRole('button', { name: label, exact: true });
      if (!(await button.isVisible())) await nav.getByRole('button', { name: 'Más', exact: true }).click();
      await button.click();
    };
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { level: 1, name: 'Hoy', exact: true })).toBeVisible();
    await expect.poll(async () => (await readDemo())?.catalog.length ?? 0).toBeGreaterThan(0);
    const before = await readDemo();
    for (const [label, heading] of [
      ['Despensa', 'Despensa'],
      ['Congelador', 'Existencias del congelador'],
      ['Lista de la compra', 'Lista de la compra'],
      ['Ofertas', 'Ofertas y precios'],
      ['Gastos', 'Gastos']
    ]) {
      await navigate(label);
      await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
      expect(await noOverflow(), label).toBe(true);
    }
    await navigate('Ajustes');
    const picker = page.getByRole('combobox', { name: 'Idioma' });
    await expect(picker).toHaveValue('es');
    await picker.selectOption('de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    expect(await readDemo()).toEqual(before);
  });
});

test.describe('English', () => {
  test.use({ locale: 'en-GB' });

  test('fits the core screens and preserves demo records when switching languages', async ({ page }, testInfo) => {
    await page.setViewportSize(testInfo.project.name === 'chromium-mobile'
      ? { width: 320, height: 800 }
      : { width: 1280, height: 720 });
    const readDemo = () => page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const navigate = async label => {
      const button = nav.getByRole('button', { name: label, exact: true });
      if (!(await button.isVisible())) await nav.getByRole('button', { name: 'More', exact: true }).click();
      await button.click();
    };
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1, name: 'Today', exact: true })).toBeVisible();
    await expect.poll(async () => (await readDemo())?.catalog.length ?? 0).toBeGreaterThan(0);
    const before = await readDemo();
    for (const [label, heading] of [
      ['Pantry', 'Pantry'],
      ['Freezer', 'Freezer stock'],
      ['Shopping list', 'Shopping list'],
      ['Offers', 'Offers and prices'],
      ['Spending', 'Spending']
    ]) {
      await navigate(label);
      await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
      expect(await noOverflow(), label).toBe(true);
    }
    await navigate('Settings');
    const picker = page.getByRole('combobox', { name: 'Language' });
    await expect(picker).toHaveValue('en');
    await picker.selectOption('de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    expect(await readDemo()).toEqual(before);
  });
});
