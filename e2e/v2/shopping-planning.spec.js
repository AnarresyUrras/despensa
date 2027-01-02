import { revealCompleted } from '../shopping-disclosure.mjs';
import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shopping = (client, hid) => client.from('household_items').select('id,data')
  .eq('household_id', hid).eq('kind', 'shopping');
const item = (page, name) => page.locator('.shopping-row').filter({
  has: page.getByText(name, { exact: true })
});
const dayInBerlin = offset => {
  const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const day = new Date(localDay + 'T12:00Z');
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
};

async function rpc(client, functionName, args) {
  const { data, error } = await client.rpc(functionName, args);
  expect(error, functionName).toBeNull();
  return data;
}

async function rows(query) {
  const { data, error } = await query;
  expect(error).toBeNull();
  return data;
}

async function addItem(page, name) {
  await page.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true }).fill(name);
  await button(page, 'Hinzufügen').click();
  await expect(button(page, name + ' abhaken')).toBeEnabled();
}

test('v2 shopping: add, rename, change quantity, check, uncheck, delete and clear', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  await signIn(page, a);
  await nav(page, 'Einkaufsliste');

  await addItem(page, 'Reis');
  await button(page, 'Reis Aktionen').click();
  await button(page, 'Reis bearbeiten').click();
  await page.getByLabel('Produkt', { exact: true }).fill('Basmatireis');
  await page.getByLabel('Menge', { exact: true }).fill('3');
  await button(page, 'Speichern').click();
  await expect(button(page, 'Basmatireis abhaken')).toBeEnabled();
  await expect(item(page, 'Basmatireis').locator('.shopping-row-quantity')).toHaveText('3');
  await button(page, 'Basmatireis Menge erhöhen').click();
  await expect(item(page, 'Basmatireis').locator('.shopping-row-quantity')).toHaveText('4');
  await button(page, 'Basmatireis Menge verringern').click();
  await expect(item(page, 'Basmatireis').locator('.shopping-row-quantity')).toHaveText('3');
  await button(page, 'Basmatireis abhaken').click();
  await revealCompleted(page);
  await expect(button(page, 'Basmatireis abhaken aufheben')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Basmatireis abhaken aufheben').click();
  await expect(button(page, 'Basmatireis abhaken')).toHaveAttribute('aria-pressed', 'false');

  await button(page, 'Basmatireis Aktionen').click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Basmatireis entfernen').click();
  await expect(item(page, 'Basmatireis')).toHaveCount(0);
  await addItem(page, 'Bohnen');
  await addItem(page, 'Hafer');
  await button(page, 'Bohnen abhaken').click();
  await revealCompleted(page);
  await expect(button(page, 'Bohnen abhaken aufheben')).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Erledigtes aufräumen (1)').click();
  await expect(item(page, 'Bohnen')).toHaveCount(0);
  await expect(button(page, 'Hafer abhaken')).toBeEnabled();
  await expect.poll(async () => (await rows(shopping(a.client, shared.id))).map(row => row.data.name)).toEqual(['Hafer']);
});

test('v2 shopping updates immediately in another signed-in browser without manual reload', async ({ page, browser, households }) => {
  const { a, b, c, shared } = households;
  await signIn(page, a);
  await nav(page, 'Einkaufsliste');
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'de-DE' });
  try {
    const peer = await peerContext.newPage();
    await signIn(peer, b);
    await nav(peer, 'Einkaufsliste');
    await expect(item(peer, 'Geteilte Linsen')).toHaveCount(0);
    const pageNavigations = [];
    const peerNavigations = [];
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) pageNavigations.push(frame.url()); });
    peer.on('framenavigated', frame => { if (frame === peer.mainFrame()) peerNavigations.push(frame.url()); });
    const peerDraft = peer.getByRole('textbox', { name: 'Produkt hinzufügen', exact: true });
    await peerDraft.fill('Fictional unsaved draft');
    await addItem(page, 'Geteilte Linsen');
    await expect(button(peer, 'Geteilte Linsen abhaken')).toBeEnabled({ timeout: 10_000 });
    await expect(peerDraft).toHaveValue('Fictional unsaved draft');
    expect((await rows(shopping(a.client, shared.id))).some(row => row.data.name === 'Fictional unsaved draft')).toBe(false);
    await peerDraft.clear();
    await button(peer, 'Geteilte Linsen abhaken').click();
    await revealCompleted(page);
    await expect(button(page, 'Geteilte Linsen abhaken aufheben')).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    expect(pageNavigations).toEqual([]);
    expect(peerNavigations).toEqual([]);
    expect(await rows(shopping(c.client, shared.id))).toEqual([]);
    await peer.reload();
    await nav(peer, 'Einkaufsliste');
    await revealCompleted(peer);
    await expect(button(peer, 'Geteilte Linsen abhaken aufheben')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await peerContext.close();
  }
});

