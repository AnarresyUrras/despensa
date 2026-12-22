import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const directory = 'supabase/auth-email/';
const manifest = JSON.parse(readFileSync(directory + 'config.json', 'utf8'));

for (const [name, template] of Object.entries(manifest.templates)) {
  for (const width of [320, 375, 640]) {
    test(`${name} email is readable at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const html = readFileSync(directory + template.file, 'utf8')
        .replace('{{ .ConfirmationURL }}', 'https://auth.example.invalid/verify?token=fictional');
      await page.setContent(html);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const action = page.getByRole('link');
      await expect(action).toBeVisible();
      await expect(action).toHaveAttribute('href', 'https://auth.example.invalid/verify?token=fictional');
      const geometry = await action.boundingBox();
      expect(geometry.height).toBeGreaterThanOrEqual(44);
      expect(geometry.x).toBeGreaterThanOrEqual(0);
      expect(geometry.x + geometry.width).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}
