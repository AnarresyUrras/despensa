import { test,expect,vi } from 'vitest';
import { render,screen,fireEvent,waitFor } from '@testing-library/react';
import { RecommendationDetail } from '../../src/features/recipes/RecipeRecommendationPanel.jsx';
import { recommendRecipes } from '../../src/features/recipes/recipeRecommendations.js';
import { fromNormalizedRows,selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { recommendationIntentPlan } from '../../src/features/shopping/linkedRecipeShopping.js';

const hid='00000000-0000-4000-8000-000000000001',loc='loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',prod='product-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const row=(kind,id,fields)=>({household_id:hid,kind,id,data:{id,...fields}});
const data=fromNormalizedRows([
  row('location',loc,{type:'custom',customName:'Shelf'}),
  row('product',prod,{name:'Beans',ean:'',categoryId:null,defaultLocationId:loc,stockUnit:'packages',packSize:500,packUnit:'g'}),
  row('stock','stock-a',{productId:prod,locationId:loc,closed:1,opened:0,min:0,openedRemaining:null}),
  row('meal','recipe-a',{name:'Beans stew',recipeServings:2,recipeIngredients:[{name:'Beans',qty:400,unit:'g',productId:prod}]})
],hid);
const recommendation=(snapshot,servings)=>recommendRecipes({recipes:snapshot.freezerMeals,stock:selectResolvedStock(snapshot),targetServings:servings})[0];

test('the actual recommendation panel can save a target with zero shortages, and explicitly updates only after confirmation',async()=>{
  vi.stubGlobal('confirm',vi.fn(()=>true));
  const add=vi.fn();
  const view=render(<RecommendationDetail recommendation={recommendation(data,2)} data={data} selectedServings={2} onAdd={add}/>);
  expect(screen.getByText('Alle Mengen verfügbar')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Fehlmengen übernehmen'}));
  await waitFor(()=>expect(add).toHaveBeenCalledWith({mealId:'recipe-a',servings:2,entries:[]}));
  const saved=recommendationIntentPlan(data,'recipe-a',2).recipes[0];
  const next={...data,freezerMeals:[{...data.freezerMeals[0],shoppingIntents:saved.intents,recipeIngredients:saved.ingredients}]};
  add.mockClear();
  view.rerender(<RecommendationDetail recommendation={recommendation(next,8)} data={next} selectedServings={8} onAdd={add}/>);
  expect(screen.getByText('Portionsziel auf der Einkaufsliste: 2')).toBeTruthy();
  expect(screen.getByText('Fehlt: 1.100 g')).toBeTruthy();
  expect(add).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Einkaufsliste aktualisieren'}));
  await waitFor(()=>expect(add).toHaveBeenCalledWith({mealId:'recipe-a',servings:8,entries:[expect.objectContaining({next:expect.objectContaining({name:'Beans',qty:1100})})]}));
});