test('v2 consumption alert adds linked restock; check/uncheck leaves stock unchanged and a partial purchase credits only one unit', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  const hid = shared.id;
  const locations = await rows(a.client.from('household_items').select('id,data').eq('household_id', hid).eq('kind', 'location'));
  const cabinet = locations.find(location => location.data.type === 'cabinet' && location.data.number === 1);
  expect(cabinet).toBeDefined();
  const created = await rpc(a.client, 'create_normalized_manual_stock', {
    p_household_id: hid, p_operation_id: randomUUID(), p_payload: {
      name: 'Vorratsbohnen', ean: '', locationId: cabinet.id, freezerLayoutId: null, freezerBoxId: null,
      stockUnit: 'cans', packSize: 400, packUnit: 'g', closed: 3, opened: 0,
      openedRemaining: null, remainingEstimated: false, min: 1, expiry: ''
    }
  });
  const stockId = created.stockId;
  expect(stockId).toBeTruthy();
  await rpc(a.client, 'save_inventory_consumption_rule_checked', {
    p_household_id: hid, p_stock_id: stockId, p_expected_unit: 'cans',
    p_expected_revision: null, p_rule: {
      startDate: dayInBerlin(0), quantity: 2, interval: 1, intervalUnit: 'day',
      minimumStock: 7, enabled: true, notificationsEnabled: true
    }
  });
  const stockCount = async () => (await rows(a.client.from('household_items').select('data')
    .eq('household_id', hid).eq('id', stockId).single())).data.closed;
  await signIn(page, a);
  await nav(page, 'Vorrat');
  const cupboard = button(page, 'Lagerort Schrank 1');
  await expect(cupboard).toBeVisible();
  if (await cupboard.getAttribute('aria-expanded') === 'false') await cupboard.click();
  const card = page.locator('.inventory-product').filter({ has: page.getByText('Vorratsbohnen', { exact: true }) });
  await button(card, 'Automatischer Verbrauch: Vorratsbohnen').click();
  await button(card, 'Auf die Einkaufsliste').click();
  await expect(card.getByText('Auf der Einkaufsliste', { exact: true })).toBeVisible();

  await nav(page, 'Einkaufsliste');
  await button(page, 'Vorratsbohnen abhaken').click();
  await revealCompleted(page);
  await expect(button(page, 'Vorratsbohnen abhaken aufheben')).toBeEnabled();
  expect(await stockCount()).toBe(3);
  await button(page, 'Vorratsbohnen abhaken aufheben').click();
  await expect(button(page, 'Vorratsbohnen abhaken')).toBeEnabled();
  expect(await stockCount()).toBe(3);
  await button(page, 'Kauf erfassen').click();
  const review = page.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
  await review.getByLabel('Gekaufte Einheiten (Dosen)').fill('1');
  await expect(review.getByRole('status')).toContainText('1 Dosen');
  await button(review, 'Einkauf bestätigen').click();
  await expect(review).toHaveCount(0);
  await expect(button(page, 'Vorratsbohnen abhaken')).toBeEnabled();
  await expect.poll(stockCount).toBe(4);
  const restock = await rows(shopping(a.client, hid));
  expect(restock).toHaveLength(1);
  expect(restock[0].id).toMatch(/^restock:/u);
  expect(restock[0].data).toMatchObject({ stockId, qty: 1, done: false });
  expect(await rows(a.client.from('household_items').select('id').eq('household_id', hid).eq('kind', 'purchase'))).toEqual([]);
});

