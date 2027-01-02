import { randomUUID } from 'node:crypto';
import { test, expect, signIn, nav } from './fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const poll = fn => expect.poll(fn, { timeout: 15000 });

async function items({ a, shared }, kind, id) {
  let query = a.client.from('household_items').select('data').eq('household_id', shared.id).eq('kind', kind);
  if (id) query = query.eq('id', id);
  const { data, error } = await query;
  expect(error).toBeNull();
  return data.map(row => row.data);
}

async function rpc({ a, shared }, operation, payload, id = randomUUID()) {
  const { data, error } = await a.client.rpc(operation, {
    p_household_id: shared.id, p_operation_id: id, p_payload: payload
  });
  expect(error).toBeNull();
  return data;
}

async function layout(households) {
  const id = 'freezer-layout:' + randomUUID();
  const next = { id, name: 'E2E TK Layout', levels: 1, rows: 1, columns: 2,
    compartments: [0, 1].map(column => ({ id: 'freezer-box:' + randomUUID(), name: 'Box ' + (column + 1), level: 0, row: 0, column })) };
  await rpc(households, 'mutate_normalized_freezer_layout', { id, expectedLayouts: await items(households, 'freezer_layout'), next });
  return next;
}

async function stock(households, name) {
  const location = (await items(households, 'location')).find(row => row.type === 'cabinet');
  const receipt = await rpc(households, 'create_normalized_manual_stock', {
    name, ean: '', locationId: location.id, freezerLayoutId: null, freezerBoxId: null, stockUnit: 'packages',
    packSize: 400, packUnit: 'g', closed: 3, opened: 0, openedRemaining: null, remainingEstimated: false, min: 0, expiry: ''
  });
  return { ...receipt, location };
}

async function reveal(page, name) {
  const entry = button(page, 'Lagerort ' + name);
  await expect(entry).toBeVisible();
  if (await entry.getAttribute('aria-expanded') === 'false') await entry.click();
  return page.getByRole('region', { name, exact: true });
}

test('reuses one product in a second pantry location and clears the obsolete opened estimate on consumption', async ({ page, ownerHousehold: households }) => {
  const name = 'E2E Packung Reis', target = 'E2E zweiter Lagerort', op = randomUUID();
  const source = await stock(households, name);
  await rpc(households, 'manage_normalized_pantry_location', { mode: 'create', name: target }, op);
  await signIn(page, households.a);
  await nav(page, 'Vorrat');
  const before = await items(households, 'stock');
  await button(page, 'Produkt hinzufügen').click();
  const entry = page.getByRole('form', { name: 'Produkt manuell hinzufügen' });
  await field(entry, 'Produkt').fill(name);
  await expect(button(entry, 'Neues Produkt im Bestand speichern')).toBeDisabled();
  await button(entry, 'Vorhandenes Produkt verwenden: ' + name).click();
  expect(await items(households, 'stock')).toEqual(before);
  const form = page.getByRole('form', { name: 'Bestand für ein vorhandenes Produkt' });
  await expect(form.getByRole('combobox', { name: 'Produkt', exact: true })).toHaveValue(source.productId);
  await form.getByRole('combobox', { name: 'Zielort', exact: true }).selectOption('loc-' + op);
  await field(form, 'Geschlossene Packungen').fill('2');
  await field(form, 'Geöffnete Packungen').fill('1');
  await field(form, 'Restmenge (%)').fill('50');
  await button(form, 'Im Bestand speichern').click();
  const second = async () => (await items(households, 'stock')).find(row => row.productId === source.productId && row.locationId === 'loc-' + op);
  await poll(second).toMatchObject({ closed: 2, opened: 1, openedRemaining: 200, remainingEstimated: true });
  const region = await reveal(page, target);
  await button(region, 'Geöffnete Packung verbrauchen: ' + name).click();
  await poll(second).toMatchObject({ closed: 2, opened: 0, openedRemaining: null, remainingEstimated: false });
  expect(await items(households, 'stock', source.stockId)).toEqual([expect.objectContaining({ closed: 3, opened: 0 })]);
  expect((await items(households, 'product')).filter(row => row.name === name).map(row => row.id)).toEqual([source.productId]);
});

