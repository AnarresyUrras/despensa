import { describe, expect, it } from 'vitest';
import { recipeSpoonKey, recipeSpoonMeasure } from '../../src/features/recipes/recipeSpoonMeasure.js';
import { validRecipeSpoonGrams, parseRecipeSpoonGramsDraft } from '../../src/domain/recipeSpoonGrams.js';
import { createRecipeCostContext, estimateRecipeCost, recipeProductPricePlan } from '../../src/features/recipes/recipeCost.js';
import { recipeEstimate, recordedPriceIndex } from '../../src/features/spending/budgetAnalytics.js';

const id='product-11111111-1111-4111-8111-111111111111';
const product={id,name:'Cocoa',packSize:200,packUnit:'g',averageItemGrams:5,recipeSpoonGrams:{el:5,elHeaped:8,tl:2}};
const data={storageVersion:2,householdId:'home',products:[product],stock:[],purchases:[]};
const pricing=new Map([[id,{usualCents:400,targetCents:0,observations:[]}]]);
const ctx=p=>createRecipeCostContext({...data,products:[p]},{householdId:'home',confirmed:true,voided:new Set(),cutoff:'2027-01-02',pricing});
const meal=ingredient=>({id:'meal',recipeServings:2,recipeIngredients:[{name:'Kakaopulver, ungesüßt',qty:2,unit:'EL',productId:id,...ingredient}]});

describe('explicit spoon quantities for recipe costs only',()=>{
  it.each([['EL','Cocoa','el'],['Esslöffel','Kakaopulver, gehäuft','elHeaped'],['gehäufte EL','Cocoa','elHeaped'],['EL geh.','Cocoa','elHeaped'],['TL','Cocoa','tl'],['Teelöffel','gehäuftes Pulver','tlHeaped'],['cucharada','cacao colmado','elHeaped'],['cdta.','cacao rasa','tl'],['tbsp','heaped cocoa','elHeaped'],['tsp','level cocoa','tl'],['cups','Cocoa',null],['EL gestrichen','Cocoa gehäuft',null],['Stk','Cocoa',null]])('resolves %s / %s without inferring other dimensions',(unit,name,key)=>{
    expect(recipeSpoonKey({unit,name})).toBe(key);
  });
  it('scales and calculates the same recipe labels with separate confirmed level and heaped weights',()=>{
    const level=meal(), heaped=meal({name:'Kakaopulver, ungesüßt, gehäuft'});
    expect(estimateRecipeCost(level,ctx(product))).toMatchObject({complete:true,amountCents:20,perServingCents:10,usesSpoonWeight:true,lines:[{recipeSpoonMeasure:{key:'el',quantity:10,gramsPerSpoon:5}}]});
    expect(estimateRecipeCost(heaped,ctx(product),4)).toMatchObject({complete:true,amountCents:64,perServingCents:16,usesSpoonWeight:true});
    expect(estimateRecipeCost(meal({qty:'1/2',unit:'TL'}),ctx(product))).toMatchObject({complete:true,amountCents:2});
    expect(heaped.recipeIngredients[0]).toMatchObject({qty:2,unit:'EL',name:'Kakaopulver, ungesüßt, gehäuft'});
    expect(product.recipeSpoonGrams).toEqual({el:5,elHeaped:8,tl:2});
  });
  it('does not silently substitute item weight, level grams for heaped, other spoons, or incompatible pack units',()=>{
    const missing={...product,recipeSpoonGrams:{el:5}};
    for (const [ingredient,raw] of [[{name:'Kakao, gehäuft'},missing],[{unit:'TL'},missing],[{}, {...product,recipeSpoonGrams:null}],[{}, {...product,packUnit:'ml'}],[{qty:'0'},product]]) {
      expect(estimateRecipeCost(meal(ingredient),ctx(raw))).toMatchObject({complete:false,perServingCents:null});
    }
    expect(recipeSpoonMeasure(meal().recipeIngredients[0],{...product,recipeSpoonGrams:{el:0}})).toBeNull();
    expect(recipeEstimate(meal(),data,recordedPriceIndex([]),'2027-01-02')).toMatchObject({complete:false});
    const current=ctx(missing), recipe=meal({name:'Kakao, gehäuft'});
    const plan=recipeProductPricePlan(recipe.recipeIngredients[0],current,estimateRecipeCost(recipe,current).lines[0]);
    expect(plan.fields).toMatchObject({pack:false,weight:false,price:false,spoonWeight:'elHeaped'});
  });
  it('validates explicit metadata and clears individual fields without inferring any value',()=>{
    expect(parseRecipeSpoonGramsDraft({el:'5,5',elHeaped:'',tl:'2'})).toEqual({el:5.5,tl:2});
    expect(parseRecipeSpoonGramsDraft({el:''})).toBeNull();
    for(const invalid of [{cup:'4'},{el:'0'},{el:'-1'},{el:'Infinity'},{el:'2e3'},{el:'9007199254740992'},[],true])expect(parseRecipeSpoonGramsDraft(invalid)).toBeUndefined();
    for(const invalid of [{el:'5'},{el:0},{el:Infinity},{other:5},[]])expect(validRecipeSpoonGrams(invalid)).toBe(false);
    expect(validRecipeSpoonGrams(null)).toBe(true);
    expect(validRecipeSpoonGrams({el:5,tl:2})).toBe(true);
  });
});
