import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createCloudFixture } from './fixtures.mjs';

const test = base.extend({
  // Playwright requires an object destructuring pattern for fixture dependencies.
  // eslint-disable-next-line no-empty-pattern
  households: [async ({}, provide) => {
    const fixture = createCloudFixture(process.env, createClient);
    try {
      await provide(await fixture.setup());
    } finally {
      await fixture.cleanup();
    }
  }, { timeout: 60_000 }]
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const productName = 'Fictional cloud lentils';

async function openInventory(page, user) {
  await page.goto('/');
  await page.getByLabel('E-Mail-Adresse', { exact: true }).fill(user.email);
  await page.getByLabel('Passwort', { exact: true }).fill(user.password);
  await button(page, 'Anmelden').click();
  await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Heute', exact: true })).toBeVisible({ timeout: 15_000 });
  await navigateInventory(page);
}

async function navigateInventory(page) {
  await page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Vorrat', exact: true }).click({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Vorrat', exact: true })).toBeVisible({ timeout: 15_000 });
}

async function createProduct(page, name = productName) {
  await button(page, 'Manuell hinzufügen').click();
  await page.getByLabel('Produkt', { exact: true }).fill(name);
  await page.getByRole('combobox', { name: 'Lagerort', exact: true }).selectOption({ label: 'Schrank 1' });
  await page.getByLabel('Geschlossene Packungen', { exact: true }).fill('2');
  await page.getByLabel('Geöffnete Packungen', { exact: true }).fill('1');
  await page.getByRole('combobox', { name: 'Einheit', exact: true }).selectOption({ label: 'Packungen' });
  await button(page, 'Im Bestand speichern').click();
}

async function expectProduct(page, name = productName) {
  const toggle = button(page, 'Lagerort Schrank 1');
  await expect(toggle).toBeVisible({ timeout: 20_000 });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  const region = page.getByRole('region', { name: 'Schrank 1', exact: true });
  await expect(region.getByText(name, { exact: true })).toBeVisible({ timeout: 20_000 });
  return region;
}

async function expectQuantities(page, closed, opened, name = productName) {
  const region = await expectProduct(page, name);
  const product = region.locator('.inventory-product').filter({
    has: page.getByText(name, { exact: true })
  });
  await expect(product.locator('[title="Geschlossen"] b')).toHaveText(String(closed), { timeout: 20_000 });
  await expect(product.locator('[title="Geöffnet"] b')).toHaveText(String(opened), { timeout: 20_000 });
}

test('shares a newly created pantry product between authenticated browsers without reload', async ({ browser, page, households }) => {
  const { a, b } = households;
  const second = await browser.newContext(contextOptions(test.info().project.use));
  try {
    const peer = await second.newPage();
    await test.step('Open inventory as A', () => openInventory(page, a));
    await test.step('Open inventory as B', () => openInventory(peer, b));
    await test.step('Create product as A', async () => {
      await expect(peer.getByText(productName, { exact: true })).toHaveCount(0);
      await createProduct(page);
      await expectProduct(page);
    });
    await test.step('Receive product as B', () => expectQuantities(peer, 2, 1));
  } finally {
    await second.close();
  }
});

test('MU-04 to MU-07: synchronizes updates and deletion, persists changes and isolates households', async ({ browser, page, households }) => {
  test.setTimeout(180_000);
  const { a, b, c } = households;
  const second = await browser.newContext(contextOptions(test.info().project.use));
  try {
    const peer = await second.newPage();
    await test.step('Open shared inventory in independent sessions', async () => {
      await openInventory(page, a);
      await openInventory(peer, b);
      await createProduct(page);
      await expectQuantities(page, 2, 1);
      await expectQuantities(peer, 2, 1);
    });
    await test.step('MU-04: consume a package as B and receive the update as A', async () => {
      await button(peer, `Geöffnete Packung verbrauchen: ${productName}`).click();
      await expectQuantities(peer, 2, 0);
      await expectQuantities(page, 2, 0);
    });
    await test.step('MU-06: reload A and verify the persisted quantities', async () => {
      await page.reload();
      await expect(page.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 20_000 });
      await navigateInventory(page);
      await expectQuantities(page, 2, 0);
    });
    await test.step('MU-07: isolated user cannot see the shared product', async () => {
      const third = await browser.newContext(contextOptions(test.info().project.use));
      try {
        const outsider = await third.newPage();
        await openInventory(outsider, c);
        const toggle = button(outsider, 'Lagerort Schrank 1');
        await expect(toggle).toBeVisible({ timeout: 20_000 });
        if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(outsider.getByText(productName, { exact: true })).toHaveCount(0);
        await expectQuantities(page, 2, 0);
      } finally {
        await third.close();
      }
    });
    await test.step('MU-05: delete as A and receive deletion as B without reload', async () => {
      await button(page, `${productName} Aktionen`).click();
      page.once('dialog', dialog => dialog.accept());
      await button(page, `${productName} löschen`).click();
      await expect(page.getByText(productName, { exact: true })).toHaveCount(0, { timeout: 20_000 });
      await expect(peer.getByText(productName, { exact: true })).toHaveCount(0, { timeout: 20_000 });
    });
    await test.step('MU-06: reload B and verify deletion persists', async () => {
      await peer.reload();
      await expect(peer.getByText('Synchronisiert', { exact: true })).toBeVisible({ timeout: 20_000 });
      await navigateInventory(peer);
      const toggle = button(peer, 'Lagerort Schrank 1');
      await expect(toggle).toBeVisible({ timeout: 20_000 });
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(peer.getByText(productName, { exact: true })).toHaveCount(0);
    });
  } finally {
    await second.close();
  }
});

