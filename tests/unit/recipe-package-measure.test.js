import {describe,expect,it} from 'vitest';
import {explicitRecipePackageMeasure} from '../../src/features/recipes/recipePackageMeasure.js';
import {createRecipeCostContext,estimateRecipeCost,recipeProductPricePlan} from '../../src/features/recipes/recipeCost.js';
import {recordedPriceIndex,recipeEstimate} from '../../src/features/spending/budgetAnalytics.js';

const id='product-fixture';
const product={id,name:'Fixture produce',packSize:500,packUnit:'g'};
const data={storageVersion:2,householdId:'home',products:[product],stock:[{id:'stock',productId:id}],purchases:[],retailers:[]};
const cutoff='2026-12-29';
const offer={usualCents:250,targetCents:0,observations:[]};
const price=new Map([[id,offer]]);
const context=(overrides={},pricing=price)=>createRecipeCostContext({...data,...overrides},{householdId:'home',confirmed:true,voided:new Set(),cutoff,pricing});
const ingredient={name:'geschälte Tomaten (je ca. 400 g)',qty:2,unit:'Dosen',productId:id};
const recipe={id:'fixture',recipeServings:4,recipeIngredients:[ingredient]};

describe('explicit per-container quantity evidence',()=>{
  it.each([
    ['geschälte Tomaten (je ca. 400 g)',2,'Dosen',800,'g',400,true],
    ['Kidneybohnen (je ca 400 g)',3,'Dosen',1200,'g',400,true],
    ['Beans (400 g each)',2,'cans',800,'g',400,false],
    ['Beans (about 400 g each)',2,'tins',800,'g',400,true],
    ['Beans each approx. 400 g',2,'cans',800,'g',400,true],
    ['Tomate (cada lata 400 g)',2,'latas',800,'g',400,false],
    ['Tomate (400 g por lata)',2,'latas',800,'g',400,false],
    ['Tomate à 0,4 kg',2,'Dosen',800,'g',400,false],
    ['Juice (each 0.75 l)',2,'bottles',1500,'ml',750,false],
    ['Salsa 400 ml per bottle',3,'botellas',1200,'ml',400,false],
    ['Sauce (je Glas 250 ml)','1/2','Gläser',125,'ml',250,false],
    ['Salsa (cada bote 0,4 kg)',2,'botes',800,'g',400,false],
    ['Juice (.5 l per bottle)',2,'bottles',1000,'ml',500,false]
  ])('supports explicit DE/ES/EN quantity %s',(name,qty,unit,quantity,canonical,perPackage,approximate)=>{
    expect(explicitRecipePackageMeasure({name,qty,unit})).toEqual({quantity,unit:canonical,perPackage,approximate});
  });
  it.each([
    ['Tomatoes (400 g)',2,'cans'],
    ['Tomatoes (400 g total)',2,'cans'],
    ['Tomatoes (je 400–500 g)',2,'Dosen'],
    ['Tomatoes (je 400 g / 240 g drained)',2,'cans'],
    ['Tomatoes 800 g (je 400 g)',2,'Dosen'],
    ['Tomatoes (je 400 g) 2%',2,'Dosen'],
    ['Tomatoes (400 g per bottle)',2,'cans'],
    ['Tomatoes (400 g per)',2,'cans'],
    ['Tomatoes (je 400 g)',2,'Stk'],
    ['Tomatoes (je 400 g)',2,'EL'],
    ['Tomatoes (je 400 g)',null,'Dosen'],
    ['Tomatoes (je 0 g)',2,'Dosen'],
    ['Tomatoes (je 400 g)',Number.MAX_SAFE_INTEGER,'Dosen'],
    ['Tomatoes (je 400 mg)',2,'Dosen'],
    ['Tomatoes (je 400 g und 500 g)',2,'Dosen']
  ])('rejects ambiguous, invalid, or unsupported evidence %s',(name,qty,unit)=>{
    expect(explicitRecipePackageMeasure({name,qty,unit})).toBeNull();
  });
});