test('moves a pantry placement into the selected freezer box without a duplicate stock identity', async ({ page, ownerHousehold: households }) => {
  const name = 'E2E TK Erbsen', freezer = await layout(households), source = await stock(households, name);
  const destination = freezer.compartments[1];
  await signIn(page, households.a);
  await nav(page, 'Vorrat');
  const region = await reveal(page, 'Schrank ' + source.location.number);
  const choose = button(region, 'TK-Fach auswählen: ' + name);
  if (!await choose.isVisible()) await button(region, name + ' Aktionen').click();
  await choose.click();
  await button(page, 'Box auswählen: ' + destination.name).click();
  await button(page, 'TK-Fach speichern').click();
  await poll(() => items(households, 'stock', source.stockId)).toEqual([
    expect.objectContaining({ id: source.stockId, productId: source.productId, freezerBoxId: destination.id, closed: 3 })
  ]);
  expect((await items(households, 'stock')).filter(row => row.productId === source.productId)).toHaveLength(1);
  await nav(page, 'Gefrierschrank');
  await button(page, 'Lagerorte').click();
  await expect(page.getByRole('region', { name: 'Box 2, 0 Portionen', exact: true }).getByText(name, { exact: true })).toBeVisible();
});

test('cancels a split transfer, moves only two portions, and refuses removing its occupied compartment', async ({ page, ownerHousehold: households }) => {
  const freezer = await layout(households), id = randomUUID(), name = 'E2E Eintopf teilen';
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  await rpc(households, 'create_normalized_freezer_batch', { meal: { id, name, date, portions: 3, small: 0,
    location: freezer.name, box: freezer.compartments[0].id, category: '', photoPath: '', pdfPath: '', recipeUrl: '', recipeText: '', ingredients: [] } }, id);
  const before = await items(households, 'meal', id);
  await signIn(page, households.a);
  await nav(page, 'Gefrierschrank');
  await button(page, 'Lagerorte').click();
  const box = (number, count) => page.getByRole('region', { name: 'Box ' + number + ', ' + count + ' Portionen', exact: true });
  const form = page.getByRole('form', { name: 'Gericht verschieben' });
  async function draft() {
    await box(1, 3).getByRole('button', { name: /E2E Eintopf teilen.*verschieben/u }).click();
    await button(form, 'Portionen verringern').click();
    await button(form, 'Box auswählen: Box 2').click();
  }
  await draft();
  await button(form, 'Abbrechen').click();
  await expect(form).toBeHidden();
  expect(await items(households, 'meal', id)).toEqual(before);
  await draft();
  await button(form, 'Speichern').click();
  await expect(box(1, 1)).toBeVisible();
  await expect(box(2, 2)).toBeVisible();
  await poll(() => items(households, 'meal', id)).toEqual([expect.objectContaining({
    portions: 3, portionLocations: expect.arrayContaining([
      expect.objectContaining({ box: freezer.compartments[0].id, medium: 1 }),
      expect.objectContaining({ box: freezer.compartments[1].id, medium: 2 })
    ])
  })]);
  await button(page.getByRole('region', { name: freezer.name, exact: true }), 'Konfiguration bearbeiten').click();
  await button(page, 'Box 1.2 entfernen').click();
  await expect(page.getByText(/Eine belegte Box kann nicht entfernt werden/u)).toBeVisible();
  await button(page, 'Abbrechen').click();
  expect(await items(households, 'freezer_layout', freezer.id)).toEqual([freezer]);
});

