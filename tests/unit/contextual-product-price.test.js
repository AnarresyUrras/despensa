import {describe,expect,it,vi} from 'vitest';
import {contextualProductPriceEdit} from '../../src/features/catalog/contextualProductPrice.js';
import {createCatalogActions} from '../../src/features/catalog/catalogActions.js';
import {createRecipeCostContext,estimateRecipeCost,recipeProductPricePlan} from '../../src/features/recipes/recipeCost.js';

const id='product-00000000-0000-4000-8000-000000000001';
const location={id:'loc-00000000-0000-4000-8000-000000000002',name:'Shelf'};
const onion={id,name:'Fixture onions',ean:'9876543210',categoryId:null,defaultLocationId:location.id,packSize:750,packUnit:'g',stockUnit:'bags'};
const offer={usualCents:179,targetCents:140,usualRetailer:'Rewe',observations:[{id:'00000000-0000-4000-8000-000000000003',shop:'Lidl',date:'2026-12-29',amountCents:150,size:750,unit:'g'}]};
const data={storageVersion:2,householdId:'home',products:[onion],locations:[location],retailers:[],stock:[],purchases:[]};
const pricing=new Map([[id,offer]]);
const observed={expectedProduct:onion,expectedOffer:offer};
const input=changes=>({observed,changes});
const ctx=(product=onion,price=pricing)=>createRecipeCostContext({...data,products:[product]},{
  householdId:'home',confirmed:true,voided:new Set(),cutoff:'2026-12-29',pricing:price});
const meal={id:'recipe',recipeServings:4,recipeIngredients:[{name:'Zwiebel',qty:1,unit:'',productId:id}]};
const plan=(product,price,ingredient=meal.recipeIngredients[0])=>{
  const context=ctx(product,price),line=estimateRecipeCost({...meal,recipeIngredients:[ingredient]},context).lines[0];
  return recipeProductPricePlan(ingredient,context,line);
};

