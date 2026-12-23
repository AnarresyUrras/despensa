import { expect,test } from 'vitest';
import { measuredStockPlan,planMeasuredRecipeConsumption } from '../../src/features/recipes/measuredRecipeConsumption.js';
import { consumeIngredients } from '../../src/features/recipes/ingredientRules.js';
const stock = (changes={})=>({id:'s',productId:'p',name:'Beans',packSize:500,packUnit:'g',closed:1,opened:0,openedRemaining:null,remainingEstimated:false,...changes});
const meal = (qty=250,unit='g',extra={})=>({recipeServings:2,recipeIngredients:[{name:'Beans',qty,unit,productId:'p',stockId:'s',...extra}]});
test('opens one package for half, then consumes the exact known remainder',()=>{
  const item=stock();let logs=[];
  const data={stock:[item]};
  const cook=()=>consumeIngredients(data,meal(),'Cooked',(_d,_item,_direction,qty)=>logs.push(qty),2);
  expect(cook().review).toEqual([]);
  expect(item).toMatchObject({closed:0,opened:1,openedRemaining:250,remainingEstimated:false});
  expect(cook().review).toEqual([]);
  expect(item).toMatchObject({closed:0,opened:0,openedRemaining:null,remainingEstimated:false});
  expect(logs).toEqual([0.5,0.5]);
});
test('uses opened stock first, opening only the necessary new closed package',()=>{
  expect(measuredStockPlan(stock({closed:2,opened:1,openedRemaining:200}),350)).toEqual({
    closed:1,opened:1,openedRemaining:350,remainingEstimated:false
  });
  expect(measuredStockPlan(stock({opened:2,openedRemaining:300}),300)).toEqual({
    closed:1,opened:0,openedRemaining:null,remainingEstimated:false
  });
});
test('does not fabricate an unknown or estimated remainder or ambiguous open package count',()=>{
  for (const item of [stock({opened:1}),stock({opened:1,openedRemaining:200,remainingEstimated:true}),stock({opened:2,openedRemaining:750})]){
    expect(measuredStockPlan(item,250)).toBeNull();
    expect(measuredStockPlan(item,500)).toMatchObject({closed:0,opened:item.opened,openedRemaining:item.openedRemaining,remainingEstimated:item.remainingEstimated});
  }
  expect(measuredStockPlan(stock({closed:0,opened:1,openedRemaining:250}),300)).toBeNull();
});
test('normalizes kg and ml, rejects fractional pieces and mismatched units',()=>{
  expect(planMeasuredRecipeConsumption(meal(0.25,'kg'),[stock()]).ingredients[0]).toMatchObject({physical:250,qty:0.5,unit:'g'});
  expect(planMeasuredRecipeConsumption(meal(0.25,'l'),[stock({packUnit:'ml'})]).ingredients[0]).toMatchObject({physical:250,qty:0.5,unit:'ml'});
  expect(planMeasuredRecipeConsumption(meal(2,'Stk'),[stock({packSize:4,packUnit:'Stk'})],[],1).ingredients[0]).toMatchObject({physical:1,qty:0.25});
  expect(planMeasuredRecipeConsumption(meal(1,'Stk'),[stock({packSize:4,packUnit:'Stk'})],[],1).unresolved).toEqual(['Beans']);
  expect(planMeasuredRecipeConsumption(meal(250,'ml'),[stock()]).unresolved).toEqual(['Beans']);
});
test('preserves explicit placement, reports ambiguity and allocates repeated requirements once',()=>{
  const a=stock(),b=stock({id:'s2'});
  expect(planMeasuredRecipeConsumption(meal(),[a,b]).ingredients.map(i=>i.stockId)).toEqual(['s']);
  const noPlacement={recipeIngredients:[{name:'Beans',qty:250,unit:'g',productId:'p'}]};
  expect(planMeasuredRecipeConsumption(noPlacement,[a,b]).unresolved).toEqual(['Beans']);
  const repeated=meal();repeated.recipeIngredients.push({...repeated.recipeIngredients[0]});
  expect(planMeasuredRecipeConsumption(repeated,[a,b]).ingredients[0]).toMatchObject({physical:500,qty:1,next:{closed:0,opened:0,openedRemaining:null}});
  expect(a.closed).toBe(1);
});
