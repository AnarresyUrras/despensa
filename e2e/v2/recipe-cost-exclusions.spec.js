import { test,expect,signIn,nav } from './fixture.mjs';
import { randomUUID } from 'node:crypto';

test('recipe cost-only preference persists through edit and reload without changing shopping or stock',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=(action,payload)=>a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});
  const rows=async kind=>{
    const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);
    expect(error).toBeNull();return data.map(row=>row.data);
  };
  const id=randomUUID();
  const recipeIngredients=[{name:'Salz',qty:'nach Geschmack',unit:''},{name:'Öl',qty:10,unit:'ml'},{name:'Reis',qty:200,unit:'g'}];
  const result=await rpc('mutate_normalized_recipe',{id,expected:null,changes:{name:'Fixture cost preferences',ingredients:[],recipeServings:4,recipeIngredients,recipeSteps:['Cook.']}});
  expect(result.error).toBeNull();
  const before=await Promise.all(['stock','shopping','cook','plan','purchase'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  const recipe=page.locator('.recipe-library-row').filter({hasText:'Fixture cost preferences'});
  await recipe.click();
  const edit=page.getByRole('button',{name:'Rezept bearbeiten',exact:true});await edit.click();
  const salt=page.getByRole('button',{name:/Zutat 1.*Salz/u});
  await salt.click();
  const saltCheckbox=page.getByRole('checkbox',{name:'Preisberechnung: Zutat 1 ignorieren – Salz'});
  await expect(saltCheckbox).toBeChecked();
  await saltCheckbox.uncheck();
  await page.getByRole('button',{name:/Zutat 2.*Öl/u}).click();
  await page.getByRole('checkbox',{name:'Preisberechnung: Zutat 2 ignorieren – Öl'}).check();
  await page.getByRole('button',{name:'Speichern',exact:true}).click();
  const saved=async()=>(await rows('meal')).find(row=>row.id===id);
  await expect.poll(saved).toMatchObject({recipeIngredients:[
    {...recipeIngredients[0],ignoreCost:false},{...recipeIngredients[1],ignoreCost:true},recipeIngredients[2]
  ]});
  expect(await Promise.all(['stock','shopping','cook','plan','purchase'].map(rows))).toEqual(before);
  await page.reload();await nav(page,'Rezepte');await recipe.click();await edit.click();
  await page.getByRole('button',{name:/Zutat 1.*Salz/u}).click();
  await expect(page.getByRole('checkbox',{name:'Preisberechnung: Zutat 1 ignorieren – Salz'})).not.toBeChecked();
  await page.getByRole('button',{name:/Zutat 2.*Öl/u}).click();
  await expect(page.getByRole('checkbox',{name:'Preisberechnung: Zutat 2 ignorieren – Öl'})).toBeChecked();
});

