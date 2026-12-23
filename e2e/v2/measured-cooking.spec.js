import { randomUUID } from 'node:crypto';
import { test,expect,signIn } from './fixture.mjs';
const button=(root,name)=>root.getByRole('button',{name,exact:true});
test('Gekocht consumes a measured half package then its remainder, with peer persistence and no duplicate movement',async({page,pairedHousehold:households})=>{
  const {a,b,shared}=households;
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error,action).toBeNull();return data;};
  const rows=async(kind,id,client=a.client)=>{let query=client.from('household_items').select('id,data').eq('household_id',shared.id).eq('kind',kind);if(id)query=query.eq('id',id);const {data,error}=await query;expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet');
  const stock=await rpc('create_normalized_manual_stock',{name:'Fixture measured rice',ean:'',locationId:location.id,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const mealId=randomUUID();
  await rpc('mutate_normalized_recipe',{id:mealId,expected:null,changes:{name:'Fixture half rice',recipeServings:2,recipeSteps:['Cook rice'],ingredients:[],recipeIngredients:[{name:'Fixture measured rice',qty:250,unit:'g',stockId:stock.stockId,productId:stock.productId}]}});
  const assign=()=>rpc('set_normalized_cooking_slot',{slot:1,mealId,expected:null});
  await assign();await signIn(page,a);
  const slot=page.getByRole('article',{name:'Kochen 1',exact:true});
  await expect(slot.getByText('Fixture half rice',{exact:true})).toBeVisible();
  const before=await rows('stock',stock.stockId);
  await button(slot,'Gekocht').click();
  const completion=page.getByRole('dialog',{name:'Kochvorgang abschließen'});
  await button(completion,'Abbrechen').click();
  expect(await rows('stock',stock.stockId)).toEqual(before);
  for(let n=0;n<2;n++){
    if(n){await assign();await page.reload();await expect(slot.getByText('Fixture half rice',{exact:true})).toBeVisible();}
    await button(slot,'Gekocht').click();
    await completion.getByRole('spinbutton',{name:/Anzahl zum Einfrieren/}).fill('0');
    await button(completion,'Gekocht speichern').click();
    await expect.poll(()=>rows('stock',stock.stockId,b.client)).toEqual([expect.objectContaining({closed:0,opened:n?0:1,openedRemaining:n?null:250,remainingEstimated:false})]);
    await expect.poll(()=>rows('cook','cook:1')).toEqual([]);
    await expect.poll(async()=>(await rows('log')).filter(row=>row.scope==='stock'&&row.type==='out')).toEqual(Array(n+1).fill(expect.objectContaining({name:'Fixture measured rice',qty:0.5})));
    await page.reload();await expect(button(slot,'Rezept wählen – Kochen 1')).toBeVisible();
  }
  expect(await rows('meal',mealId)).toEqual([expect.objectContaining({portions:0,recipeIngredients:[expect.objectContaining({qty:250})]})]);
});

test('cooking uses measured pantry and freezer placements, preserves uncertain and insufficient stock and flags review',async({page,pairedHousehold:households})=>{
  const {a,b,shared}=households;
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error,action).toBeNull();return data;};
  const rows=async(kind,id,client=a.client)=>{let query=client.from('household_items').select('id,data').eq('household_id',shared.id).eq('kind',kind);if(id)query=query.eq('id',id);const {data,error}=await query;expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet');
  const extraLocation=await rpc('manage_normalized_pantry_location',{mode:'create',name:'Fixture second measured shelf'});
  const extra=(await rows('location')).find(row=>row.customName==='Fixture second measured shelf');
  expect(extra).toBeTruthy();expect(extraLocation).toBeTruthy();
  const freezerId='freezer-layout:'+randomUUID(),boxId='freezer-box:'+randomUUID();
  await rpc('mutate_normalized_freezer_layout',{id:freezerId,expectedLayouts:await rows('freezer_layout'),next:{id:freezerId,name:'Fixture measured freezer',levels:1,rows:1,columns:1,compartments:[{id:boxId,name:'Fixture measured box',level:0,row:0,column:0}]}});
  const base={ean:'',locationId:location.id,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''};
  const make=(name,changes={})=>rpc('create_normalized_manual_stock',{...base,name,...changes});
  const pantry=await make('Fixture measured pantry',{opened:1,openedRemaining:200});
  const other=await rpc('create_existing_normalized_stock',{productId:pantry.productId,locationId:extra.id,stockUnit:'packages',packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const freezer=await make('Fixture measured frozen',{locationId:null,freezerLayoutId:freezerId,freezerBoxId:boxId,packUnit:'pieces',packSize:4});
  const uncertain=await make('Fixture measured uncertain',{opened:1,openedRemaining:200,remainingEstimated:true});
  const insufficient=await make('Fixture measured inadequate',{closed:0,opened:1,openedRemaining:100});
  const ambiguous=await make('Fixture measured ambiguous');
  await rpc('create_existing_normalized_stock',{productId:ambiguous.productId,locationId:extra.id,stockUnit:'packages',packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const ingredient=(name,qty,unit,stock)=>({name,qty,unit,productId:stock.productId,stockId:stock.stockId});
  const mealId=randomUUID();
  await rpc('mutate_normalized_recipe',{id:mealId,expected:null,changes:{name:'Fixture measured dinner',recipeServings:2,ingredients:[],recipeIngredients:[
    ingredient('Fixture measured pantry',350,'g',pantry),ingredient('Fixture measured frozen',2,'Stk',freezer),
    ingredient('Fixture measured uncertain',250,'g',uncertain),ingredient('Fixture measured inadequate',250,'g',insufficient),
    {name:'Fixture measured ambiguous',qty:250,unit:'g',productId:ambiguous.productId}
  ]}});
  await rpc('set_normalized_cooking_slot',{slot:1,mealId,expected:null});
  const before=await rows('stock');
  await signIn(page,a);
  const slot=page.getByRole('article',{name:'Kochen 1',exact:true});
  await expect(slot.getByText('Fixture measured dinner',{exact:true})).toBeVisible();
  await button(slot,'Gekocht').click();const completion=page.getByRole('dialog',{name:'Kochvorgang abschließen'});
  await completion.getByRole('spinbutton',{name:/Anzahl zum Einfrieren/}).fill('0');
  await button(completion,'Gekocht speichern').click();
  await expect.poll(()=>rows('stock',pantry.stockId,b.client)).toEqual([expect.objectContaining({closed:0,opened:1,openedRemaining:350,remainingEstimated:false})]);
  await expect.poll(()=>rows('stock',freezer.stockId,b.client)).toEqual([expect.objectContaining({closed:0,opened:1,openedRemaining:2,remainingEstimated:false,freezerBoxId:boxId})]);
  const untouched=before.filter(row=>![pantry.stockId,freezer.stockId].includes(row.id));
  expect(untouched.some(row=>row.id===other.stockId)).toBe(true);
  for(const row of untouched)expect(await rows('stock',row.id,b.client)).toEqual([row]);
  await expect.poll(()=>rows('cook','cook:1')).toEqual([]);
  await expect(page.getByText(/Nicht aus dem Vorrat abgebucht:.*Fixture measured uncertain.*Fixture measured inadequate.*Fixture measured ambiguous/)).toBeVisible();
  const movements=(await rows('log')).filter(row=>row.scope==='stock'&&row.type==='out');
  expect(movements).toEqual(expect.arrayContaining([expect.objectContaining({name:'Fixture measured pantry',qty:0.7}),expect.objectContaining({name:'Fixture measured frozen',qty:0.5})]));
  expect(movements).toHaveLength(2);
  await page.reload();await expect(button(slot,'Rezept wählen – Kochen 1')).toBeVisible();
});