describe('recipe cost only',()=>{
  it('uses the recipe portion weight, not the current package size; scales multiple and approximate quantities',()=>{
    const result=estimateRecipeCost(recipe,context());
    expect(result).toMatchObject({complete:true,amountCents:400,perServingCents:100,usesRecipePackageMeasure:true,
      usesApproximateRecipePackageMeasure:true,lines:[{source:'usual',recipePackageMeasure:{quantity:800,unit:'g',perPackage:400,approximate:true}}]});
    expect(estimateRecipeCost(recipe,context(),8)).toMatchObject({amountCents:800,perServingCents:100});
    expect(data.products[0].packSize).toBe(500);
    expect(recipe.recipeIngredients[0]).toEqual(ingredient);
    expect(estimateRecipeCost({...recipe,recipeIngredients:[{...ingredient,name:'Beans (400 g each)',unit:'cans'}]},context()))
      .toMatchObject({usesRecipePackageMeasure:true,usesApproximateRecipePackageMeasure:false,amountCents:400});
  });
  it('supports compatible ml prices and refuses g/ml crossover',()=>{
    const purchase={...recipe,recipeIngredients:[{...ingredient,name:'Sauce (je 400 ml)',unit:'Flaschen'}]};
    expect(estimateRecipeCost(purchase,context())).toMatchObject({complete:false,perServingCents:null,lines:[{reason:'unit'}]});
    expect(estimateRecipeCost(purchase,context({products:[{...product,packUnit:'ml'}]}))).toMatchObject({complete:true,amountCents:400});
    expect(estimateRecipeCost(recipe,context({products:[{...product,packUnit:'ml'}]}))).toMatchObject({complete:false,lines:[{reason:'unit'}]});
  });
  it('uses existing recent compatible paid evidence when no usual price, and never modifies historical stock valuations',()=>{
    const line={id:'line',productId:id,packSize:500,packUnit:'g',packageCount:1,amountCents:200,onOffer:true};
    const purchase={id:'receipt',date:cutoff,currency:'EUR',totalCents:200,lines:[line]};
    const source={...data,purchases:[purchase]};
    expect(estimateRecipeCost(recipe,context({purchases:[purchase]},new Map()))).toMatchObject({complete:true,amountCents:320,lines:[{source:'purchase'}]});
    const index=recordedPriceIndex(source.purchases);
    expect(recipeEstimate(recipe,source,index,cutoff)).toMatchObject({complete:false,lines:[{reason:'quantity'}]});
    expect(estimateRecipeCost(recipe,context({purchases:[{...purchase,date:'2026-01-01'}]},new Map())))
      .toMatchObject({complete:false,lines:[{reason:'stale'}]});
  });
  it('keeps existing average item mass path and never substitutes it for ambiguous container sizes',()=>{
    const withWeight=context({products:[{...product,averageItemGrams:100}]});
    expect(estimateRecipeCost({...recipe,recipeIngredients:[{...ingredient,name:'Onion',qty:1,unit:''}]},withWeight))
      .toMatchObject({complete:true,amountCents:50,usesAverageItemWeight:true});
    expect(estimateRecipeCost({...recipe,recipeIngredients:[{...ingredient,name:'Tomatoes (400 g)'}]},withWeight))
      .toMatchObject({complete:false,lines:[{reason:'quantity'}]});
  });
  it('offers the existing price-only contextual editor when a compatible recipe package is known but a price is missing',()=>{
    const ctx=context({},new Map());const line=estimateRecipeCost(recipe,ctx).lines[0];
    expect(recipeProductPricePlan(ingredient,ctx,line).fields).toMatchObject({pack:false,weight:false,price:true});
    const noPack=context({products:[{...product,packSize:null,packUnit:null}]},new Map());
    expect(recipeProductPricePlan(ingredient,noPack,estimateRecipeCost(recipe,noPack).lines[0]).fields)
      .toMatchObject({pack:true,weight:false,price:true,units:['g']});
  });
});

describe('explicit clove counts and manually entered average mass',()=>{
  const garlic={...product,name:'Knoblauch',packSize:200,averageItemGrams:7};
  const usual=new Map([[id,{usualCents:119,targetCents:0,observations:[]}]]);
  it.each(['Zehe','Zehen','clove','cloves','diente','dientes'])('uses the confirmed 7g per clove for %s',unit=>{
    const garlicRecipe={...recipe,recipeIngredients:[{name:'Knoblauch',qty:2,unit,productId:id}]};
    expect(estimateRecipeCost(garlicRecipe,context({products:[garlic]},usual)))
      .toMatchObject({complete:true,amountCents:8,perServingCents:2,usesAverageItemWeight:true});
    const noAverage=context({products:[{...garlic,averageItemGrams:null}]},usual);
    const missing=estimateRecipeCost(garlicRecipe,noAverage).lines[0];
    expect(recipeProductPricePlan(garlicRecipe.recipeIngredients[0],noAverage,missing))
      .toMatchObject({countUnit:unit,fields:{weight:true,pack:false,price:false}});
  });
  it.each(['Knolle','bulb','cabeza','Scheibe','slice','EL','tbsp','TL','tsp'])('does not interpret other distinct count or volume units %s as garlic cloves',unit=>{
    expect(estimateRecipeCost({...recipe,recipeIngredients:[{name:'Knoblauch',qty:2,unit,productId:id}]},
      context({products:[garlic]},usual))).toMatchObject({complete:false,perServingCents:null});
  });
  it('requires the average to be present and valid; never infers it from package size or price',()=>{
    for(const averageItemGrams of [null,undefined,0,-1,'7']){
      expect(estimateRecipeCost({...recipe,recipeIngredients:[{name:'Garlic',qty:1,unit:'clove',productId:id}]},
        context({products:[{...garlic,averageItemGrams}]},usual))).toMatchObject({complete:false,perServingCents:null});
    }
  });
});