test('v2 meal calendar creates, changes and removes a reservation without spending stock', async ({ page, ownerHousehold: households }) => {
  const { a, shared } = households;
  const mealId = randomUUID();
  await rpc(a.client, 'create_normalized_freezer_batch', {
    p_household_id: shared.id, p_operation_id: mealId, p_payload: {
      meal: { id: mealId, name: 'Kalender-Eintopf', date: dayInBerlin(0), portions: 5,
        small: 0, location: 'Großer Gefrierschrank', box: '', category: '',
        photoPath: '', pdfPath: '', recipeUrl: '', recipeText: '', ingredients: [] }
    }
  });
  await signIn(page, a);
  const day = dayInBerlin(1);
  const plan = page.getByRole('region', { name: 'Essensplan', exact: true });
  await expect(page.getByRole('region', { name: 'Kochplan für die Woche', exact: true })).toBeVisible();
  await expect(button(page, 'Essen für heute planen')).toBeEnabled();
  await expect(plan.getByText('Fertige Portionen werden für einen Tag reserviert', { exact: false })).toBeVisible();
  const cooks = () => rows(a.client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind', 'cook'));
  const cooksBefore = await cooks();
  const card = plan.locator('.plan-card[data-date="' + day + '"]');
  await button(plan.locator('.plan-card.today'), /^Essen planen –/u).click();
  await page.getByLabel('Datum', { exact: true }).fill(day);
  await button(page, /^Kalender-Eintopf/u).click();
  await page.getByLabel('Portionen', { exact: true }).fill('2');
  await button(page, 'Speichern').click();
  await expect(card.getByText('Kalender-Eintopf', { exact: true })).toBeVisible();
  await expect(card.getByText('2 Portionen', { exact: true })).toBeVisible();

  await button(card, /^Ändern –/u).click();
  await page.getByLabel('Portionen', { exact: true }).fill('3');
  await button(page, 'Speichern').click();
  await expect(card.getByText('3 Portionen', { exact: true })).toBeVisible();
  await button(card, /^Entfernen –/u).click();
  await expect(card).toHaveCount(0);
  const get = id => rows(a.client.from('household_items').select('data').eq('household_id', shared.id).eq('id', id).maybeSingle());
  await expect.poll(() => get('plan:' + day), { timeout: 15000 }).toBeNull();
  expect((await get(mealId)).data.portions).toBe(5);
  expect(await cooks()).toEqual(cooksBefore);
});

test('v2 shopping checkoffs keep the current viewport while rows change groups', async ({ page, ownerHousehold: { a, shared } }) => {
  for (let index = 0; index < 24; index++) {
    await rpc(a.client, 'add_normalized_manual_shopping_item', {
      p_household_id: shared.id, p_operation_id: randomUUID(),
      p_payload: { name: 'Fictional scroll item ' + String(index).padStart(2, '0') }
    });
  }
  await signIn(page, a);
  await nav(page, 'Einkaufsliste');
  const pending = page.locator('.shopping-row:not(.completed) .check');
  await expect(pending).toHaveCount(24);
  const label = await pending.nth(1).getAttribute('aria-label');
  const nextLabel = await pending.nth(2).getAttribute('aria-label');
  const target = button(page, label);
  const next = button(page, nextLabel);
  const checked = button(page, label + ' aufheben');
  const scrollY = () => page.evaluate(() => window.scrollY);

  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  const before = await scrollY();
  await target.click();
  await expect(page.getByRole('button', { name: 'Erledigt 1' })).toHaveAttribute('aria-expanded', 'false');
  await expect(checked).toHaveCount(0);
  await expect(next).toBeInViewport();
  await expect.poll(scrollY).toBeLessThan(before + 160);
  const scanner = button(page, 'Kassenbon scannen');
  await expect(scanner).toBeInViewport();
  await expect(page.getByText('Foto oder PDF', { exact: true })).toBeVisible();
  await scanner.click();
  const capture = page.getByRole('dialog', { name: 'Kassenbon scannen', exact: true });
  await expect(capture.getByLabel('PDF-Rechnung importieren')).toHaveCount(1);
  await button(capture, 'Abbrechen').click();
  await expect(capture).toHaveCount(0);
  await revealCompleted(page);
  await expect(checked).toBeEnabled();
  await expect(checked).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await rows(shopping(a.client, shared.id))).filter(row => row.data.done).length).toBe(1);

  await checked.scrollIntoViewIfNeeded();
  const completedPosition = await scrollY();
  expect(completedPosition).toBeGreaterThan(before + 500);
  await checked.click();
  await expect(target).toBeEnabled();
  await expect(target).toHaveAttribute('aria-pressed', 'false');
  // The last completed group disappears; a small bottom clamp is natural.
  await expect.poll(scrollY).toBeGreaterThan(before + 500);
  await expect.poll(async () => (await rows(shopping(a.client, shared.id))).filter(row => row.data.done).length).toBe(0);
  expect(await rows(a.client.from('household_items').select('id').eq('household_id', shared.id).in('kind', ['purchase', 'stock']))).toEqual([]);
});

