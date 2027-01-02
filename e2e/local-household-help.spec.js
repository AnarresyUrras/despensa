import { test, expect } from './local-fixtures.js';
import { i18n } from '../src/i18n/index.js';

const demoKey = 'vorratsmanager:v2:demo';

for (const [locale, heading] of [
  ['de-DE', 'Hilfe und Feedback'], ['es-ES', 'Ayuda y comentarios'], ['en-GB', 'Help and feedback']
]) {
  test.describe(locale, () => {
    test.use({ locale });
    test('gets help and copies a blank local feedback template from Settings without changing data', async ({ page }, testInfo) => {
      const { t } = i18n.forLocale(locale);
      const readDemo = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), demoKey);
      // Inspect only this fictional clipboard; Chromium workers must not share
      // an OS clipboard when executing these tests concurrently.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {
            writeText: async text => { globalThis.testFeedbackClipboard = text; }
          }
        });
      });
      await page.setViewportSize(testInfo.project.name === 'chromium-mobile'
        ? { width: 320, height: 800 } : { width: 1280, height: 720 });
      await page.goto('/');
      await expect.poll(async () => (await readDemo())?.catalog.length ?? 0).toBeGreaterThan(0);
      const before = await readDemo();
      const nav = page.getByRole('navigation', { name: t('shell.nav.landmark') });
      const settings = nav.getByRole('button', { name: t('shell.nav.settings'), exact: true });
      if (!(await settings.isVisible())) await nav.getByRole('button', { name: t('shell.nav.more'), exact: true }).click();
      await settings.click();
      const help = page.getByRole('region', { name: heading, exact: true });
      await expect(help).toBeVisible();
      const summary = help.getByText(t('support.feedback'), { exact: true });
      const area = help.getByLabel(t('support.feedbackLabel'));
      const copy = help.getByRole('button', { name: t('support.copy'), exact: true });
      await expect(area).toBeHidden();
      await expect.poll(() => page.evaluate(() => globalThis.testFeedbackClipboard ?? null)).toBeNull();
      await summary.focus();
      await summary.press('Enter');
      await expect(area).toBeVisible();
      await expect(summary).toBeFocused();
      await expect(area).toHaveValue(t('support.feedbackTemplate'));
      await expect(area).not.toBeEditable();
      await expect(help.getByText(t('support.feedbackPrivacy'))).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect((await copy.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await copy.click();
      await expect(help.getByRole('status')).toHaveText(t('support.copied'));
      expect(await page.evaluate(() => globalThis.testFeedbackClipboard)).toBe(t('support.feedbackTemplate'));
      expect(await readDemo()).toEqual(before);
      const guide = page.getByRole('region', { name: t('onboarding.heading'), exact: true });
      await expect(guide).toBeVisible();
      expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('squiroo:onboarding:')))).toEqual([]);
      await expect(help.locator('a')).toHaveCount(0);
    });
  });
}
