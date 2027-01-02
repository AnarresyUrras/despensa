import { test, expect } from './local-fixtures.js';

const key = 'vorratsmanager:v2:demo';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const readDemo = page => page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key);
const oldName = 'Schrank 1';
const longName = 'Backzutaten und Lebensmittel im oberen Vorratsschrank neben dem Fenster';
const wallName = 'Fensterwand mit besonders langem Namen';
const furnitureName = 'Unterschrank mit besonders langem Namen';

async function openInventory(page) {
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Vorrat', exact: true }).click();
}

test('renames a mapped pantry location with a readable native selector and stable identity', async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === 'chromium-mobile';
  await page.setViewportSize(mobile ? { width: 360, height: 800 } : { width: 1280, height: 720 });
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await openInventory(page);
  await page.evaluate(({ key, oldName, wallName, furnitureName }) => {
    const data = JSON.parse(localStorage.getItem(key));
    const id = data.categories.find(location => location.name === oldName).id;
    data.kitchenLayouts = [{ id: 'kitchen-layout:household', walls: [{
      id: 'wall-fixture', name: wallName, width: 16, height: 10,
      furniture: [{ id: 'cab-fixture', name: furnitureName, locationId: id, type: 'lower-cabinet',
        color: '#AABBCC', x: 1, y: 1, width: 3, height: 3 }]
    }] }];
    localStorage.setItem(key, JSON.stringify(data));
  }, { key, oldName, wallName, furnitureName });
  await page.reload();
  await openInventory(page);
  await expect(page.getByRole('heading', { name: wallName + ' – ' + furnitureName, exact: true })).toBeVisible();
  await button(page, 'Manuell hinzufügen').click();
  const manual = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  const selector = manual.getByRole('combobox', { name: 'Lagerort' });
  const id = (await readDemo(page)).categories.find(location => location.name === oldName).id;
  await selector.selectOption(id);
  await expect(selector).toHaveAccessibleDescription(wallName + ' – ' + furnitureName + ' · ' + oldName);
  await expect(selector.locator('optgroup').filter({ has: page.locator('option[value="' + id + '"]') })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  await manual.getByLabel('Produkt', { exact: true }).fill('Fictional oats');
  await manual.getByRole('button', { name: 'Im Bestand speichern' }).click();
  const before = await readDemo(page);
  if (mobile) await button(page, 'Lagerort ' + wallName + ' – ' + furnitureName + ' Aktionen').click();
  await button(page, 'Lagerort ' + wallName + ' – ' + furnitureName + ' umbenennen').click();
  const rename = page.getByRole('form', { name: 'Lagerort umbenennen' });
  await expect(rename.getByLabel('Neuer Name')).toHaveValue(oldName);
  await rename.getByLabel('Neuer Name').fill(longName);
  await rename.getByRole('button', { name: 'Speichern' }).click();
  await expect(rename).toHaveCount(0);
  await expect.poll(async () => (await readDemo(page)).categories.find(location => location.id === id).name).toBe(longName);
  const after = await readDemo(page);
  expect(after.kitchenLayouts).toEqual(before.kitchenLayouts);
  expect(after.stock).toEqual(before.stock.map(item => ({ ...item, location: longName })));
  await page.reload();
  await openInventory(page);
  await expect(page.getByRole('heading', { name: wallName + ' – ' + furnitureName, exact: true })).toBeVisible();
  await button(page, 'Manuell hinzufügen').click();
  await selector.selectOption(id);
  await expect(selector).toHaveAccessibleDescription(wallName + ' – ' + furnitureName + ' · ' + longName);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

test('manual product entry groups and orders pantry destinations by assigned wall on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  const ids = await page.evaluate(storageKey => {
    const data = JSON.parse(localStorage.getItem(storageKey));
    const first = data.categories.find(location => location.name === 'Schrank 1');
    const second = data.categories.find(location => location.name === 'Schrank 2');
    const third = { id: 'cat:fictional-wall-test', name: 'Fictitious cabinet' };
    data.categories.push(third);
    const item = (id, name, locationId, x) => ({ id, name, locationId, type: 'lower-cabinet', color: '#AABBCC', x, y: 1, width: 3, height: 3 });
    data.kitchenLayouts = [{ id: 'kitchen-layout:household', walls: [
      { id: 'z-wall', name: 'Z Wall', width: 16, height: 10, furniture: [item('z10','Schrank 10', second.id, 1), item('z2','Schrank 2', first.id, 5)] },
      { id: 'a-wall', name: 'A Wall', width: 16, height: 10, furniture: [item('a1','Regal', third.id, 1)] }
    ] }];
    localStorage.setItem(storageKey, JSON.stringify(data));
    return { first: first.id, second: second.id, third: third.id };
  }, key);
  await page.reload();
  await openInventory(page);
  const before = await readDemo(page);
  await button(page, 'Manuell hinzufügen').click();
  const manual = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  const selector = manual.getByRole('combobox', { name: 'Lagerort' });
  const groups = await selector.locator('optgroup').evaluateAll(nodes => nodes.map(group => ({ label: group.label, ids: Array.from(group.querySelectorAll('option'), o => o.value) })));
  expect(groups.slice(0, 2)).toEqual([{ label: 'A Wall', ids: [ids.third] }, { label: 'Z Wall', ids: [ids.first, ids.second] }]);
  await selector.selectOption(ids.second);
  await expect(selector).toHaveValue(ids.second);
  expect((await readDemo(page)).stock).toEqual(before.stock);
  await manual.getByLabel('Produkt', { exact: true }).fill('Fictional beans for wall grouping');
  await manual.getByRole('button', { name: 'Im Bestand speichern' }).click();
  await expect.poll(async () => (await readDemo(page)).stock.find(item => item.name === 'Fictional beans for wall grouping')?.location).toBe('Schrank 2');
  expect((await readDemo(page)).kitchenLayouts).toEqual(before.kitchenLayouts);
});