test('associates an unlinked cost ingredient directly in recipe detail and saves a recurrent product reference without stock writes',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const name='Fixture price linkage rice';
  const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:250,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,product,offer:{usualCents:200,targetCents:0,observations:[]}});
  const id=randomUUID(),recipeIngredients=[{name:'Salz',qty:'nach Geschmack',unit:''},{name:'Fixture unlinked rice',qty:400,unit:'g'},{name:'Fixture oil',qty:10,unit:'ml'}];
  await rpc('mutate_normalized_recipe',{id,expected:null,changes:{name:'Fixture direct price association',ingredients:[],recipeServings:4,recipeIngredients,recipeSteps:['Cook.']}});
  const before=await Promise.all(['stock','shopping','cook','plan','purchase'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture direct price association'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  const associate=detail.getByRole('button',{name:'Vorratsprodukt zuordnen: Fixture unlinked rice',exact:true});
  await expect(associate).toHaveCount(1);
  await expect(detail.getByRole('button',{name:'Vorratsprodukt zuordnen: Fixture oil',exact:true})).toHaveCount(1);
  await associate.click();
  const editor=detail.locator('.recipe-cost-assignment').filter({has:page.getByRole('button',{name:'Vorratsprodukt zuordnen: Fixture unlinked rice',exact:true})});
  await expect(editor).toHaveCount(1);
  await editor.getByRole('combobox',{name:'Produkt 2',exact:true}).selectOption(product.id);
  await expect(editor.getByRole('checkbox')).toBeChecked();
  await editor.getByRole('button',{name:'Speichern',exact:true}).click();
  await expect.poll(async()=> (await rows('meal')).find(row=>row.id===id)).toMatchObject({recipeIngredients:[recipeIngredients[0],{...recipeIngredients[1],productId:product.id,reuseMapping:true},recipeIngredients[2]],recipeServings:4,recipeSteps:['Cook.']});
  const ignore=detail.getByRole('button',{name:'Preisberechnung: Zutat 3 ignorieren – Fixture oil'});
  await expect(ignore).toBeVisible();
  await ignore.click();
  await expect.poll(async()=> (await rows('meal')).find(row=>row.id===id)).toMatchObject({recipeIngredients:[
    recipeIngredients[0],{...recipeIngredients[1],productId:product.id,reuseMapping:true},{...recipeIngredients[2],ignoreCost:true}
  ]});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,80\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost-diagnostics')).toHaveCount(0);
  await page.reload();await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture direct price association'}).click();
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,80\s*€ pro Portion/u);
  const excluded=detail.locator('.recipe-cost-exclusions');
  await expect(excluded.getByText('Ausgeschlossene Zutaten: 2',{exact:true})).toBeVisible();
  await excluded.getByText('Ausgeschlossene Zutaten: 2',{exact:true}).click();
  await excluded.getByRole('button',{name:'Zutat 3 wieder in die Preisberechnung einbeziehen: Fixture oil',exact:true}).click();
  await expect.poll(async()=> (await rows('meal')).find(row=>row.id===id)).toMatchObject({recipeIngredients:[
    recipeIngredients[0],{...recipeIngredients[1],productId:product.id,reuseMapping:true},{...recipeIngredients[2],ignoreCost:false}
  ]});
  await expect(detail.locator('.recipe-cost')).toHaveCount(0);
  await expect(detail.locator('.recipe-cost-diagnostics')).toBeVisible();

  expect(await Promise.all(['stock','shopping','cook','plan','purchase'].map(rows))).toEqual(before);
});

test('enters actual average onion weight at the known usual price directly from recipe details, preserving stock cart and history',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const name='Fixture yellow onions';
  const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:750,packUnit:'g',closed:2,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  const offer={usualCents:179,targetCents:150,observations:[],usualRetailer:'Rewe'};
  await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,product,offer});
  const id=randomUUID(),recipeIngredients=[{name:'Salz',qty:'nach Geschmack',unit:''},{name:'Zwiebel',qty:1,unit:'',productId:product.id,stockId:stock.stockId,reuseMapping:true}];
  await rpc('mutate_normalized_recipe',{id,expected:null,changes:{name:'Fixture contextual onion estimate',ingredients:[],recipeServings:4,recipeIngredients,recipeSteps:['Cook.']}});
  const before=await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture contextual onion estimate'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  await detail.getByRole('button',{name:'Stückgewicht angeben: '+name,exact:true}).click();
  await expect(detail.getByLabel('Durchschnittsgewicht pro Stück (g)',{exact:true})).toHaveValue('');
  await expect(detail.getByLabel('Üblicher Preis (€)',{exact:true})).toHaveCount(0);
  expect(await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
  await detail.getByLabel('Durchschnittsgewicht pro Stück (g)',{exact:true}).fill('100');
  await detail.locator('.recipe-cost-contextual').getByRole('button',{name:'Speichern',exact:true}).click();
  await expect.poll(async()=> (await rows('product')).find(row=>row.id===product.id)).toEqual({...product,averageItemGrams:100});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,06\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost')).toContainText('Enthält durchschnittliche Stückgewichte');
  const storedOffer=await a.client.from('normalized_catalog_offers').select('data').eq('household_id',shared.id).eq('product_id',product.id).single();
  expect(storedOffer.error).toBeNull();expect(storedOffer.data.data).toEqual(offer);
  expect(await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
  await page.reload();await nav(page,'Rezepte');await page.locator('.recipe-library-row').filter({hasText:'Fixture contextual onion estimate'}).click();
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,06\s*€ pro Portion/u);
});

