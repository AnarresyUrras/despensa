import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const persisted = (read) => expect.poll(read, { timeout: 15000 });

async function items({ a, shared }, kind, name) {
  let query = a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind', kind);
  if (name !== undefined) query = query.eq('data->>name', name);
  const { data, error } = await query;
  expect(error).toBeNull();
  return data.map(row => row.data);
}

async function freezer(page, tab = 'Lagerorte') {
  await nav(page, 'Gefrierschrank');
  await button(page, tab).click();
}

const box = (page, name, portions) => page.getByRole('region', { name: name + ', ' + portions + ' Portionen', exact: true });

test('freezer plan and prepared batch: create, consume, move, edit and clear without deleting the recipe', async ({ page, ownerHousehold: households }) => {
  const name = 'Fixture frozen stew';
  await signIn(page, households.a);
  await freezer(page);
  await button(page, 'Gefrierschrank hinzufügen').click();
  await page.getByLabel('Name des Gefrierschranks', { exact: true }).fill('Fixture freezer');
  await button(page, 'Spalten erhöhen').click();
  await button(page, 'Speichern').click();
  await expect(box(page, 'Box 2', 0)).toBeVisible();
  await persisted(async () => (await items(households, 'freezer_layout', 'Fixture freezer'))[0]?.compartments).toHaveLength(2);
  const [layout] = await items(households, 'freezer_layout', 'Fixture freezer');
  expect(layout.compartments).toHaveLength(2);

  await button(page, 'Bestand').click();
  await button(page, 'Zubereitung erfassen').click();
  await page.getByLabel('Name des Gerichts', { exact: true }).fill(name);
  await page.getByRole('spinbutton', { name: 'Portionen', exact: true }).fill('3');
  await button(page, 'Box auswählen: Box 1').click();
  await button(page, 'Gericht speichern').click();
  await persisted(async () => (await items(households, 'meal', name))[0]).toMatchObject({
    portions: 3, small: 0, box: layout.compartments[0].id
  });
  await page.getByRole('textbox', { name: /Gericht.*suchen/ }).fill(name);
  await button(page, `Details: ${name}`).click();
  await button(page, '1 entnehmen').click();
  await persisted(async () => (await items(households, 'meal', name))[0]?.portions).toBe(2);

  await button(page, 'Lagerorte').click();
  await box(page, 'Box 1', 2).getByRole('button', { name: /Fixture frozen stew.*verschieben/ }).click();
  const move = page.getByRole('form', { name: 'Gericht verschieben' });
  await button(move, 'Box auswählen: Box 2').click();
  await button(move, 'Speichern').click();
  await expect(box(page, 'Box 2', 2)).toBeVisible();
  await persisted(async () => (await items(households, 'meal', name))[0]?.box).toBe(layout.compartments[1].id);

  const plan = page.getByRole('region', { name: 'Fixture freezer', exact: true });
  await button(plan, 'Konfiguration bearbeiten').click();
  await page.getByLabel('Box 1.2 – Name', { exact: true }).fill('Fixture compartment');
  await button(page, 'Speichern').click();
  await expect(box(page, 'Fixture compartment', 2)).toBeVisible();

  await button(page, 'Bestand').click();
  await page.getByRole('textbox', { name: /Gericht.*suchen/ }).fill(name);
  const row = page.locator('[data-freezer-meal-id]').filter({ hasText: name }).first();
  const open = button(row, `Details: ${name}`);
  if (await open.getAttribute('aria-expanded') !== 'true') await open.click();
  await button(row, 'Bearbeiten').click();
  await page.getByLabel('Name des Gerichts', { exact: true }).fill('Fixture renamed stew');
  await button(page, 'Speichern').click();
  await persisted(async () => (await items(households, 'meal', 'Fixture renamed stew'))[0]?.portions).toBe(2);

  await page.getByRole('textbox', { name: /Gericht.*suchen/ }).fill('Fixture renamed stew');
  const renamed = page.locator('[data-freezer-meal-id]').filter({ hasText: 'Fixture renamed stew' }).first();
  const details = button(renamed, 'Details: Fixture renamed stew');
  if (await details.getAttribute('aria-expanded') !== 'true') await details.click();
  page.once('dialog', dialog => dialog.accept());
  await button(renamed, 'Tiefkühlportionen entfernen').click();
  await persisted(async () => (await items(households, 'meal', 'Fixture renamed stew'))[0]).toMatchObject({ portions: 0, small: 0, box: '' });
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+WqkUAAAAASUVORK5CYII=', 'base64');
const emptyPdf = (() => {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'];
  const offsets = [];
  let doc = '%PDF-1.4\n';
  objects.forEach((value, i) => { offsets.push(doc.length); doc += `${i + 1} 0 obj\n${value}\nendobj\n`; });
  return Buffer.from(doc + 'xref\n0 4\n0000000000 65535 f \n' +
    offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${doc.length}\n%%EOF\n`);
})();

test('recipes: creates and opens private photo/PDF, edits, and deletes the empty recipe', async ({ page, ownerHousehold: households }) => {
  await signIn(page, households.a);
  await nav(page, 'Rezepte');
  await button(page, 'Neues Rezept').click();
  const name = page.getByLabel('Name des Rezepts', { exact: true });
  await name.fill('Fixture recipe with files');
  await page.getByLabel('Foto (optional)', { exact: true }).setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: png });
  await page.getByLabel('PDF (optional)', { exact: true }).setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: emptyPdf });
  const skipImport = button(page, 'Ohne Übernahme fortfahren');
  if (await skipImport.isVisible()) await skipImport.click();
  await button(page, 'Speichern').click();
  // Uploads and the durable RPC are asynchronous. Confirm the real v2 row
  // before expecting its signed URL rather than racing the five-second default.
  const pathPrefix = households.shared.id + '/recipes/';
  await expect.poll(async () => (await items(households, 'meal', 'Fixture recipe with files'))[0],
    { timeout: 20000 }).toMatchObject({
    photoPath: expect.stringContaining(pathPrefix),
    pdfPath: expect.stringContaining(pathPrefix)
  });
  const pdf = page.getByRole('link', { name: 'Rezept (PDF)', exact: true });
  await expect(pdf).toBeVisible({ timeout: 20000 });
  const signedUrl = await pdf.getAttribute('href');
  const response = await page.evaluate(async url => {
    const result = await fetch(url);
    return { ok: result.ok, bytes: Array.from(new Uint8Array(await result.arrayBuffer())) };
  }, signedUrl);
  expect(response.ok).toBe(true);
  expect(Buffer.from(response.bytes)).toEqual(emptyPdf);
  await persisted(() => page.locator('.recipe-library-detail img').evaluate(image => image.naturalWidth)).toBe(1);

  await button(page, 'Rezept bearbeiten').click();
  await name.fill('Fixture edited recipe');
  await button(page, 'Speichern').click();
  await expect.poll(async () => (await items(households, 'meal', 'Fixture edited recipe'))[0],
    { timeout: 20000 }).toMatchObject({
    photoPath: expect.stringContaining(pathPrefix),
    pdfPath: expect.stringContaining(pathPrefix)
  });
  await expect(page.getByRole('heading', { name: 'Fixture edited recipe', exact: true })).toBeVisible({ timeout: 20000 });
  await expect(pdf).toBeVisible({ timeout: 20000 });
  await page.getByText('Weitere Aktionen', { exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Rezept löschen').click();
  await persisted(() => items(households, 'meal', 'Fixture edited recipe')).toEqual([]);
});

test('kitchen plan: prefixed labels and direct assign, change, unlink, cancel, peer sync and reload', async ({ page, browser, households }) => {
  const { a, b, c, shared } = households;
  async function rpc(action, payload, id = randomUUID()) {
    const { error } = await a.client.rpc(action, {
      p_household_id: shared.id, p_operation_id: id, p_payload: payload
    });
    expect(error).toBeNull();
    return id;
  }
  const first = 'loc-' + await rpc('manage_normalized_pantry_location', { mode: 'create', name: 'Fixture cabinet location' });
  const second = 'loc-' + await rpc('manage_normalized_pantry_location', { mode: 'create', name: 'Fixture alternate location' });
  await rpc('create_normalized_manual_stock', {
    name: 'Fixture cupboard rice', ean: '', locationId: first, freezerLayoutId: null, freezerBoxId: null,
    stockUnit: 'packages', packSize: 400, packUnit: 'g', closed: 3, opened: 0,
    openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  const originalStock = await items(households, 'stock');
  const originalLocations = await items(households, 'location');
  const readLayout = async () => (await items(households, 'kitchen_layout'))[0];
  const openKitchen = async p => { await nav(p, 'Vorrat'); await button(p, 'Meine Küche').click(); };
  const cabinet = (p, wall, view = 'Plan') => p.getByRole('button', { name: new RegExp('^' + wall + ' – Unterschrank:.*' + view) });
  await signIn(page, a);
  await openKitchen(page);
  await button(page, 'Küchenlayout bearbeiten').click();
  await button(page, 'Wand bearbeiten').click();
  await page.getByLabel('Name', { exact: true }).fill('Fixture kitchen wall');
  await button(page, 'Wand übernehmen').click();
  await button(page, 'Unterschrank hinzufügen').click();
  await button(page, 'Fixture kitchen wall – Unterschrank bearbeiten').click();
  await page.getByRole('combobox', { name: 'Lagerort zuordnen', exact: true }).selectOption(first);
  await button(page, 'Möbel übernehmen').click();
  await button(page, 'Wand hinzufügen').click();
  await page.getByLabel('Name', { exact: true }).fill('Fixture second wall');
  await button(page, 'Wand übernehmen').click();
  await button(page, 'Unterschrank hinzufügen').click();
  await expect(button(page, 'Fixture second wall – Unterschrank bearbeiten')).toBeVisible();
  await button(page, 'Küchenlayout speichern').click();
  await expect(button(page, 'Fixture kitchen wall')).toBeVisible();
  await persisted(async () => (await readLayout())?.walls).toEqual([
    expect.objectContaining({ name: 'Fixture kitchen wall', furniture: [expect.objectContaining({ name: 'Unterschrank', locationId: first })] }),
    expect.objectContaining({ name: 'Fixture second wall', furniture: [expect.objectContaining({ name: 'Unterschrank', locationId: expect.any(String) })] })
  ]);
  const initialLayout = await readLayout();
  const autoLocationId = initialLayout.walls[1].furniture[0].locationId;
  expect((await items(households, 'location')).find(location => location.id === autoLocationId).customName).toBe('Fixture second wall – Unterschrank');
  await page.reload();
  await nav(page, 'Vorrat');
  await expect(page.getByRole('heading', { name: 'Fixture kitchen wall – Unterschrank', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fixture cabinet location', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Fixture alternate location', exact: true })).toBeVisible();
  await button(page, 'Meine Küche').click();
  await cabinet(page, 'Fixture kitchen wall').click();
  const productsBelowPlan = page.getByRole('region', { name: 'Produkte der Küche' });
  await expect(productsBelowPlan.getByText('Fixture cupboard rice', { exact: true })).toBeVisible();
  await expect(productsBelowPlan.locator('.inventory-product')).toHaveCount(1);
  const stage = await page.locator('.kitchen-elevation-stage').boundingBox();
  const products = await productsBelowPlan.boundingBox();
  if (page.viewportSize().width >= 768) {
    const stagePanel = await page.locator('.kitchen-stage-panel').boundingBox();
    expect(products.x).toBeGreaterThanOrEqual(stagePanel.x + stagePanel.width);
    expect(Math.abs(products.y - stagePanel.y)).toBeLessThanOrEqual(2);
  } else expect(products.y).toBeGreaterThanOrEqual(stage.y + stage.height);
  await expect(page.locator('.kitchen-side-panel, details.kitchen-furniture-alternative')).toHaveCount(0);
  expect(await items(households, 'stock')).toEqual(originalStock);
  await button(page, 'Fixture second wall').click();
  await cabinet(page, 'Fixture second wall').click();
  await button(page, 'Zuordnung ändern').click();
  const select = page.getByRole('combobox', { name: 'Lagerort zuordnen', exact: true });
  await expect(select.locator('option[value="' + second + '"]')).toHaveText(/Fixture alternate location/);
  await expect(select.locator('option[value="' + first + '"]')).toHaveText(/Fixture cabinet location.*Fixture kitchen wall – Unterschrank/);
  await select.selectOption(second);
  await button(page, 'Abbrechen').click();
  expect(await readLayout()).toEqual(initialLayout);

  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'de-DE' });
  try {
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await openKitchen(peer);
    await button(peer, 'Fixture second wall').click();
    await expect(cabinet(peer, 'Fixture second wall')).toHaveAccessibleName(/Fixture second wall – Unterschrank.*Fixture second wall – Unterschrank/);
    const picker = page.getByRole('combobox', { name: 'Möbel auswählen' });
    const option = picker.getByRole('option', { name: /^Fixture second wall – Unterschrank ·/ });
    await picker.selectOption('');
    await picker.selectOption(await option.getAttribute('value'));
    await button(page, 'Zuordnung ändern').click();
    await select.selectOption(second);
    await button(page, 'Zuordnen').click();
    await expect(cabinet(page, 'Fixture second wall')).toHaveAccessibleName(/Fixture alternate location/);
    await expect(cabinet(peer, 'Fixture second wall')).toHaveAccessibleName(/Fixture alternate location/, { timeout: 10000 });
    await expect(button(page, 'Fixture second wall')).toHaveAttribute('aria-pressed', 'true');
    await persisted(async () => (await items(households, 'location')).some(location => location.id === autoLocationId)).toBe(false);
    await button(page, 'Zuordnung ändern').click();
    await select.selectOption(first);
    await expect(page.getByText(/bleibt auch den anderen Möbeln/)).toBeVisible();
    await button(page, 'Zuordnen').click();
    await expect(cabinet(peer, 'Fixture second wall')).toHaveAccessibleName(/Fixture cabinet location/, { timeout: 10000 });
    await expect(cabinet(page, 'Fixture second wall')).toHaveAccessibleName(/Fixture cabinet location/);
    await button(page, 'Zuordnung aufheben').click();
    const unlink = page.getByRole('form', { name: 'Zuordnung: Fixture second wall – Unterschrank' });
    await button(unlink, 'Zuordnung aufheben').click();
    await expect(cabinet(peer, 'Fixture second wall')).toHaveAccessibleName(/Nicht zugeordnet/, { timeout: 10000 });
    const unlinked = structuredClone(initialLayout);
    unlinked.walls[1].furniture[0].locationId = null;
    await persisted(readLayout).toEqual(unlinked);
    await button(page, 'Lagerort zuordnen').click();
    await select.selectOption(second);
    await button(page, 'Zuordnen').click();
    const expected = structuredClone(initialLayout);
    expected.walls[1].furniture[0].locationId = second;
    await persisted(readLayout).toEqual(expected);
    await page.reload();
    await nav(page, 'Vorrat');
    await expect(page.getByRole('heading', { name: 'Fixture kitchen wall – Unterschrank', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Fixture second wall – Unterschrank', exact: true })).toBeVisible();
    await peer.reload();
    await nav(peer, 'Vorrat');
    await expect(peer.getByRole('heading', { name: 'Fixture second wall – Unterschrank', exact: true })).toBeVisible();
    await button(page, 'Meine Küche').click();
    await button(page, 'Fixture second wall').click();
    await expect(cabinet(page, 'Fixture second wall')).toHaveAccessibleName(/Fixture alternate location/);
    await cabinet(page, 'Fixture second wall').click();
    await expect(productsBelowPlan.getByRole('heading', { name: 'Fixture second wall – Unterschrank', exact: true })).toBeVisible();
    expect(await items(households, 'stock')).toEqual(originalStock);
    expect(await items(households, 'location')).toEqual(originalLocations);
    const outsider = await c.client.from('household_items').select('id').eq('household_id', shared.id).eq('kind', 'kitchen_layout');
    expect(outsider.error).toBeNull();
    expect(outsider.data).toEqual([]);
  } finally { await peerContext.close(); }
});

test('kitchen storage objects create and link a pantry location, show contents, and preserve stock on removal', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  const readLayout = async () => (await items(households, 'kitchen_layout'))[0];
  await signIn(page, a);
  await nav(page, 'Vorrat');
  await button(page, 'Meine Küche').click();
  await button(page, 'Küchenlayout bearbeiten').click();
  await button(page, 'Wand bearbeiten').click();
  await page.getByLabel('Name', { exact: true }).fill('Fixture object wall');
  await button(page, 'Wand übernehmen').click();
  await button(page, 'Obstschale hinzufügen').click();
  await button(page, 'Aufbewahrungsobjekt hinzufügen').click();
  await button(page, 'Fixture object wall – Aufbewahrungsobjekt bearbeiten').click();
  await page.getByLabel('Name', { exact: true }).fill('Fixture basket');
  await button(page, 'Möbel übernehmen').click();
  await button(page, 'Küchenlayout speichern').click();
  const bowl = page.getByRole('button', { name: /^Fixture object wall – Obstschale:.*Plan/ });
  await expect(bowl).toHaveAccessibleName(/Fixture object wall – Obstschale.*Fixture object wall – Obstschale/);
  const autoLayout = await readLayout();
  const bowlAuto = autoLayout.walls[0].furniture[0].locationId;
  const basketAuto = autoLayout.walls[0].furniture[1].locationId;
  await bowl.click();
  await button(page, 'Zuordnung ändern').click();
  page.once('dialog', dialog => dialog.accept('Fixture fruit storage'));
  await button(page, 'Neuen Lagerort anlegen').click();
  const select = page.getByRole('combobox', { name: 'Lagerort zuordnen', exact: true });
  const opt = select.getByRole('option', { name: /Fixture fruit storage/ });
  await expect(opt).toHaveCount(1);
  const loc = await opt.getAttribute('value');
  await select.selectOption(loc);
  await button(page, 'Zuordnen').click();
  await expect(bowl).toHaveAccessibleName(/Fixture fruit storage/);
  await persisted(async () => (await items(households, 'location')).some(location => location.id === bowlAuto)).toBe(false);
  const { error } = await a.client.rpc('create_normalized_manual_stock', {
    p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: {
      name: 'Fixture pear', ean: '', locationId: loc, freezerLayoutId: null, freezerBoxId: null,
      stockUnit: 'packages', packSize: 400, packUnit: 'g', closed: 3, opened: 0,
      openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
    }
  });
  expect(error).toBeNull();
  const originalStock = await items(households, 'stock');
  const originalLocations = await items(households, 'location');
  await page.reload();
  await nav(page, 'Vorrat');
  await button(page, 'Meine Küche').click();
  const picker = page.getByRole('combobox', { name: 'Lagerobjekt auswählen' });
  const bowlOption = picker.getByRole('option', { name: /^Fixture object wall – Obstschale/ });
  await picker.selectOption(await bowlOption.getAttribute('value'));
  await expect(page.getByRole('region', { name: 'Produkte der Küche' }).getByText('Fixture pear', { exact: true })).toBeVisible();
  await button(page, 'Küchenlayout bearbeiten').click();
  await button(page, 'Fixture object wall – Obstschale entfernen').click();
  await button(page, 'Küchenlayout speichern').click();
  await persisted(async () => (await readLayout())?.walls[0].furniture).toEqual([
    expect.objectContaining({ type: 'storage-object', name: 'Fixture basket', locationId: basketAuto })
  ]);
  expect(await items(households, 'stock')).toEqual(originalStock);
  expect(await items(households, 'location')).toEqual(originalLocations);
});

test('an open manual pantry draft chooses a mapped cabinet or object without writing before save', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  const makeFurniture = (name, type, x) => ({ id: 'kitchen-furniture:' + randomUUID(), name, type, x, y: 1,
    width: 3, height: 3, color: '#F1E9D7', locationId: null });
  const cabinet = makeFurniture('Fixture cabinet', 'lower-cabinet', 0);
  const bowl = makeFurniture('Fixture bowl', 'fruit-bowl', 5);
  const first = 'loc-' + randomUUID();
  const second = 'loc-' + randomUUID();
  const { error } = await a.client.rpc('save_normalized_kitchen_layout_with_locations', {
    p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: {
      expected: null, next: { id: 'kitchen-layout:household', walls: [
        { id: 'kitchen-wall:' + randomUUID(), name: 'Fixture manual wall', width: 12, height: 8, furniture: [cabinet, bowl] }
      ] }, autoLocations: [{ itemId: cabinet.id, locationId: first }, { itemId: bowl.id, locationId: second }]
    }
  });
  expect(error).toBeNull();
  const before = await items(households, 'stock');
  await signIn(page, a);
  await nav(page, 'Vorrat');
  await button(page, 'Produkt hinzufügen').click();
  const form = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  const destination = form.getByRole('combobox', { name: 'Lagerort', exact: true });
  await form.getByLabel('Produkt', { exact: true }).fill('Fixture manual beans');
  await form.getByLabel('Geschlossene Packungen', { exact: true }).fill('3');
  await form.getByLabel('Füllmenge', { exact: true }).fill('400');
  await form.getByRole('combobox', { name: 'Füllmengeneinheit', exact: true }).selectOption('g');
  await destination.selectOption(second);
  await button(page, 'Meine Küche').click();
  await expect(form).toBeVisible();
  await page.getByRole('button', { name: /^Fixture manual wall – Fixture cabinet:.*Plan/ }).click();
  await expect(destination).toHaveValue(first);
  await destination.selectOption(second);
  const picker = page.getByRole('combobox', { name: 'Lagerobjekt auswählen', exact: true });
  await picker.selectOption('');
  await picker.selectOption(cabinet.id);
  await expect(destination).toHaveValue(first);
  await page.getByRole('button', { name: /^Fixture manual wall – Fixture bowl:.*Plan/ }).click();
  await expect(destination).toHaveValue(second);
  await expect(form.getByLabel('Produkt', { exact: true })).toHaveValue('Fixture manual beans');
  await expect(form.getByLabel('Geschlossene Packungen', { exact: true })).toHaveValue('3');
  await expect(form.getByLabel('Füllmenge', { exact: true })).toHaveValue('400');
  expect(await items(households, 'stock')).toEqual(before);
  await form.getByRole('button', { name: /^(Neues Produkt im Bestand speichern|Im Bestand speichern)$/u }).click();
  await persisted(async () => (await items(households, 'product', 'Fixture manual beans'))[0]).toMatchObject({ name: 'Fixture manual beans', packSize: 400, packUnit: 'g' });
  const [product] = await items(households, 'product', 'Fixture manual beans');
  await persisted(async () => (await items(households, 'stock')).filter(row => row.productId === product.id)).toEqual([
    expect.objectContaining({ locationId: second, closed: 3 })
  ]);
  await page.reload();
  await nav(page, 'Vorrat');
  await button(page, 'Meine Küche').click();
  await page.getByRole('button', { name: /^Fixture manual wall – Fixture bowl:.*Plan/ }).click();
  const cabinetRegion = page.getByRole('region', { name: 'Produkte der Küche' });
  await expect(cabinetRegion.getByText('Fixture manual beans', { exact: true })).toBeVisible();
  const afterCreation = await items(households, 'stock');
  await expect(button(page, 'Barcode scannen')).toBeVisible();
  const add = cabinetRegion.getByRole('button', { name: /Produkt hinzufügen: .*Fixture bowl/u });
  await expect(add).toHaveCount(1);
  await expect(cabinetRegion.locator('.inventory-location-header').getByRole('button', { name: /Produkt hinzufügen: .*Fixture bowl/u })).toBeVisible();
  await expect(cabinetRegion.getByRole('button', { name: /Produkt in .*Fixture bowl scannen/u })).toHaveCount(0);
  await add.click();
  const entry = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  await expect(entry.getByRole('combobox', { name: 'Lagerort', exact: true })).toHaveValue(second);
  await entry.getByLabel('Produkt', { exact: true }).fill('Fixture manual beans');
  await entry.getByRole('button', { name: 'Vorhandenes Produkt verwenden: Fixture manual beans' }).click();
  const existing = page.getByRole('form', { name: 'Bestand für ein vorhandenes Produkt' });
  await expect(existing.getByRole('combobox', { name: 'Zielort', exact: true })).toHaveValue(second);
  await existing.getByRole('button', { name: 'Vorhandenen Bestand bearbeiten' }).click();
  await expect(cabinetRegion.getByLabel('Geschlossene Packungen', { exact: true })).toHaveValue('3');
  expect(await items(households, 'stock')).toEqual(afterCreation);
});

test('two authenticated kitchen writers cannot create orphan automatic locations from the same layout', async ({ households }) => {
  const { a, b, shared } = households;
  const before = await items(households, 'location');
  const build = label => {
    const itemId = 'kitchen-furniture:' + randomUUID();
    const locationId = 'loc-' + randomUUID();
    const next = { id: 'kitchen-layout:household', walls: [{
      id: 'kitchen-wall:' + randomUUID(), name: 'Concurrent wall', width: 10, height: 10,
      furniture: [{ id: itemId, name: label, type: 'fruit-bowl', x: 0, y: 0, width: 3, height: 2,
        color: '#F1E9D7', locationId: null }]
    }] };
    return { locationId, args: { p_household_id: shared.id, p_operation_id: randomUUID(),
      p_payload: { expected: null, next, autoLocations: [{ itemId, locationId }] } } };
  };
  const first = build('First'), second = build('Second');
  const results = await Promise.all([a.client.rpc('save_normalized_kitchen_layout_with_locations', first.args),
    b.client.rpc('save_normalized_kitchen_layout_with_locations', second.args)]);
  const winner = results[0].error ? 1 : 0;
  expect(results[winner].error).toBeNull();
  expect(results[1 - winner].error?.code).toBe('PT409');
  const [stored] = await items(households, 'kitchen_layout');
  const expectedId = [first, second][winner].locationId;
  expect(stored.walls[0].furniture[0].locationId).toBe(expectedId);
  const newLocations = (await items(households, 'location')).filter(location => !before.some(old => old.id === location.id));
  expect(newLocations.map(location => location.id)).toEqual([expectedId]);
  expect(await items(households, 'purchase')).toEqual([]);
  expect(await items(households, 'stock')).toEqual([]);
});