describe('current recipe price from known piece-based package',()=>{
  const sticks={...product,name:'Fixture cinnamon sticks',packSize:4,packUnit:'pieces'};
  const usual=new Map([[id,{usualCents:229,targetCents:0,observations:[]}]]);
  const byCount=(unit,qty=2)=>({...recipe,recipeServings:10,recipeIngredients:[{name:'Cinnamon sticks',qty,unit,productId:id}]});
  it.each(['','Stück','Stk','Stk.','pieces','piece','pcs','unidades','unidad','ud.','units'])('prices a measured pack and explicitly counted or blank-unit quantity %j',unit=>{
    expect(estimateRecipeCost(byCount(unit),context({products:[sticks]},usual))).toMatchObject({
      complete:true,amountCents:115,perServingCents:12,lines:[{source:'usual'}]});
    expect(estimateRecipeCost(byCount(unit),context({products:[sticks]},usual)).usesAverageItemWeight).toBeUndefined();
  });
  it('handles an explicit fractional item and scales servings without altering the package',()=>{
    expect(estimateRecipeCost(byCount('piece','1/2'),context({products:[sticks]},usual))).toMatchObject({amountCents:29});
    expect(estimateRecipeCost(byCount(''),context({products:[sticks]},usual),20)).toMatchObject({amountCents:229});
    expect(sticks.packSize).toBe(4);
  });
  it.each(['Dosen','Packungen','packages','cans','EL','TL','tbsp','g','ml','Zehen','slice'])('does not equate %j to an individual piece',unit=>{
    expect(estimateRecipeCost(byCount(unit),context({products:[sticks]},usual))).toMatchObject({complete:false,perServingCents:null});
  });
  it('requires a valid count pack, quantity and explicit association',()=>{
    for(const invalid of [{...sticks,packSize:null,packUnit:null},{...sticks,packSize:0},{...sticks,packSize:1.5},{...sticks,packUnit:'g'}]){
      expect(estimateRecipeCost(byCount(''),context({products:[invalid]},usual))).toMatchObject({complete:false});
    }
    for(const qty of [null,0,-1,'some',Infinity]) expect(estimateRecipeCost(byCount('',qty),context({products:[sticks]},usual))).toMatchObject({complete:false});
    expect(estimateRecipeCost({...byCount(''),recipeIngredients:[{name:'Cinnamon sticks',qty:2,unit:''}]},context({products:[sticks]},usual))).toMatchObject({complete:false});
  });
  it('falls back to eligible paid piece history only, preserves usual precedence and offers missing-price editor',()=>{
    const line={id:'line',productId:id,packSize:4,packUnit:'pieces',packageCount:1,amountCents:200,onOffer:true};
    const purchase={id:'receipt',date:cutoff,currency:'EUR',totalCents:200,lines:[line]};
    const source={...data,products:[sticks],purchases:[purchase]};
    expect(estimateRecipeCost(byCount(''),context({products:[sticks],purchases:[purchase]},new Map()))).toMatchObject({amountCents:100,lines:[{source:'purchase'}]});
    expect(estimateRecipeCost(byCount(''),context({products:[sticks],purchases:[purchase]},usual))).toMatchObject({amountCents:115,lines:[{source:'usual'}]});
    expect(estimateRecipeCost(byCount(''),context({products:[sticks],purchases:[{...purchase,lines:[{...line,packUnit:'g'}]}]},new Map()))).toMatchObject({complete:false});
    expect(recipeEstimate(byCount(''),source,recordedPriceIndex(source.purchases),cutoff)).toMatchObject({complete:false});
    const missing=context({products:[sticks]},new Map());
    expect(recipeProductPricePlan(byCount('').recipeIngredients[0],missing,estimateRecipeCost(byCount(''),missing).lines[0]).fields)
      .toMatchObject({price:true,pack:false,weight:false});
  });
});
