import { test, expect } from './local-fixtures.js';
import { i18n } from '../src/i18n/index.js';

const demoKey = 'vorratsmanager:v2:demo';
const productName = 'Fictional onboarding lentils';

for (const [locale, heading] of [
  ['de-DE', 'Erste Schritte'],
  ['es-ES', 'Primeros pasos'],
  ['en-GB', 'Getting started']
]) {
  test.describe(locale, () => {
    test.use({ locale });

    test('optional onboarding resumes, completes a real stock action and restarts without data loss', async ({ page }, testInfo) => {
      const { t } = i18n.forLocale(locale);
      const readDemo = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
      const readProgress = () => page.evaluate(() => {
        const key = Object.keys(localStorage).find(key => key.startsWith('squiroo:onboarding:v1:'));
        return key ? JSON.parse(localStorage.getItem(key)).progress : null;
      });
      const guide = page.getByRole('region', { name: heading, exact: true });
      const button = (root, key, values) => root.getByRole('button', { name: t(key, values), exact: true });
      const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const settings = async () => {
        const nav = page.getByRole('navigation', { name: t('shell.nav.landmark') });
        const target = button(nav, 'shell.nav.settings');
        if (!(await target.isVisible())) await button(nav, 'shell.nav.more').click();
        await target.click();
      };
      await page.setViewportSize(testInfo.project.name === 'chromium-mobile'
        ? { width: 320, height: 800 } : { width: 1280, height: 720 });
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', locale.slice(0, 2));
      await expect(guide).toBeVisible();
      await expect.poll(async () => (await readDemo())?.catalog.length ?? 0).toBeGreaterThan(0);
      const before = await readDemo();
      expect(await readProgress()).toBeNull();
      await noOverflow();

      const start = button(guide, 'onboarding.start');
      await start.focus();
      await start.press('Enter');
      await expect(guide.getByRole('heading', { name: heading })).toBeFocused();
      await noOverflow();
      await button(guide, 'onboarding.skipStep', { title: t('onboarding.steps.kitchen.title') }).click();
      await expect.poll(async () => (await readProgress())?.steps.kitchen).toBe('skipped');
      expect(await readDemo()).toEqual(before);
      await page.reload();
      await expect(guide).toBeVisible();
      await expect(guide.getByText(t('onboarding.state.skipped'), { exact: true })).toBeVisible();
      await button(guide, 'onboarding.dismiss').click();
      await expect(guide).toHaveCount(0);
      await page.reload();
      await expect(guide).toHaveCount(0);

      await settings();
      await button(guide, 'onboarding.resume').click();
      await button(guide, 'onboarding.openStep', { title: t('onboarding.steps.firstProduct.title') }).click();
      await expect(button(page, 'inventory.scan.title')).toBeVisible();
      await button(page, 'inventory.entry.manualButton').click();
      const form = page.getByRole('form', { name: t('inventory.entry.manualTitle') });
      const product = form.getByLabel(t('inventory.form.product'), { exact: true });
      await expect(product).toBeFocused();
      await button(form, 'inventory.entry.save').click();
      await expect.poll(() => product.evaluate(field => field.validationMessage)).toBe(t('inventory.validation.requiredField'));
      await product.fill(productName);
      await expect.poll(() => product.evaluate(field => field.validationMessage)).toBe('');
      await form.getByRole('combobox', { name: t('inventory.form.location'), exact: true }).selectOption('cat:schrank-1');
      await noOverflow();
      expect(await readDemo()).toEqual(before);
      await button(form, 'inventory.entry.save').click();
      await expect.poll(async () => (await readDemo())?.stock).toEqual([
        expect.objectContaining({ name: productName, location: 'Schrank 1', closed: 1, opened: 0 })
      ]);
      await expect.poll(async () => (await readProgress())?.steps.firstProduct).toBe('completed');
      const after = await readDemo();
      await button(page, 'onboarding.back').click();
      await expect(guide.getByText(t('onboarding.state.completed'), { exact: true })).toBeVisible();
      await button(guide, 'onboarding.openStep', { title: t('onboarding.steps.kitchen.title') }).click();
      await expect(button(page, 'inventory.kitchen.editLayout')).toBeVisible();
      await expect(button(page, 'inventory.kitchen.defaultWall', { number: 1 })).toBeVisible();
      await button(page, 'onboarding.back').click();
      await button(guide, 'onboarding.openStep', { title: t('onboarding.steps.recipes.title') }).click();
      await expect(page.getByRole('heading', { name: t('recipes.library.heading'), exact: true })).toBeFocused();
      await expect(button(page, 'shell.nav.recipes')).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('heading', { name: t('onboarding.demo.recipeName') })).toBeVisible();
      await noOverflow();
      await button(page, 'onboarding.demo.start').click();
      await button(page, 'recipes.cook.exit').click();
      await expect(button(page, 'onboarding.demo.start')).toBeFocused();
      expect((await readProgress()).steps.recipes).toBeUndefined();
      await button(page, 'onboarding.demo.start').click();
      await expect(page.getByRole('heading', { name: t('onboarding.demo.recipeName') })).toBeVisible();
      await button(page, 'recipes.cook.next').click();
      await button(page, 'recipes.cook.next').click();
      await button(page, 'onboarding.demo.finish').click();
      await expect(page.getByRole('heading', { name: t('recipes.library.heading'), exact: true })).toBeVisible();
      await expect(button(page, 'onboarding.demo.start')).toBeFocused();
      await expect.poll(async () => (await readProgress())?.steps.recipes).toBe('completed');
      expect(await readDemo()).toEqual(after);
      await button(page, 'onboarding.back').click();
      await button(page, 'shell.nav.recipes').click();
      await expect(page.getByRole('heading', { name: t('onboarding.demo.recipeName') })).toHaveCount(0);
      await settings();
      await button(guide, 'onboarding.restart').click();
      await expect(guide).toBeVisible();
      await expect.poll(readProgress).toEqual({ status: 'active', steps: {} });
      expect(await readDemo()).toEqual(after);
      await noOverflow();
    });
  });
}

test('Spanish guide uses Spanish validation even in a German browser', async ({ page }) => {
  const { t } = i18n.forLocale('es');
  await page.addInitScript(() => localStorage.setItem('squiroo:locale:v1:guest', 'es'));
  await page.goto('/');
  const button = key => page.getByRole('button', { name: t(key), exact: true });
  await button('onboarding.start').click();
  await page.getByRole('button', { name: t('onboarding.openStep', { title: t('onboarding.steps.firstProduct.title') }) }).click();
  await button('inventory.entry.manualButton').click();
  const product = page.getByLabel(t('inventory.form.product'), { exact: true });
  await button('inventory.entry.save').click();
  await expect.poll(() => product.evaluate(field => field.validationMessage)).toBe('Rellena este campo.');
});
