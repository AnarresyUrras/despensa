import { expect } from '@playwright/test';

// Completed items are folded on entry/reload; interact through the same
// disclosure a shopper would use, rather than locating hidden controls.
export async function revealCompleted(page) {
  const disclosure = page.getByRole('button', { name: /^Erledigt \d+$/u });
  await expect(disclosure).toBeVisible();
  if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
}
