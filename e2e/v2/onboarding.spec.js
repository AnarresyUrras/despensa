import { test, expect, authenticate, nav } from './fixture.mjs';

test('a new household can invite a second account and share a v2 list without a reload', async ({ page, browser, freshUsers, contextOptions }) => {
  test.setTimeout(150000);
  const { a, b, name, trackHome } = freshUsers;
  const peer = await browser.newContext({ ...contextOptions, baseURL: test.info().project.use.baseURL });
  try {
    await page.goto('/');
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex,follow');
    await page.getByRole('link', { name: 'Mehr über Squiroo' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Vorratsmanager für deine Küche und deinen Gefrierschrank.');
    await page.getByRole('link', { name: 'App öffnen' }).first().click();
    await expect(page.getByLabel('E-Mail-Adresse', { exact: true })).toBeVisible();
    await authenticate(page, a);
    await expect(page.getByRole('heading', { name: 'Haushalt einrichten' })).toBeVisible();
    await page.getByLabel('Name des Haushalts', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Haushalt erstellen', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Heute', exact: true })).toBeVisible();
    let home;
    await expect.poll(async () => {
      const result = await a.client.from('households').select('id,join_code').eq('name', name).maybeSingle();
      expect(result.error).toBeNull();
      home = result.data;
      return Boolean(home?.id && home?.join_code);
    }, { message: 'read the committed invitation from the new synthetic household', timeout: 15000 }).toBe(true);
    trackHome(home.id);
    await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });

    const guide = page.getByRole('region', { name: 'Erste Schritte', exact: true });
    const readItems = async () => {
      const result = await a.client.from('household_items').select('kind,id,data').eq('household_id', home.id).order('id');
      expect(result.error).toBeNull();
      return result.data;
    };
    const before = await readItems();
    await expect(guide).toBeVisible();
    await guide.getByRole('button', { name: 'Anleitung starten', exact: true }).click();
    await guide.getByRole('button', { name: 'Küche erkunden überspringen', exact: true }).click();
    expect(await readItems()).toEqual(before);
    await page.reload();
    await expect(guide).toBeVisible();
    await expect(guide.getByText('Übersprungen', { exact: true })).toBeVisible();
    await guide.getByRole('button', { name: 'Erstes Produkt im Vorrat öffnen', exact: true }).click();
    await page.getByRole('button', { name: 'Manuell hinzufügen', exact: true }).click();
    const form = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
    await form.getByLabel('Produkt', { exact: true }).fill('Fictional guided lentils');
    const location = before.find(row => row.kind === 'location' && row.data.type === 'cabinet');
    expect(location).toBeTruthy();
    await form.getByRole('combobox', { name: 'Lagerort', exact: true }).selectOption(location.id);
    await form.getByRole('button', { name: 'Im Bestand speichern', exact: true }).click();
    await expect.poll(async () => (await readItems()).some(row => row.kind === 'product' && row.data.name === 'Fictional guided lentils')).toBe(true);
    await page.getByRole('button', { name: 'Zurück zur Anleitung', exact: true }).click();
    await expect(guide.getByText('Abgeschlossen', { exact: true })).toBeVisible();
    const afterStock = await readItems();
    await guide.getByRole('button', { name: 'Anleitung ausblenden', exact: true }).click();
    await expect(guide).toHaveCount(0);
    expect(await readItems()).toEqual(afterStock);

    const other = await peer.newPage();
    await authenticate(other, b);
    await other.getByLabel('Einladungscode', { exact: true }).fill(home.join_code);
    await other.getByRole('button', { name: 'Beitreten', exact: true }).click();
    await expect(other.getByRole('heading', { level: 1, name: 'Heute', exact: true })).toBeVisible();
    await expect(other.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
    const peerGuide = other.getByRole('region', { name: 'Erste Schritte', exact: true });
    await expect(peerGuide.getByText(/Willkommen im Haushalt/)).toBeVisible();
    await expect(peerGuide.getByRole('button', { name: 'Anleitung starten', exact: true })).toBeVisible();
    expect(await readItems()).toEqual(afterStock);
    await nav(page, 'Einkaufsliste');
    await nav(other, 'Einkaufsliste');
    const peerNavigations = [];
    other.on('framenavigated', frame => { if (frame === other.mainFrame()) peerNavigations.push(frame.url()); });
    const sharedItemName = 'Fictional onboarding item';
    await expect(other.getByText(sharedItemName, { exact: true })).toHaveCount(0);
    await page.getByLabel('Produkt hinzufügen', { exact: true }).fill(sharedItemName);
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    // Match the explicit 10-second realtime assertion in shopping-planning.
    // The failed CI run persisted the write; verify both durability and the
    // other actor's visible update without any reload, not just the DB row.
    await Promise.all([
      expect(other.getByText(sharedItemName, { exact: true })).toBeVisible({ timeout: 10_000 }),
      expect.poll(async () => (await readItems()).filter(row =>
        row.kind === 'shopping' && row.data.name === sharedItemName).length,
      { timeout: 10_000 }).toBe(1)
    ]);
    expect(peerNavigations).toEqual([]);

    // A real signed-in household session can visit the public product page
    // without leaking its private list or invitation and can return unchanged.
    const committed = await readItems();
    await other.goto('/welcome/es.html');
    await expect(other.getByRole('heading', { level: 1 })).toHaveText('Organiza tu despensa y congelador en una sola app.');
    await expect(other.getByText(sharedItemName, { exact: true })).toHaveCount(0);
    expect(await other.locator('html').innerText()).not.toContain(home.join_code);
    await other.getByRole('link', { name: 'Abrir la app' }).first().click();
    await expect(other.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 25000 });
    await nav(other, 'Einkaufsliste');
    await expect(other.getByText(sharedItemName, { exact: true })).toBeVisible();
    expect(await readItems()).toEqual(committed);
  } finally { await peer.close(); }
});
