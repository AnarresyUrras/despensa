import { describe, expect, it } from 'vitest';
import { createRecipeCostContext, estimateRecipeCost } from '../../src/features/recipes/recipeCost.js';

const cutoff='2026-12-29';
const product={id:'rice',name:'Rice',packSize:500,packUnit:'g'};
const line={id:'line',productId:product.id,packSize:500,packUnit:'g',packageCount:2,amountCents:400};
const purchase={id:'p',date:cutoff,currency:'EUR',totalCents:400,lines:[line]};
const data={storageVersion:2,householdId:'home',products:[product],stock:[{id:'stock',productId:product.id}],purchases:[purchase]};
const meal={id:'recipe',name:'Rice meal',recipeServings:4,recipeIngredients:[{name:'Rice',qty:500,unit:'g',productId:product.id}]};
const context=(overrides={},options={})=>createRecipeCostContext({...data,...overrides},{householdId:'home',confirmed:true,voided:new Set(),cutoff,...options});

describe('recipe cost',()=>{
  it('uses compatible recent confirmed purchase cost and scales the batch',()=>{
    expect(estimateRecipeCost(meal,context())).toMatchObject({complete:true,amountCents:200,perServingCents:50});
    expect(estimateRecipeCost(meal,context(),8)).toMatchObject({complete:true,amountCents:400,perServingCents:50});
    expect(estimateRecipeCost({...meal,recipeIngredients:[{name:'Rice',qty:1,unit:'kg',stockId:'stock'}]},context())).toMatchObject({amountCents:400,perServingCents:100});
  });
  it('does not use a pending or mismatched household, unknown void state or voided expense',()=>{
    expect(context({}, {confirmed:false})).toBeNull();
    expect(context({}, {householdId:'another'})).toBeNull();
    expect(context({}, {voided:null})).toBeNull();
    expect(estimateRecipeCost(meal, context({}, {voided:new Set(['p'])}))).toMatchObject({complete:false,perServingCents:null});
  });
  it('does not substitute stale, future, unreconciled, duplicate, foreign currency or zero prices',()=>{
    for(const invalid of [{...purchase,date:'2026-12-30'},{...purchase,totalCents:30},{...purchase,currency:'USD'},
      {...purchase,lines:[line,line],totalCents:800},{...purchase,lines:[{...line,amountCents:0}],totalCents:0}]){
      expect(estimateRecipeCost(meal,context({purchases:[invalid]}))).toMatchObject({complete:false,perServingCents:null});
    }
    const stale=estimateRecipeCost(meal,context({purchases:[{...purchase,date:'2026-08-03'}]}));
    expect(stale).toMatchObject({complete:false,perServingCents:null,stale:1});
  });
  it('does not invent missing amounts, product matches, conversions or servings',()=>{
    for(const ingredient of [{name:'Rice',qty:500,unit:'g'},{name:'Rice',qty:null,unit:'g',productId:'rice'},
      {name:'Rice',qty:2,unit:'cups',productId:'rice'},{name:'Rice',qty:500,unit:'ml',productId:'rice'}]){
      expect(estimateRecipeCost({...meal,recipeIngredients:[...meal.recipeIngredients,ingredient]},context())).toMatchObject({complete:false,perServingCents:null,priced:1});
    }
    expect(estimateRecipeCost({...meal,recipeServings:null},context())).toMatchObject({complete:false,perServingCents:null,servings:null});
  });
});

describe('cost-only ingredient exclusions',()=>{
  it('excludes salt and pepper to taste, but not measured amounts or unrelated ingredients',()=>{
    for(const salt of [
      {name:'Salz',qty:'nach Geschmack',unit:''},
      {name:'Schwarzer Pfeffer (ca., optional)',qty:null,unit:''},
      {name:'sal',qty:'al gusto',unit:''},
      {name:'black pepper',qty:'to taste',unit:''}
    ]){
      expect(estimateRecipeCost({...meal,recipeIngredients:[...meal.recipeIngredients,salt]},context())).toMatchObject({
        complete:true,amountCents:200,perServingCents:50,ignoredCount:1
      });
    }
    for(const included of [{name:'Salz',qty:500,unit:'g'},
      {name:'Salzgebäck',qty:'nach Geschmack'}, {name:'Paprika',qty:'to taste'},
      {name:'Salz',qty:'nach Geschmack',ignoreCost:false}]){
      expect(estimateRecipeCost({...meal,recipeIngredients:[...meal.recipeIngredients,included]},context())).toMatchObject({
        complete:false,perServingCents:null,ignoredCount:0
      });
    }
  });
  it('honors explicit exclusion without returning zero for entirely excluded or unpriced included recipes',()=>{
    const ignored={name:'Oil',qty:10,unit:'ml',ignoreCost:true};
    expect(estimateRecipeCost({...meal,recipeIngredients:[...meal.recipeIngredients,ignored]},context())).toMatchObject({
      complete:true,amountCents:200,ignoredCount:1
    });
    expect(estimateRecipeCost({...meal,recipeIngredients:[ignored]},context())).toMatchObject({
      complete:false,amountCents:null,perServingCents:null,ignoredCount:1
    });
    expect(estimateRecipeCost({...meal,recipeIngredients:[ignored,{name:'Rice',qty:5,unit:'g'}]},context())).toMatchObject({
      complete:false,perServingCents:null,ignoredCount:1
    });
  });
});