test('moves partial pantry stock to another location then merges the remainder without inventing a purchase', async ({page,ownerHousehold:households})=>{
  const name='E2E pantry transfer', source=await stock(households,name), op=randomUUID(), target='E2E transfer shelf';
  const locationId='loc-'+op;
  await rpc(households,'manage_normalized_pantry_location',{mode:'create',name:target},op);
  await signIn(page,households.a);await nav(page,'Vorrat');
  const label='Schrank '+source.location.number;
  const sourceCard=async()=>await reveal(page,label);
  async function draft() {
    const region=await sourceCard();
    await button(region,name+' umlagern').click();
    await region.getByRole('combobox', { name: 'Ziel-Lagerort', exact: true }).selectOption(locationId);
    return region;
  }
  let region=await draft();
  await field(region,'Geschlossene Verpackungen (max. 3)').fill('1');
  await button(region,'Abbrechen').click();
  expect(await items(households,'stock',source.stockId)).toEqual([expect.objectContaining({closed:3})]);
  region=await draft();await field(region,'Geschlossene Verpackungen (max. 3)').fill('1');
  await button(region,'Umlagerung bestätigen').click();
  const placements=async()=> (await items(households,'stock')).filter(row=>row.productId===source.productId);
  await poll(placements).toEqual(expect.arrayContaining([
    expect.objectContaining({id:source.stockId,closed:2,locationId:source.location.id}),
    expect.objectContaining({closed:1,locationId})
  ]));
  await expect((await sourceCard()).locator('.inventory-product').filter({hasText:name}).locator('.inventory-quantity-closed b')).toHaveText('2');
  region=await draft();await button(region,'Umlagerung bestätigen').click();
  await poll(placements).toEqual([expect.objectContaining({closed:3,locationId})]);
  await page.reload();await nav(page,'Vorrat');
  await expect((await reveal(page,target)).getByText(name,{exact:true})).toBeVisible();
  expect(await items(households,'purchase')).toEqual([]);
  expect((await items(households,'log')).filter(row=>row.type==='move'&&row.name===name)).toHaveLength(2);
});

test('moves an opened product from the selected kitchen cabinet to another cabinet and restores it after reload', async ({ page, ownerHousehold: households }) => {
  const name = 'E2E kitchen opened transfer';
  const sourceLocation = (await items(households, 'location')).find(row => row.type === 'cabinet');
  const targetOp = randomUUID(), targetId = 'loc-' + targetOp;
  await rpc(households, 'manage_normalized_pantry_location', { mode: 'create', name: 'E2E kitchen destination' }, targetOp);
  const source = await rpc(households, 'create_normalized_manual_stock', {
    name, ean: '', locationId: sourceLocation.id, freezerLayoutId: null, freezerBoxId: null, stockUnit: 'packages',
    packSize: 400, packUnit: 'g', closed: 0, opened: 1, openedRemaining: 150, remainingEstimated: true, min: 0, expiry: ''
  });
  const wallName = 'E2E transfer wall';
  const furniture = (label, x, locationId) => ({ id: 'kitchen-furniture:' + randomUUID(), name: label,
    type: 'lower-cabinet', x, y: 0, width: 4, height: 4, color: '#F1E9D7', locationId });
  const prior = (await items(households, 'kitchen_layout'))[0] ?? null;
  await rpc(households, 'save_normalized_kitchen_layout_with_locations', { expected: prior,
    next: { id: 'kitchen-layout:household', walls: [{ id: 'kitchen-wall:' + randomUUID(), name: wallName,
      width: 10, height: 10, furniture: [furniture('Source cabinet', 0, sourceLocation.id), furniture('Target cabinet', 4, targetId)] }] }, autoLocations: [] });
  const openKitchen = async () => { await nav(page, 'Vorrat'); await button(page, 'Meine Küche').click(); };
  const cabinet = label => page.getByRole('button', { name: new RegExp('^' + wallName + ' – ' + label + ':.*Plan') });
  const products = page.getByRole('region', { name: 'Produkte der Küche' });
  await signIn(page, households.a);
  await openKitchen();
  await cabinet('Source cabinet').click();
  await expect(products.getByText(name, { exact: true })).toBeVisible();
  await button(products, 'Produkt ein- oder ausklappen: ' + name).click();
  await button(products, name + ' umlagern').click();
  const destination = products.getByRole('combobox', { name: 'Ziel-Lagerort', exact: true });
  await expect(destination.getByRole('option', { name: wallName + ' – Target cabinet', exact: true })).toHaveAttribute('value', targetId);
  await destination.selectOption({ label: wallName + ' – Target cabinet' });
  await button(products, 'Umlagerung bestätigen').click();
  const preserved = { id: source.stockId, productId: source.productId, locationId: targetId, closed: 0,
    opened: 1, openedRemaining: 150, remainingEstimated: true };
  await poll(() => items(households, 'stock', source.stockId)).toEqual([expect.objectContaining(preserved)]);
  await expect(products.getByText(name, { exact: true })).toHaveCount(0);
  await cabinet('Target cabinet').click();
  await expect(products.getByText(name, { exact: true })).toBeVisible();
  await page.reload();
  await openKitchen();
  await cabinet('Target cabinet').click();
  await expect(products.getByText(name, { exact: true })).toBeVisible();
  expect((await items(households, 'stock')).filter(row => row.productId === source.productId)).toEqual([expect.objectContaining(preserved)]);
  expect(await items(households, 'purchase')).toEqual([]);
});