test('uses explicit actual recipe can sizes and confirmed clove mass even when a catalog pack is larger',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const ingredientRows=[];
  for(const [name,size,price,recipeName,qty,unit,weight] of [
    ['Fixture package tomatoes',500,250,'geschälte Tomaten (je ca. 400 g)',2,'Dosen'],
    ['Fixture package beans',400,120,'Kidneybohnen (je ca. 400 g)',1,'Dosen'],
    ['Fixture weighed garlic',200,119,'Knoblauch',2,'Zehen',7]
  ]){
    const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:size,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
    const product=(await rows('product')).find(row=>row.id===stock.productId);
    await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,
      product:weight?{...product,averageItemGrams:weight}:product,offer:{usualCents:price,targetCents:0,observations:[]}});
    ingredientRows.push({name:recipeName,qty,unit,stockId:stock.stockId,productId:product.id,reuseMapping:true});
  }
  await rpc('mutate_normalized_recipe',{id:randomUUID(),expected:null,changes:{name:'Fixture explicit package amounts',ingredients:[],recipeServings:4,recipeIngredients:ingredientRows,recipeSteps:['Cook.']}});
  const before=await Promise.all(['product','stock','shopping','cook','plan','purchase','meal'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture explicit package amounts'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 1,32\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost')).toContainText('Verwendet ungefähre Verpackungsmengen aus dem Rezept');
  await expect(detail.locator('.recipe-cost')).toContainText('Enthält durchschnittliche Stückgewichte');
  await expect(detail.locator('.recipe-cost-diagnostics')).toHaveCount(0);
  expect(await Promise.all(['product','stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
});

test('prices an explicitly linked count package with a numeric blank recipe unit without writing any records',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const stock=await rpc('create_normalized_manual_stock',{name:'Fixture cinnamon sticks',ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:4,packUnit:'pieces',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  const offer={usualCents:229,targetCents:0,observations:[]};
  await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,product,offer});
  await rpc('mutate_normalized_recipe',{id:randomUUID(),expected:null,changes:{name:'Fixture count package estimate',ingredients:[],recipeServings:10,recipeIngredients:[{name:'Cinnamon sticks',qty:2,unit:'',stockId:stock.stockId,productId:product.id}],recipeSteps:['Cook.']}});
  const before=await Promise.all(['product','stock','shopping','cook','plan','purchase','meal'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture count package estimate'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,12\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost-diagnostics')).toHaveCount(0);
  expect(await Promise.all(['product','stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
  const storedOffer=await a.client.from('normalized_catalog_offers').select('data').eq('household_id',shared.id).eq('product_id',product.id).single();
  expect(storedOffer.error).toBeNull();expect(storedOffer.data.data).toEqual(offer);
});

test('links a genuinely catalog-only product and a zero-stock product to price a recipe, without substituting a similar in-stock variant',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data).sort((a,b)=>a.id.localeCompare(b.id));};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const fresh={id:'product-'+randomUUID(),name:'Fixture Paprika',ean:'',categoryId:null,defaultLocationId:location,
    stockUnit:'packages',packSize:500,packUnit:'g'};
  const usual={usualCents:239,targetCents:0,observations:[],usualRetailer:'Rewe'};
  await rpc('mutate_normalized_catalog_offer',{id:fresh.id,expectedProduct:null,expectedOffer:null,product:fresh,offer:usual});
  const createStock=async(name,size,closed)=>rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:size,packUnit:'g',closed,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const zeroStock=await createStock('Fixture Aubergine',500,0);
  const spiceStock=await createStock('Fixture Paprika – edelsüß',100,3);
  const zero=(await rows('product')).find(row=>row.id===zeroStock.productId);
  const spice=(await rows('product')).find(row=>row.id===spiceStock.productId);
  await rpc('mutate_normalized_catalog_offer',{id:zero.id,expectedProduct:zero,expectedOffer:null,product:zero,offer:{usualCents:161,targetCents:0,observations:[]}});
  await rpc('mutate_normalized_catalog_offer',{id:spice.id,expectedProduct:spice,expectedOffer:null,product:spice,offer:{usualCents:99,targetCents:0,observations:[]}});
  expect((await rows('stock')).some(row=>row.productId===fresh.id)).toBe(false);
  expect((await rows('stock')).find(row=>row.id===zeroStock.stockId)).toMatchObject({closed:0,opened:0});

  const id=randomUUID(),recipeIngredients=[{name:'Paprika',qty:500,unit:'g'},{name:'Aubergine',qty:500,unit:'g'}];
  await rpc('mutate_normalized_recipe',{id,expected:null,changes:{name:'Fixture catalog-only recipe cost',ingredients:[],recipeServings:4,recipeIngredients,recipeSteps:['Cook.']}});
  const snapshotKinds=['product','stock','shopping','cook','plan','purchase'];
  const before=await Promise.all(snapshotKinds.map(rows));
  const saved=async()=> (await rows('meal')).find(row=>row.id===id);
  await signIn(page,a);await nav(page,'Rezepte');
  const recipe=page.locator('.recipe-library-row').filter({hasText:'Fixture catalog-only recipe cost'});
  await recipe.click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  const editorFor=name=>detail.locator('.recipe-cost-assignment').filter({has:page.getByRole('button',{name:'Vorratsprodukt zuordnen: '+name,exact:true})});
  const paprika=editorFor('Paprika');
  await paprika.getByRole('button',{name:'Vorratsprodukt zuordnen: Paprika',exact:true}).click();
  const search=paprika.getByRole('searchbox',{name:'Produktkatalog durchsuchen (auch ohne Bestand)',exact:true});
  await search.fill('Fixture Paprika');
  await expect(paprika.getByRole('button',{name:'Fixture Paprika · 500 g',exact:true})).toBeVisible();
  await expect(paprika.getByRole('button',{name:'Fixture Paprika – edelsüß · 100 g',exact:true})).toBeVisible();
  await paprika.getByRole('button',{name:'Fixture Paprika · 500 g',exact:true}).click();
  await expect(paprika.getByRole('combobox',{name:'Produkt 1',exact:true})).toHaveValue(fresh.id);
  await paprika.getByRole('button',{name:'Abbrechen',exact:true}).click();
  expect((await saved()).recipeIngredients).toEqual(recipeIngredients);
  expect(await Promise.all(snapshotKinds.map(rows))).toEqual(before);
  await paprika.getByRole('button',{name:'Vorratsprodukt zuordnen: Paprika',exact:true}).click();
  await paprika.getByRole('combobox',{name:'Produkt 1',exact:true}).selectOption(fresh.id);
  await paprika.getByRole('button',{name:'Speichern',exact:true}).click();
  await expect.poll(async()=> (await saved()).recipeIngredients).toEqual([{...recipeIngredients[0],productId:fresh.id,reuseMapping:true},recipeIngredients[1]]);
  const aubergine=editorFor('Aubergine');
  await aubergine.getByRole('button',{name:'Vorratsprodukt zuordnen: Aubergine',exact:true}).click();
  await aubergine.getByRole('combobox',{name:'Produkt 2',exact:true}).selectOption(zero.id);
  await aubergine.getByRole('button',{name:'Speichern',exact:true}).click();
  const result=[{...recipeIngredients[0],productId:fresh.id,reuseMapping:true},{...recipeIngredients[1],productId:zero.id,reuseMapping:true}];
  await expect.poll(async()=> (await saved()).recipeIngredients).toEqual(result);
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 1,00\s*€ pro Portion/u);
  await page.reload();await nav(page,'Rezepte');await recipe.click();
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 1,00\s*€ pro Portion/u);
  expect((await saved()).recipeIngredients).toEqual(result);
  expect(await Promise.all(snapshotKinds.map(rows))).toEqual(before);
});

