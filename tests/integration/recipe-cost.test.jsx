import { render, screen } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
import { RecipeCost } from '../../src/features/recipes/RecipeCost.jsx';
import { MealPlanView } from '../../src/features/meal-planning/MealPlanView.jsx';
import { createRecipeCostContext } from '../../src/features/recipes/recipeCost.js';
import { i18n,createLocaleFormatters } from '../../src/i18n/index.js';
const date='2026-12-29';
const meal={id:'meal',name:'Fixture rice',recipeServings:4,recipeIngredients:[{name:'Rice',productId:'rice',qty:500,unit:'g'}]};
const data={storageVersion:2,householdId:'home',products:[{id:'rice'}],stock:[],purchases:[{
  id:'purchase',date,currency:'EUR',totalCents:400,lines:[{id:'line',productId:'rice',packUnit:'g',packSize:500,packageCount:1,amountCents:400}]
}]};
const context=createRecipeCostContext(data,{householdId:'home',confirmed:true,voided:new Set(),cutoff:date});
const locale=lang=>({t:i18n.forLocale(lang).t,formats:createLocaleFormatters(lang)});

test('renders complete estimated serving and batch amount and updates without misleading partial costs',()=>{
  const {rerender}=render(<RecipeCost meal={meal} context={context} servings={8} showBatch {...locale('de')}/>);
  expect(screen.getByText(/Geschätzt 1,00\s*€ pro Portion/u)).toBeTruthy();
  expect(screen.getByText(/Geschätzt 8,00\s*€ für 8/u)).toBeTruthy();
  rerender(<RecipeCost meal={{...meal,recipeIngredients:[...meal.recipeIngredients,{name:'Salt',qty:1,unit:'g'}]}} context={context} showBatch {...locale('es')}/>);
  expect(screen.getByText('No se puede estimar el coste')).toBeTruthy();
  expect(screen.getByText(/Faltan precios.*Salt/u)).toBeTruthy();
  expect(screen.queryByText(/por porción/u)).toBeNull();
  rerender(<RecipeCost meal={meal} context={null} {...locale('es')}/>);
  expect(screen.getByText(/tras confirmar la sincronización/u)).toBeTruthy();
});
test('planner displays planned rather than default serving count while leaving controls intact',()=>{
  render(<MealPlanView days={[date]} todayDate={date} planByDate={{[date]:{mealId:meal.id,portions:2}}} meals={[meal]} fileUrls={{}}
    recipeCostContext={context} fillPlan={vi.fn()} setPickerDay={vi.fn()} removePlan={vi.fn()} {...locale('de')}/>);
  expect(screen.getByText(/Geschätzt 1,00\s*€ pro Portion/u)).toBeTruthy();
  expect(screen.getByText(/Geschätzt 2,00\s*€ für 2/u)).toBeTruthy();
});
