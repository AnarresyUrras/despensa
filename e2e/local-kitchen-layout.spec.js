import { test, expect } from './local-fixtures.js';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const kitchen = page => page.getByRole('region', { name: 'Meine Küche – Wandansicht' });

async function openKitchen(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Vorrat', exact: true }).click();
  await button(page, 'Meine Küche').click();
  await expect(kitchen(page)).toBeVisible();
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 1893, height: 881 }]) {
  test(`desktop kitchen fits the complete wall alongside the selected cabinet panel at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Desktop viewport contract');
    await page.setViewportSize(viewport);
    await openKitchen(page);

    const wall = kitchen(page).locator('.kitchen-elevation-stage');
    const picker = kitchen(page).getByRole('combobox', { name: 'Möbel auswählen' });
    const panel = kitchen(page).getByRole('region', { name: 'Produkte der Küche' });
    const cupboard = picker.getByRole('option', { name: /^Küchenwand 1 – Unterschrank ·/ });
    const mapCupboard = kitchen(page).getByRole('button', { name: /^Küchenwand 1 – Unterschrank:.*Plan/ });
    await expect(wall).toBeVisible();
    await expect(picker).toBeVisible();
    await expect(panel.getByText(/Wähle ein Möbel im Küchenplan/)).toBeVisible();
    await expect(kitchen(page).locator('.kitchen-side-panel, details.kitchen-furniture-alternative')).toHaveCount(0);
    await expect(button(page, 'Barcode scannen')).toBeHidden();
    await expect(button(page, 'Manuell hinzufügen')).toBeHidden();
    const kitchenTab = await button(page, 'Meine Küche').boundingBox();
    const stockTab = await button(page, 'Bestand').boundingBox();
    expect(Math.abs(kitchenTab.y - stockTab.y)).toBeLessThan(8);
    const wallSelector = await button(page, 'Küchenwand 1').boundingBox();
    const edit = await button(page, 'Küchenlayout bearbeiten').boundingBox();
    expect(Math.abs(wallSelector.y - edit.y)).toBeLessThan(8);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const wallRect = await wall.boundingBox();
    const cupboardRect = await panel.boundingBox();
    expect(wallRect.y).toBeGreaterThanOrEqual(0);
    expect(wallRect.y + wallRect.height).toBeLessThanOrEqual(viewport.height);
    expect(cupboardRect.x).toBeGreaterThanOrEqual(wallRect.x + wallRect.width);
    expect(cupboardRect.y).toBeLessThan(wallRect.y + wallRect.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

    const value = await cupboard.getAttribute('value');
    await picker.selectOption(value);
    await expect(mapCupboard).toHaveAttribute('aria-pressed', 'true');
    await expect(picker).toHaveValue(value);
    await expect(panel.getByRole('heading', { name: 'Küchenwand 1 – Unterschrank', exact: true })).toBeVisible();
    await button(page, 'Küchenwand 2').click();
    await expect(picker.getByRole('option', { name: /^Küchenwand 2 – Hochschrank ·/ })).toHaveCount(1);
    const secondWall = await wall.boundingBox();
    expect(secondWall.y + secondWall.height).toBeLessThanOrEqual(viewport.height);
    await button(page, 'Bestand').click();
    await expect(kitchen(page)).toBeHidden();
    await expect(button(page, 'Barcode scannen')).toBeVisible();
    await expect(button(page, 'Manuell hinzufügen')).toBeVisible();
  });
}

test('mobile provides a compact cabinet selector and wall selection without a redundant list', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'Mobile layout contract');
  await openKitchen(page);
  const wall = kitchen(page).locator('.kitchen-elevation-stage');
  const picker = kitchen(page).getByRole('combobox', { name: 'Möbel auswählen' });
  await expect(wall).toBeVisible();
  await expect(kitchen(page).locator('.kitchen-side-panel, details.kitchen-furniture-alternative')).toHaveCount(0);
  await expect(picker).toBeVisible();
  const cupboard = picker.getByRole('option', { name: /^Küchenwand 1 – Unterschrank ·/ });
  await picker.selectOption(await cupboard.getAttribute('value'));
  await expect(kitchen(page).getByRole('button', { name: /^Küchenwand 1 – Unterschrank:.*Plan/ })).toHaveAttribute('aria-pressed', 'true');
  const viewport = page.viewportSize();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  await button(page, 'Küchenwand 2').click();
  await expect(kitchen(page).getByRole('button', { name: /^Küchenwand 2 – Hochschrank:.*Plan/ })).toBeVisible();
});


test('mapped cupboard shows an alphabetical compact list beside desktop and below mobile without inner scroll', async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === 'chromium-mobile';
  await page.setViewportSize(mobile ? { width: 360, height: 800 } : { width: 1490, height: 770 });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Vorrat', exact: true }).click();
  await page.evaluate(() => {
    const key = 'vorratsmanager:v2:demo';
    const data = JSON.parse(localStorage.getItem(key));
    const first = data.categories.find(row => row.name === 'Schrank 1');
    const second = data.categories.find(row => row.name === 'Schrank 2');
    data.stock = [
      { id: 'fixture-rice', name: 'Fictional rice', location: first.name, closed: 3, opened: 1, unit: 'Packungen' },
      { id: 'fixture-pasta', name: 'Fictional pasta', location: first.name, closed: 2, opened: 0, unit: 'Packungen' },
      { id: 'fixture-loose', name: 'Zzz fictional loose item with a very long product name for wrapping on mobile', location: first.name, closed: 0, opened: 0, unit: 'Stück' },
      { id: 'fixture-oats', name: 'Fictional oats', location: second.name, closed: 1, opened: 0, unit: 'Packungen' }
    ];
    data.kitchenLayouts = [{ id: 'kitchen-layout:household', walls: [{
      id: 'fixture-wall', name: 'Fixture wall', width: 16, height: 10, furniture: [
        { id: 'fixture-cabinet-a', name: 'Schrank 1', type: 'lower-cabinet', color: '#AABBCC', x: 1, y: 1, width: 6, height: 6, locationId: first.id },
        { id: 'fixture-cabinet-b', name: 'Second cupboard', type: 'lower-cabinet', color: '#E3D4B9', x: 8, y: 1, width: 6, height: 6, locationId: second.id }
      ]
    }] }];
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Vorrat', exact: true }).click();
  await button(page, 'Meine Küche').click();
  const before = await page.evaluate(() => localStorage.getItem('vorratsmanager:v2:demo'));
  const first = kitchen(page).getByRole('button', { name: /^Fixture wall – Schrank 1:.*Plan/ });
  const second = kitchen(page).getByRole('button', { name: /^Fixture wall – Second cupboard:.*Plan/ });
  const results = kitchen(page).getByRole('region', { name: 'Produkte der Küche' });
  await expect(results.getByText(/Wähle ein Möbel im Küchenplan/)).toBeVisible();
  await expect(results.locator('.inventory-product:visible')).toHaveCount(0);
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAttribute('aria-controls', await results.getAttribute('id'));
  const products = results.locator('.kitchen-stock-item');
  await expect(results.getByRole('heading', { name: 'Fixture wall – Schrank 1', exact: true })).toHaveCount(1);
  await expect(results.getByRole('heading', { name: 'Fixture wall – Schrank 1', exact: true, level: 3 })).toBeVisible();
  await expect(products).toHaveCount(3);
  await expect(products.locator('.kitchen-stock-toggle .sc-name')).toHaveText(['Fictional pasta', 'Fictional rice','Zzz fictional loose item with a very long product name for wrapping on mobile']);
  await expect(products.locator('.kitchen-stock-count--closed > span:first-of-type')).toHaveText(['2','3','0']);
  await expect(products.locator('.kitchen-stock-count--opened > span:first-of-type')).toHaveText(['0','1','0']);
  await expect(products.nth(1).locator('.kitchen-stock-toggle')).toHaveAccessibleDescription(/3 geschlossen 1 geöffnet/u);
  await expect(results.locator('.inventory-product:visible')).toHaveCount(0);
  const search = results.getByRole('searchbox', { name: 'In diesem Möbel suchen…' });
  await search.fill('RIC');
  await expect(products.locator('.kitchen-stock-toggle .sc-name')).toHaveText(['Fictional rice']);
  await expect(results.getByText('Fictional pasta', { exact: true })).toHaveCount(0);
  await search.fill('');
  await expect(products).toHaveCount(3);
  await button(results, 'Produkt ein- oder ausklappen: Fictional rice').click();
  await expect(results.locator('.inventory-product:visible')).toHaveCount(1);
  await expect(products.nth(1).locator('.kitchen-stock-counts')).toHaveCount(0);
  await expect(button(results, 'Geschlossene Packung verbrauchen: Fictional rice')).toBeEnabled();
  await button(results, 'Produkt ein- oder ausklappen: Fictional rice').click();
  await expect(results.locator('.inventory-product:visible')).toHaveCount(0);
  await expect(results.getByText('Fictional rice', { exact: true })).toBeVisible();
  await expect(results.getByText('Fictional pasta', { exact: true })).toBeVisible();
  await expect(results.getByText('Fictional oats', { exact: true })).toHaveCount(0);
  const planRect = await kitchen(page).locator('.kitchen-elevation-stage').boundingBox();
  const resultsRect = await results.boundingBox();
  const inventoryRect = await results.locator('.inventory-location').boundingBox();
  const controlsRect = await results.locator('.kitchen-selected-context').boundingBox();
  expect(Math.abs(inventoryRect.y - resultsRect.y)).toBeLessThanOrEqual(2);
  expect(controlsRect.y).toBeGreaterThanOrEqual(inventoryRect.y + inventoryRect.height);
  await expect(kitchen(page).locator('.kitchen-side-panel, details.kitchen-furniture-alternative')).toHaveCount(0);
  expect(await results.evaluate(node => ['auto', 'scroll'].includes(getComputedStyle(node).overflowY))).toBe(false);
  if (!mobile) {
    const stage = await kitchen(page).locator('.kitchen-stage-panel').boundingBox();
    expect(resultsRect.x).toBeGreaterThanOrEqual(stage.x + stage.width);
    expect(Math.abs(resultsRect.y - stage.y)).toBeLessThanOrEqual(2);
    const a = await products.nth(0).boundingBox();
    const b = await products.nth(1).boundingBox();
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(2);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
  } else {
    expect(resultsRect.y).toBeGreaterThanOrEqual(planRect.y + planRect.height);
    const a = await products.nth(0).boundingBox();
    const b = await products.nth(1).boundingBox();
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(2);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
  }
  await second.click();
  await expect(results.locator('.kitchen-stock-item')).toHaveCount(1);
  await expect(search).toHaveValue('');
  await expect(results.getByText('Fictional oats', { exact: true })).toBeVisible();
  await expect(results.getByText('Fictional rice', { exact: true })).toHaveCount(0);
  await expect(results.getByRole('heading', { name: 'Fixture wall – Second cupboard', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  expect(await page.evaluate(() => localStorage.getItem('vorratsmanager:v2:demo'))).toBe(before);
});

test('kitchen object can create a named storage location and remain selectable in the plan', async ({ page }) => {
  await openKitchen(page);
  await button(page, 'Küchenlayout bearbeiten').click();
  await button(page, 'Wand bearbeiten').click();
  await page.getByLabel('Name', { exact: true }).fill('Fixture countertop');
  await button(page, 'Wand übernehmen').click();
  await button(page, 'Obstschale hinzufügen').click();
  await button(page, 'Küchenlayout speichern').click();
  const bowl = kitchen(page).getByRole('button', { name: /^Fixture countertop – Obstschale:.*Plan/ });
  await expect(bowl).toHaveAccessibleName(/Fixture countertop – Obstschale.*Fixture countertop – Obstschale/);
  await bowl.click();
  await button(page, 'Zuordnung ändern').click();
  page.once('dialog', dialog => dialog.accept('Fictional bowl location'));
  await button(page, 'Neuen Lagerort anlegen').click();
  const select = page.getByRole('combobox', { name: 'Lagerort zuordnen', exact: true });
  const opt = select.getByRole('option', { name: /Fictional bowl location/ });
  await expect(opt).toHaveCount(1);
  await select.selectOption(await opt.getAttribute('value'));
  await button(page, 'Zuordnen').click();
  await expect(bowl).toHaveAccessibleName(/Fictional bowl location/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')).categories
    .some(location => location.name === 'Fixture countertop – Obstschale'))).toBe(false);
  await expect(kitchen(page).getByRole('combobox', { name: 'Lagerobjekt auswählen' })).toBeVisible();
  await expect(kitchen(page).getByRole('region', { name: 'Produkte der Küche' })
    .getByRole('heading', { name: 'Fixture countertop – Obstschale', exact: true })).toBeVisible();
});

test('manual product draft follows explicit cabinet clicks without saving until submitted', async ({ page }) => {
  await openKitchen(page);
  const ids = await page.evaluate(() => {
    const key = 'vorratsmanager:v2:demo';
    const data = JSON.parse(localStorage.getItem(key));
    const first = data.categories.find(row => row.name === 'Schrank 1');
    const second = data.categories.find(row => row.name === 'Schrank 2');
    data.kitchenLayouts = [{ id: 'kitchen-layout:household', walls: [{
      id: 'fixture-wall', name: 'Fixture wall', width: 16, height: 10, furniture: [
        { id: 'fixture-cabinet-a', name: 'Fixture cabinet', type: 'lower-cabinet', color: '#AABBCC', x: 1, y: 1, width: 4, height: 4, locationId: first.id },
        { id: 'fixture-cabinet-b', name: 'Fixture bowl', type: 'fruit-bowl', color: '#E3D4B9', x: 6, y: 1, width: 3, height: 2, locationId: second.id },
        { id: 'fixture-unmapped', name: 'Unmapped cabinet', type: 'lower-cabinet', color: '#E3D4B9', x: 10, y: 1, width: 4, height: 4, locationId: null }
      ]
    }] }];
    localStorage.setItem(key, JSON.stringify(data));
    return [first.id, second.id];
  });
  await page.reload();
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Vorrat', exact: true }).click();
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')).stock);
  await button(page, 'Manuell hinzufügen').click();
  const form = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  const location = form.getByRole('combobox', { name: 'Lagerort', exact: true });
  await location.selectOption(ids[0]);
  await form.getByLabel('Produkt', { exact: true }).fill('Fixture manual beans');
  await form.getByLabel('Geschlossene Packungen', { exact: true }).fill('3');
  await button(page, 'Meine Küche').click();
  await expect(form).toBeVisible();
  const plan = name => kitchen(page).getByRole('button', { name: new RegExp(`^Fixture wall – ${name}:.*Plan`) });
  await plan('Fixture bowl').click();
  await expect(location).toHaveValue(ids[1]);
  await expect(form.getByLabel('Produkt', { exact: true })).toHaveValue('Fixture manual beans');
  await expect(form.getByLabel('Geschlossene Packungen', { exact: true })).toHaveValue('3');
  await location.selectOption(ids[0]);
  await plan('Unmapped cabinet').click();
  await expect(location).toHaveValue(ids[0]);
  await kitchen(page).getByRole('combobox', { name: 'Lagerobjekt auswählen', exact: true }).selectOption('fixture-cabinet-b');
  await expect(location).toHaveValue(ids[1]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')).stock)).toEqual(before);
  await button(form, 'Im Bestand speichern').click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')).stock)).toEqual([
    ...before, expect.objectContaining({ name: 'Fixture manual beans', location: 'Schrank 2', closed: 3 })
  ]);
});
