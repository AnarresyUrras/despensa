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
  it('does not substitute stale non-usual, future, unreconciled, duplicate, foreign currency or zero prices',()=>{
    for(const invalid of [{...purchase,date:'2026-12-30'},{...purchase,totalCents:30},{...purchase,currency:'USD'},
      {...purchase,lines:[line,line],totalCents:800},{...purchase,lines:[{...line,amountCents:0}],totalCents:0}]){
      expect(estimateRecipeCost(meal,context({purchases:[invalid]}))).toMatchObject({complete:false,perServingCents:null});
    }
    const stale=estimateRecipeCost(meal,context({purchases:[{...purchase,date:'2026-08-03',lines:[{...line,onOffer:true}]}]}));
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


describe('usual price is the primary recipe cost evidence',()=>{
  const pricing=new Map([[product.id,{usualCents:300,targetCents:50,observations:[]}]]);
  it('uses the manually entered usual price without any purchase, even after voiding old or discounted purchases',()=>{
    for(const purchases of [[],[{...purchase,date:'2020-01-01'}],[{...purchase,lines:[{...line,onOffer:true}]}]]){
      const estimate=estimateRecipeCost(meal,context({purchases},{pricing,voided:new Set(['p'])}));
      expect(estimate).toMatchObject({complete:true,amountCents:300,perServingCents:75,lines:[{source:'usual'}]});
    }
    expect(estimateRecipeCost(meal,context({}, {pricing}),8)).toMatchObject({amountCents:600,perServingCents:75});
  });
  it('uses the same derived usual price as Offers, even older than 90 days and preferred over a recent promotion',()=>{
    const old={...purchase,id:'old',date:'2020-01-01',lines:[{...line,onOffer:false}]};
    const discounted={...purchase,id:'sale',lines:[{...line,amountCents:100,onOffer:true}],totalCents:100};
    expect(estimateRecipeCost(meal,context({purchases:[old,discounted]}))).toMatchObject({amountCents:200,perServingCents:50,lines:[{source:'usual'}]});
    expect(estimateRecipeCost(meal,context({purchases:[old,discounted]},{voided:new Set(['old'])}))).toMatchObject({amountCents:50,lines:[{source:'purchase'}]});
  });
  it('does not use a wrong unit, unknown package or unconfirmed price sidecar',()=>{
    expect(context({}, {pricing,pricingReady:false})).toBeNull();
    expect(estimateRecipeCost(meal,context({products:[{...product,packSize:null}]},{pricing}))).toMatchObject({complete:false,perServingCents:null,lines:[{reason:'package'}]});
    expect(estimateRecipeCost(meal,context({products:[{...product,packUnit:'ml'}]},{pricing}))).toMatchObject({complete:false,perServingCents:null,lines:[{reason:'unit'}]});
    const bad={...meal,recipeIngredients:[{name:'Onion',qty:1,unit:'Stk'},{name:'Rice',productId:'rice',qty:2,unit:'EL'}]};
    expect(estimateRecipeCost(bad,context({}, {pricing}))).toMatchObject({lines:[{reason:'product'},{reason:'quantity'}]});
  });
});

describe('optional average item mass is recipe-cost evidence only',()=>{
  const onions={...product,name:'Zwiebeln gelb',packSize:750,averageItemGrams:100};
  const pricing=new Map([[onions.id,{usualCents:179,targetCents:50,observations:[]}]]);
  const recipe=unit=>({...meal,recipeIngredients:[{name:'Zwiebel',productId:onions.id,qty:1,unit}]});
  const scenario=(p=onions,options={})=>context({products:[p],purchases:[]},{pricing,...options});
  it.each(['','Stk','Stück','pieces'])('converts an explicit item count or blank unit %j with entered grams',unit=>{
    expect(estimateRecipeCost(recipe(unit),scenario())).toMatchObject({
      complete:true,amountCents:24,perServingCents:6,usesAverageItemWeight:true,
      lines:[{source:'usual',averageItemGrams:100}]
    });
    expect(estimateRecipeCost(recipe(unit),scenario(),8)).toMatchObject({amountCents:48,perServingCents:6});
  });
  it('uses the same usual price after scaling and can estimate half an item',()=>{
    const half={...recipe('Stk'),recipeIngredients:[{...recipe('Stk').recipeIngredients[0],qty:'1/2'}]};
    expect(estimateRecipeCost(half,scenario())).toMatchObject({amountCents:12,usesAverageItemWeight:true});
    const exact={...recipe('g'),recipeIngredients:[{...recipe('g').recipeIngredients[0],qty:100}]};
    expect(estimateRecipeCost(exact,scenario())).toMatchObject({amountCents:24});
    expect(estimateRecipeCost(exact,scenario()).usesAverageItemWeight).toBeUndefined();
  });
  it('rejects missing, invalid, cleared weight, unmatched items, volume and other units',()=>{
    for(const averageItemGrams of [undefined,null,0,-1,'100',Infinity,Number.MAX_SAFE_INTEGER+1]){
      expect(estimateRecipeCost(recipe(''),scenario({...onions,averageItemGrams}))).toMatchObject({complete:false,perServingCents:null});
    }
    for(const unit of ['ml','EL','TL','cups']){
      expect(estimateRecipeCost(recipe(unit),scenario())).toMatchObject({complete:false,perServingCents:null});
    }
    expect(estimateRecipeCost(recipe('Stk'),scenario({...onions,packUnit:'ml'}))).toMatchObject({complete:false,perServingCents:null});
    expect(estimateRecipeCost(recipe('Stk'),scenario(onions,{pricing:new Map()}))).toMatchObject({complete:false,perServingCents:null});
  });
  it('does not reprice historical pantry/freezer inventory estimates',async()=>{
    const {recipeEstimate,recordedPriceIndex}=await import('../../src/features/spending/budgetAnalytics.js');
    const history=recordedPriceIndex([{date:cutoff,lines:[{...line,packSize:750,amountCents:179,packageCount:1}]}]);
    expect(recipeEstimate(recipe(''),{...data,products:[onions]},history,cutoff)).toMatchObject({complete:false,perServingCents:null});
    expect(estimateRecipeCost(recipe(''),context({products:[onions],purchases:[{
      ...purchase,totalCents:179,lines:[{...line,packSize:750,amountCents:179,packageCount:1,onOffer:true}]
    }]}))).toMatchObject({complete:true,amountCents:24,lines:[{source:'purchase',averageItemGrams:100}]});
  });
});

describe('explicit prepared concentrate yield',()=>{
  const broth={...product,name:'Gemüsebrühe',packSize:150,packUnit:'g',preparedYield:{grams:150,liters:7.5}};
  const pricing=new Map([[broth.id,{usualCents:149,targetCents:0,observations:[]}]]);
  const cost=(ingredient,raw=broth,servings=1)=>estimateRecipeCost({ ...meal,recipeServings:1,recipeIngredients:[{name:'Gemüsebrühe',productId:broth.id,...ingredient}]},context({products:[raw],purchases:[]},{pricing}),servings);
  it('converts only the measured prepared volume, scales servings and uses cost evidence',()=>{
    expect(cost({qty:500,unit:'ml'})).toMatchObject({complete:true,amountCents:10,perServingCents:10,usesPreparedYield:true,lines:[{preparedGrams:10,source:'usual'}]});
    expect(cost({qty:0.5,unit:'l'},broth,2)).toMatchObject({complete:true,amountCents:20,perServingCents:10});
    expect(cost({qty:10,unit:'g'})).toMatchObject({complete:true,amountCents:10});
    expect(cost({qty:500,unit:'ml'},{...broth,packSize:300})).toMatchObject({complete:true,amountCents:5});
    expect(broth.preparedYield).toEqual({grams:150,liters:7.5});
  });
  it('never infers missing or invalid ratio, never changes ordinary volume calculations',()=>{
    for(const preparedYield of [undefined,null,{}, {grams:150,liters:0},{grams:150,liters:'7.5'}]){
      expect(cost({qty:500,unit:'ml'},{...broth,preparedYield})).toMatchObject({complete:false,perServingCents:null});
    }
    expect(cost({qty:500,unit:'ml'},{...broth,packUnit:'ml',packSize:500})).toMatchObject({complete:true,amountCents:149});
    expect(cost({qty:2,unit:'EL'})).toMatchObject({complete:false});
  });
});