test('v2 Today shortcut plans tomorrow and a later weekday directly without touching today or stock', async ({ page, ownerHousehold: { a, shared } }) => {
  const today = dayInBerlin(0), tomorrow = dayInBerlin(1), later = dayInBerlin(4), cancelled = dayInBerlin(6);
  const mealId = randomUUID();
  await rpc(a.client, 'create_normalized_freezer_batch', {
    p_household_id: shared.id, p_operation_id: mealId, p_payload: {
      meal: { id: mealId, name: 'Fictional direct day meal', date: today, portions: 8, small: 0,
        location: 'Großer Gefrierschrank', box: '', category: '',
        photoPath: '', pdfPath: '', recipeUrl: '', recipeText: '', ingredients: [] }
    }
  });
  await rpc(a.client, 'set_normalized_dated_meal_plan', {
    p_household_id: shared.id, p_operation_id: randomUUID(), p_payload: { date: today, mealId, portions: 2, expected: null }
  });
  const plans = async () => (await rows(a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind','plan'))).map(row => row.data).sort((a,b) => a.date.localeCompare(b.date));
  const stock = async () => rows(a.client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind','stock').order('id'));
  const meals = async () => rows(a.client.from('household_items').select('id,data').eq('household_id', shared.id).eq('kind','meal').order('id'));
  const before = await plans(), beforeStock = await stock(), beforeMeals = await meals();
  await signIn(page, a);
  const quick = page.getByRole('group', { name: 'Weitere Tage planen', exact: true });
  const day = date => quick.locator('button[data-date="' + date + '"]');
  const picker = page.getByRole('dialog');
  for (const date of [tomorrow, later]) {
    await day(date).click();
    await expect(picker.getByLabel('Datum', { exact: true })).toHaveValue(date);
    const current = await plans();
    await button(picker, /^Fictional direct day meal/u).click();
    await picker.getByLabel('Portionen', { exact: true }).fill('2');
    expect(await plans()).toEqual(current);
    await button(picker, 'Speichern').click();
    await expect.poll(plans).toEqual([...current, expect.objectContaining({ date, mealId, portions: 2, done: false })]);
    await expect(day(date)).toHaveAttribute('data-planned', 'true');
  }
  const after = await plans();
  expect(after[0]).toEqual(before[0]);
  await day(cancelled).click();
  await expect(picker.getByLabel('Datum', { exact: true })).toHaveValue(cancelled);
  await button(picker, 'Essensplanung schließen').click();
  expect(await plans()).toEqual(after);
  await day(tomorrow).click();
  await expect(picker.getByLabel('Datum', { exact: true })).toHaveCount(0);
  await button(picker, 'Essensplanung schließen').click();
  expect(await plans()).toEqual(after);
  expect(await stock()).toEqual(beforeStock);
  expect(await meals()).toEqual(beforeMeals);
});