test('enters broth preparation yield directly from recipe, persists and prices another recipe without stock changes',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const name='Fixture Gemüsebrühe';
  const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:150,packUnit:'g',closed:2,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  const offer={usualCents:149,targetCents:0,observations:[],usualRetailer:'Rewe'};
  await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,product,offer});
  for(const [recipeName,qty,unit] of [['Fixture broth half litre',500,'ml'],['Fixture broth full litre',1,'l']]){
    await rpc('mutate_normalized_recipe',{id:randomUUID(),expected:null,changes:{name:recipeName,ingredients:[],recipeServings:1,recipeIngredients:[{name:'Gemüsebrühe',qty,unit,productId:product.id}],recipeSteps:['Cook.']}});
  }
  const before=await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture broth half litre'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  await detail.getByRole('button',{name:'Packung und Preis prüfen: '+name,exact:true}).click();
  await detail.getByLabel('Ergiebigkeit pro Packung (Liter)',{exact:true}).fill('7.5');
  await detail.locator('.recipe-cost-contextual').getByRole('button',{name:'Speichern',exact:true}).click();
  await expect.poll(async()=> (await rows('product')).find(row=>row.id===product.id)).toEqual({...product,preparedYield:{grams:150,liters:7.5}});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,10\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost')).toContainText('Zubereitungsausbeute berücksichtigt');
  await page.reload();await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture broth full litre'}).click();
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,20\s*€ pro Portion/u);
  expect(await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
  const storedOffer=await a.client.from('normalized_catalog_offers').select('data').eq('household_id',shared.id).eq('product_id',product.id).single();
  expect(storedOffer.error).toBeNull();expect(storedOffer.data.data).toEqual(offer);
});