test('corrects the existing product g→ml in place without losing the pending second-location stock draft', async ({page, ownerHousehold:households})=>{
  const name='E2E Kochsahne correction', target='E2E cream shelf', op=randomUUID();
  const source=await stock(households,name);
  await rpc(households,'manage_normalized_pantry_location',{mode:'create',name:target},op);
  await signIn(page,households.a);
  await nav(page,'Vorrat');
  const before=await items(households,'stock');
  const history=await items(households,'log');
  await button(page,'Produkt hinzufügen').click();
  const entry=page.getByRole('form',{name:'Produkt manuell hinzufügen'});
  await field(entry,'Produkt').fill(name);
  await button(entry,'Vorhandenes Produkt verwenden: '+name).click();
  const form=page.getByRole('form',{name:'Bestand für ein vorhandenes Produkt'});
  await form.getByRole('combobox',{name:'Zielort',exact:true}).selectOption('loc-'+op);
  await field(form,'Geschlossene Packungen').fill('2');
  await field(form,'Geöffnete Packungen').fill('1');
  await field(form,'Restmenge (%)').fill('50');
  await button(form,'Produkt bearbeiten').click();
  const dialog=page.getByRole('dialog',{name,exact:true});
  await expect(field(dialog,'Packungsgröße')).toHaveValue('400');
  await dialog.getByRole('combobox',{name:'Einheit',exact:true}).selectOption('ml');
  page.once('dialog',modal=>modal.accept());
  await button(dialog,'Speichern').click();
  await expect(dialog).toHaveCount(0,{timeout:15000});
  await poll(()=>items(households,'product',source.productId)).toEqual([expect.objectContaining({packSize:400,packUnit:'ml'})]);
  expect(await items(households,'stock')).toEqual(before);
  expect(await items(households,'log')).toEqual(history);
  await expect(form.getByRole('combobox',{name:'Produkt',exact:true})).toHaveValue(source.productId);
  await expect(form.getByRole('combobox',{name:'Zielort',exact:true})).toHaveValue('loc-'+op);
  await expect(field(form,'Geschlossene Packungen')).toHaveValue('2');
  await expect(field(form,'Geöffnete Packungen')).toHaveValue('1');
  await expect(field(form,'Restmenge (%)')).toHaveValue('50');
  await button(form,'Im Bestand speichern').click();
  await poll(async()=>(await items(households,'stock')).find(row=>row.locationId==='loc-'+op))
    .toMatchObject({productId:source.productId,closed:2,opened:1,openedRemaining:200,remainingEstimated:true});
});
