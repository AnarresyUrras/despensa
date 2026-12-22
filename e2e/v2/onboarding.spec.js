import { test, expect, authenticate, nav } from './fixture.mjs';

test('a new household can invite a second account and share a v2 list without a reload', async ({ page, browser, freshUsers, contextOptions }) => {
  const { a, b, name, trackHome } = freshUsers;
  const peer = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  try {
    await authenticate(page, a);
    await expect(page.getByRole('heading', { name: 'Haushalt einrichten' })).toBeVisible();
    await page.getByLabel('Name des Haushalts', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Haushalt erstellen', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Was haben wir zu Hause?' })).toBeVisible();
    let home;
    await expect.poll(async () => {
      const result = await a.client.from('households').select('id,join_code').eq('name', name).maybeSingle();
      expect(result.error).toBeNull();
      home = result.data;
      return Boolean(home?.id && home?.join_code);
    }, { message: 'read the committed invitation from the new synthetic household', timeout: 15000 }).toBe(true);
    trackHome(home.id);
    await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });

    const other = await peer.newPage();
    await authenticate(other, b);
    await other.getByLabel('Einladungscode', { exact: true }).fill(home.join_code);
    await other.getByRole('button', { name: 'Beitreten', exact: true }).click();
    await expect(other.getByRole('heading', { name: 'Was haben wir zu Hause?' })).toBeVisible();
    await expect(other.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
    await nav(page, 'Einkaufsliste');
    await nav(other, 'Einkaufsliste');
    await page.getByLabel('Produkt hinzufügen', { exact: true }).fill('Fictional onboarding item');
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(other.getByText('Fictional onboarding item', { exact: true })).toBeVisible();
  } finally { await peer.close(); }
});