test('corrects mistakenly entered grams to millilitres and adds missing price directly in recipe',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const name='Fixture Kochsahne';
  const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:200,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  const recipeIngredients=[{name:'Sahne zum Kochen',qty:100,unit:'ml',productId:product.id}];
  await rpc('mutate_normalized_recipe',{id:randomUUID(),expected:null,changes:{name:'Fixture actionable cream estimate',ingredients:[],recipeServings:1,recipeIngredients,recipeSteps:['Cook.']}});
  const before=await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture actionable cream estimate'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  await expect(detail.getByText('Die Einheit der Zutat passt nicht zur Produkteinheit',{exact:true})).toBeVisible();
  await detail.getByRole('button',{name:'Packung und Preis prüfen: '+name,exact:true}).click();
  await detail.getByRole('combobox',{name:'Einheit',exact:true}).selectOption('ml');
  await detail.getByLabel('Üblicher Preis (€)',{exact:true}).fill('1.40');
  page.once('dialog',dialog=>dialog.accept());
  await detail.locator('.recipe-cost-contextual').getByRole('button',{name:'Speichern',exact:true}).click();
  await expect.poll(async()=> (await rows('product')).find(row=>row.id===product.id)).toEqual({...product,packUnit:'ml'});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,70\s*€ pro Portion/u);
  expect(await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
});