describe('contextual catalog mutation',()=>{
  it('only writes the explicitly supplied average, preserving exact price/retailer/target/observations and product metadata',()=>{
    const result=contextualProductPriceEdit(input({averageItemGrams:'100'}),data,pricing,[location]);
    expect(result).toEqual({id,...observed,product:{...onion,averageItemGrams:100},offer});
    expect(onion.averageItemGrams).toBeUndefined();
    expect(contextualProductPriceEdit(input({averageItemGrams:'0'}),data,pricing,[location])).toBeNull();
    expect(contextualProductPriceEdit(input({averageItemGrams:'100',name:'unexpected'}),data,pricing,[location])).toBeNull();
  });
  it('refuses stale product or sidecar; no derived reference is persisted with an average-only update',()=>{
    expect(contextualProductPriceEdit(input({averageItemGrams:'100'}),{...data,products:[{...onion,name:'Changed'}]},pricing,[location])).toBeNull();
    expect(contextualProductPriceEdit(input({averageItemGrams:'100'}),data,new Map(),[location])).toBeNull();
    const metadataOnly=contextualProductPriceEdit({observed:{expectedProduct:onion,expectedOffer:null},changes:{averageItemGrams:'100'}},data,new Map(),[location]);
    expect(metadataOnly.offer).toBeNull();
  });
  it('changes only the missing package and usual price; does not normalize unrelated null stockUnit',()=>{
    const old={...onion,packSize:null,packUnit:null,stockUnit:null,defaultLocationId:null};
    const current={...data,products:[old]};
    const result=contextualProductPriceEdit({observed:{expectedProduct:old,expectedOffer:null},changes:{packSize:'500',unit:'g',usualPrice:'3.00',usualRetailer:'Lidl'}},current,new Map(),[]);
    expect(result.product).toEqual({...old,packSize:500,packUnit:'g'});
    expect(contextualProductPriceEdit({observed:{expectedProduct:old,expectedOffer:null},changes:{packSize:'500'}},current,new Map(),[])).toBeNull();
    expect(contextualProductPriceEdit({observed:{expectedProduct:old,expectedOffer:null},changes:{packSize:'',unit:'g'}},current,new Map(),[])).toBeNull();
    expect(result.offer).toEqual({usualCents:300,targetCents:0,observations:[],usualRetailer:'Lidl'});
  });
  it('reuses normal catalog RPC and package confirmation guard, including stale stock snapshot and price refresh',async()=>{
    const old={...onion,packSize:null,packUnit:null};
    const current={...data,products:[old],stock:[{id:'stock',productId:id,closed:2,opened:0,openedRemaining:null}]};
    const refresh=vi.fn(),runInventoryWorkflow=vi.fn((_action,_payload,callback)=>{callback();return true;});
    const {saveContextualProductPrice}=createCatalogActions({dataRef:{current},normalizedOffers:{ready:true,pricing,locations:[location],refresh},runInventoryWorkflow,setMessage:vi.fn()});
    vi.stubGlobal('confirm',vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
    const request={observed:{expectedProduct:old,expectedOffer:offer},changes:{packSize:'750',unit:'g'}};
    expect(await saveContextualProductPrice(request)).toEqual({cancelled:true});expect(runInventoryWorkflow).not.toHaveBeenCalled();
    expect(await saveContextualProductPrice(request)).toBe(true);
    expect(runInventoryWorkflow).toHaveBeenCalledWith('mutate_normalized_catalog_offer',expect.objectContaining({expectedStocks:current.stock,
      product:{...old,packSize:750,packUnit:'g'},offer}),expect.any(Function));
    expect(refresh).toHaveBeenCalledOnce();vi.unstubAllGlobals();
  });
});

describe('recipe diagnostics plan',()=>{
  it('offers only the missing average item mass for onion by count with known package and usual price',()=>{
    expect(plan(onion,pricing).fields).toMatchObject({pack:false,weight:true,price:false});
    expect(plan({...onion,averageItemGrams:100},pricing)).toBeNull();
    expect(plan(onion,new Map()).fields).toMatchObject({pack:false,weight:true,price:true});
  });
  it('offers missing known-compatible package and price, without inferring quantities or converting volume to mass',()=>{
    const missing={...onion,packSize:null,packUnit:null};
    expect(plan(missing,new Map(),{...meal.recipeIngredients[0],qty:250,unit:'g'}).fields).toMatchObject({pack:true,weight:false,price:true,units:['g']});
    expect(plan(onion,pricing,{...meal.recipeIngredients[0],qty:1,unit:'EL'}).fields).toMatchObject({pack:false,weight:false,spoonWeight:'el',price:false});
    expect(plan(onion,pricing,{...meal.recipeIngredients[0],qty:1,unit:'cups'})).toBeNull();
    expect(plan(onion,pricing,{...meal.recipeIngredients[0],qty:1,unit:'ml'}).fields).toMatchObject({pack:true,weight:false,price:false,yield:true,resolveMismatch:true});
    expect(plan(onion,pricing,{...meal.recipeIngredients[0],qty:null,unit:'g'})).toBeNull();
    expect(plan(onion,pricing,{name:'Zwiebel',qty:1,unit:''})).toBeNull();
  });
});

describe('prepared yield',()=>{
  it('saves explicit label evidence, preserves unrelated fields and allows clearing',()=>{
    const result=contextualProductPriceEdit(input({preparedYieldLiters:'37,5'}),data,pricing,[location]);
    expect(result).toEqual({id,...observed,product:{...onion,preparedYield:{grams:750,liters:37.5}},offer});
    const updated={...data,products:[result.product]};
    const clear=contextualProductPriceEdit({observed:{expectedProduct:result.product,expectedOffer:offer},changes:{preparedYieldLiters:''}},updated,pricing,[location]);
    expect(clear.product.preparedYield).toBeNull();
    for(const invalid of ['0','-1','1e2','7 litres','9007199254740992']){
      expect(contextualProductPriceEdit(input({preparedYieldLiters:invalid}),data,pricing,[location])).toBeNull();
    }
    const liquid={...onion,packUnit:'ml'};
    expect(contextualProductPriceEdit({observed:{expectedProduct:liquid,expectedOffer:offer},changes:{preparedYieldLiters:'7.5'}},{...data,products:[liquid]},pricing,[location])).toBeNull();
  });
});

it('preserves the label ratio when only the package size is corrected',()=>{
  const old={...onion,preparedYield:{grams:750,liters:37.5}};
  const result=contextualProductPriceEdit({observed:{expectedProduct:old,expectedOffer:offer},changes:{packSize:'1500',unit:'g'}},{...data,products:[old]},pricing,[location]);
  expect(result.product.preparedYield).toEqual(old.preparedYield);
});

it('offers explicit package correction and price entry for a linked incompatible product',()=>{
  const cream={...onion,name:'Kochsahne',packSize:200,packUnit:'pieces'};
  const ingredient={name:'Sahne zum Kochen',qty:100,unit:'ml',productId:id};
  const context=ctx(cream,new Map());
  const line=estimateRecipeCost({...meal,recipeIngredients:[ingredient]},context).lines[0];
  expect(line).toMatchObject({status:'missing',reason:'unit'});
  expect(recipeProductPricePlan(ingredient,context,line).fields).toMatchObject({pack:true,price:true,weight:false,units:['ml'],resolveMismatch:true});
  expect(plan(cream,pricing,ingredient).fields).toMatchObject({pack:true,price:false,resolveMismatch:true});
});

it('stores a confirmed spoon conversion separately without changing product quantity or usual price',()=>{
  const old={...onion,averageItemGrams:5,recipeSpoonGrams:{el:5,tl:2}};
  const current={...data,products:[old]};
  const snapshot={expectedProduct:old,expectedOffer:offer};
  const result=contextualProductPriceEdit({observed:snapshot,changes:{recipeSpoonGrams:{...old.recipeSpoonGrams,elHeaped:'8,5'}}},current,pricing,[location]);
  expect(result).toEqual({id,...snapshot,product:{...old,recipeSpoonGrams:{el:5,elHeaped:8.5,tl:2}},offer});
  expect(old.recipeSpoonGrams).toEqual({el:5,tl:2});
  expect(contextualProductPriceEdit({observed:snapshot,changes:{recipeSpoonGrams:{elHeaped:'0'}}},current,pricing,[location])).toBeNull();
  const cleared=contextualProductPriceEdit({observed:snapshot,changes:{recipeSpoonGrams:{el:'',tl:''}}},current,pricing,[location]);
  expect(cleared.product.recipeSpoonGrams).toBeNull();
});
