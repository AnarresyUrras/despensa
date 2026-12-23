import { test, expect, signIn, nav } from './fixture.mjs';
import { randomUUID } from 'node:crypto';

test('marks recipes to try, edits explicit freezing status and synchronizes a peer without stock writes', async ({page,browser,households:home}) => {
  const {a,b,c,shared}=home;
  const rows=async(kind)=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const oldId=randomUUID();
  const old=await a.client.rpc('mutate_normalized_recipe',{p_household_id:shared.id,p_operation_id:randomUUID(),
    p_payload:{id:oldId,expected:null,changes:{name:'Legacy fictional soup',ingredients:[]}}});
  expect(old.error).toBeNull();
  const before=await Promise.all(['stock','shopping','cook','plan'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  const buttons=(scope,name)=>scope.getByRole('button',{name,exact:true});
  const oldRow=page.locator('.recipe-library-row').filter({hasText:'Legacy fictional soup'});
  await expect(oldRow).toContainText('Einfrieren: offen');
  expect((await rows('meal')).find(row=>row.id===oldId).recipeFreezable).toBeUndefined();
  await buttons(page,'Neues Rezept').click();
  await page.getByLabel('Name des Rezepts',{exact:true}).fill('Fixture recipe labels');
  await page.getByLabel('Neu / zum Ausprobieren',{exact:true}).check();
  await page.getByRole('combobox',{name:'Einfrierbar',exact:true}).selectOption('yes');
  await buttons(page,'Speichern').click();
  const record=()=>rows('meal').then(list=>list.find(row=>row.name==='Fixture recipe labels'));
  await expect.poll(record).toMatchObject({recipeToTry:true,recipeFreezable:true,portions:0});
  const original=await record();
  const detail=page.locator('.recipe-library-detail');
  await expect(detail).toContainText('Neu / zum Ausprobieren');
  await expect(detail).toContainText('Einfrierbar');
  const peer=await browser.newContext({locale:'de-DE'});
  try {
    const peerPage=await peer.newPage();await signIn(peerPage,b);await nav(peerPage,'Rezepte');
    const peerRow=peerPage.locator('.recipe-library-row').filter({hasText:'Fixture recipe labels'});
    await expect(peerRow).toContainText('Einfrierbar');
    await buttons(page,'Rezept bearbeiten').click();
    await page.getByRole('combobox',{name:'Einfrierbar',exact:true}).selectOption('no');
    await buttons(page,'Speichern').click();
    await expect(detail).toContainText('Nicht einfrierbar');
    await expect(peerRow).toContainText('Nicht einfrierbar',{timeout:15000});
    await page.reload();await nav(page,'Rezepte');
    const row=page.locator('.recipe-library-row').filter({hasText:'Fixture recipe labels'});
    await expect(row).toContainText('Neu / zum Ausprobieren');
    await expect(row).toContainText('Nicht einfrierbar');
    await row.click();await buttons(page,'Rezept bearbeiten').click();
    await page.getByLabel('Neu / zum Ausprobieren',{exact:true}).uncheck();
    await page.getByRole('combobox',{name:'Einfrierbar',exact:true}).selectOption('unknown');
    await buttons(page,'Speichern').click();
    await expect.poll(record).toMatchObject({recipeToTry:false,recipeFreezable:null});
    expect(await record()).toEqual({...original,recipeToTry:false,recipeFreezable:null});
    await expect(peerRow).toContainText('Einfrieren: offen',{timeout:15000});
    await expect(peerRow).not.toContainText('Neu / zum Ausprobieren');
    const denied=await c.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind','meal');
    expect(denied.error).toBeNull();expect(denied.data).toEqual([]);
  } finally {await peer.close();}
  expect(await Promise.all(['stock','shopping','cook','plan'].map(rows))).toEqual(before);
});