test('cost correction opens only the exact ninth ingredient, focuses amount and saves a changed unit',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const name='Fixture Vollkornbaguette';
  const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:1,packUnit:'pieces',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,product,offer:{usualCents:149,targetCents:0,observations:[]}});
  const recipeIngredients=Array.from({length:12},(_,i)=>i===8?{name:'Vollkornbaguette',qty:150,unit:'g',productId:product.id}:
    {name:'Fixture ingredient '+i,qty:10,unit:'g',ignoreCost:true});
  const id=randomUUID();
  await rpc('mutate_normalized_recipe',{id,expected:null,changes:{name:'Fixture focused recipe amount',ingredients:[],recipeServings:1,recipeIngredients,recipeSteps:['Cook.']}});
  const before=await Promise.all(['stock','shopping','cook','plan','purchase'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture focused recipe amount'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  await detail.getByRole('button',{name:'Menge im Rezept korrigieren: Vollkornbaguette',exact:true}).click();
  const quantity=page.getByLabel('Menge der Rezeptzutat 9',{exact:true});
  await expect(quantity).toBeFocused();
  await expect(quantity).toBeInViewport();
  await expect(page.getByLabel('Menge der Rezeptzutat 1',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Menge der Rezeptzutat 12',{exact:true})).toHaveCount(0);
  await quantity.fill('1');
  await page.getByLabel('Einheit der Rezeptzutat 9',{exact:true}).fill('Stk');
  await page.getByRole('button',{name:'Rezept hier speichern',exact:true}).click();
  await expect.poll(async()=> (await rows('meal')).find(row=>row.id===id)?.recipeIngredients).toEqual(recipeIngredients.map((ingredient,i)=>i===8?{...ingredient,qty:1,unit:'Stk'}:ingredient));
  await expect(page.getByRole('button',{name:'Rezept bearbeiten',exact:true})).toBeVisible();
  expect(await Promise.all(['stock','shopping','cook','plan','purchase'].map(rows))).toEqual(before);
});


test('stores a heaped tablespoon gram weight from recipe details, preserves literal EL and recalculates a second recipe after reload',async({page,ownerHousehold:{a,shared}})=>{
  const rpc=async(action,payload)=>{const {data,error}=await a.client.rpc(action,{p_household_id:shared.id,p_operation_id:randomUUID(),p_payload:payload});expect(error).toBeNull();return data;};
  const rows=async kind=>{const {data,error}=await a.client.from('household_items').select('data').eq('household_id',shared.id).eq('kind',kind);expect(error).toBeNull();return data.map(row=>row.data);};
  const location=(await rows('location')).find(row=>row.type==='cabinet').id;
  const name='Fixture spoon cocoa';
  const stock=await rpc('create_normalized_manual_stock',{name,ean:'',locationId:location,freezerLayoutId:null,freezerBoxId:null,stockUnit:'packages',packSize:200,packUnit:'g',closed:2,opened:0,openedRemaining:null,remainingEstimated:false,min:0,expiry:''});
  const product=(await rows('product')).find(row=>row.id===stock.productId);
  const offer={usualCents:400,targetCents:0,observations:[],usualRetailer:'Rewe'};
  const initial={...product,averageItemGrams:5,recipeSpoonGrams:{el:5,tl:2}};
  await rpc('mutate_normalized_catalog_offer',{id:product.id,expectedProduct:product,expectedOffer:null,product:initial,offer});
  for(const [recipeName,qty] of [['Fixture spoon cocoa two',2],['Fixture spoon cocoa one',1]]){
    await rpc('mutate_normalized_recipe',{id:randomUUID(),expected:null,changes:{name:recipeName,ingredients:[],recipeServings:1,recipeIngredients:[{name:'Kakaopulver, ungesüßt, gehäuft',qty,unit:'EL',productId:product.id}],recipeSteps:['Cook.']}});
  }
  const before=await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows));
  await signIn(page,a);await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture spoon cocoa two'}).click();
  const detail=page.getByRole('article',{name:'Rezeptdetails'});
  await detail.getByText('Preis pro Portion berechnen',{exact:true}).click();
  await detail.getByRole('button',{name:'Löffelgewicht angeben (EL, gehäuft): '+name,exact:true}).click();
  const input=detail.getByLabel('Gewicht für 1 EL, gehäuft (g)',{exact:true});
  await expect(input).toHaveValue('');
  await input.fill('8');
  await detail.locator('.recipe-cost-contextual').getByRole('button',{name:'Speichern',exact:true}).click();
  await expect.poll(async()=> (await rows('product')).find(row=>row.id===product.id)).toEqual({...initial,recipeSpoonGrams:{el:5,elHeaped:8,tl:2}});
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,32\s*€ pro Portion/u);
  await expect(detail.locator('.recipe-cost')).toContainText('Löffelgewichte berücksichtigt');
  await page.reload();await nav(page,'Rezepte');
  await page.locator('.recipe-library-row').filter({hasText:'Fixture spoon cocoa one'}).click();
  await expect(detail.locator('.recipe-cost')).toContainText(/Geschätzt 0,16\s*€ pro Portion/u);
  expect(await Promise.all(['stock','shopping','cook','plan','purchase','meal'].map(rows))).toEqual(before);
  const storedOffer=await a.client.from('normalized_catalog_offers').select('data').eq('household_id',shared.id).eq('product_id',product.id).single();
  expect(storedOffer.error).toBeNull();expect(storedOffer.data.data).toEqual(offer);
});
