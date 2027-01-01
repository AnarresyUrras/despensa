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