async function readStock(user, householdId, name) {
  const { data, error } = await user.client.from('household_items')
    .select('id,data').eq('household_id', householdId).eq('kind', 'stock')
    .eq('data->>name', name).single();
  expect(error).toBeNull();
  return data;
}

async function expectStoredStock(user, householdId, name, closed, opened) {
  const row = await readStock(user, householdId, name);
  expect(row.data).toMatchObject({ name, closed, opened });
  return row.id;
}

test('MU-08: concurrent inventory operations preserve stock and reject overspending', async ({ browser, page, households }) => {
  test.setTimeout(180_000);
  const { a, b, shared } = households;
  const second = await browser.newContext(contextOptions(test.info().project.use));
  try {
    const peer = await second.newPage();
    await openInventory(page, a);
    await openInventory(peer, b);
    await test.step('Create different products concurrently', async () => {
      await Promise.all([createProduct(page), createProduct(peer, 'Fictional cloud rice')]);
      for (const name of [productName, 'Fictional cloud rice']) {
        await expectQuantities(page, 2, 1, name);
        await expectQuantities(peer, 2, 1, name);
        await expectStoredStock(a, shared.id, name, 2, 1);
      }
    });
    await test.step('Consume two closed packages concurrently through the UI', async () => {
      const label = `Geschlossene Packung verbrauchen: ${productName}`;
      await Promise.all([button(page, label).click(), button(peer, label).click()]);
      await expectQuantities(page, 0, 1);
      await expectQuantities(peer, 0, 1);
      await expectStoredStock(a, shared.id, productName, 0, 1);
    });
    await test.step('Compete for the last opened package using authenticated RPCs', async () => {
      const itemId = await expectStoredStock(a, shared.id, productName, 0, 1);
      const operationIds = [randomUUID(), randomUUID()];
      const results = await Promise.all([a, b].map((user, index) =>
        user.client.rpc('adjust_inventory_quantity', {
          p_household_id: shared.id,
          p_operation_id: operationIds[index],
          p_item_id: itemId,
          p_quantity: 'opened',
          p_delta: -1
        })
      ));
      const accepted = results.filter(result => !result.error);
      const rejected = results.filter(result => result.error);
      expect(accepted).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].error.code).toBe('22023');
      expect(accepted[0].data.item.opened).toBe(0);
      const { data: movements, error } = await a.client.from('household_items')
        .select('id,data').eq('household_id', shared.id).eq('kind', 'log')
        .in('id', operationIds.map(id => `op:${id}`));
      expect(error).toBeNull();
      expect(movements).toHaveLength(1);
      expect(movements[0].id).toBe(accepted[0].data.movement.id);
      await expectStoredStock(a, shared.id, productName, 0, 0);
      await expectQuantities(page, 0, 0);
      await expectQuantities(peer, 0, 0);
    });
  } finally {
    await second.close();
  }
});

test.describe('Opt-in timeout regression', () => {
  test.skip(process.env.E2E_VERIFY_TIMEOUT_CLEANUP !== 'true', 'Opt-in timeout regression');
  test('cleans up cloud households after an intentional timeout', async ({ households }) => {
    expect(households.shared.id).toBeTruthy();
    expect(households.isolated.id).toBeTruthy();
    test.setTimeout(1_000);
    await new Promise(() => {});
  });
});

function contextOptions(use) {
  const { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale } = use;
  return { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, serviceWorkers: 'block' };
}
