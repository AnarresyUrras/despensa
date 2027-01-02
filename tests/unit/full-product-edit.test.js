import { describe,it,expect } from 'vitest';
import { fullProductEdit } from '../../src/features/catalog/fullProductEdit.js';
import { inspectCatalogPackageCorrection,isNormalizedCatalogOfferMutation } from '../../src/features/catalog/normalizedOffers.js';

const id='product-5c0d317a-bef2-4c7b-80f7-2e6efb959229';
const loc='loc-shelf';
const old={id,name:'Kochsahne',ean:'1234',stockUnit:'packages',categoryId:null,defaultLocationId:null,packSize:200,packUnit:'g',usage:'ingredient'};
const stock={id:'stock-a',productId:id,closed:3,opened:1,openedRemaining:null,locationId:loc};
const meal={id:'meal-a',ingredients:[{name:'cream',qty:200,productId:id,productEan:'1234'}],recipeIngredients:[{name:'cream',quantity:200,productId:id,productEan:'1234'}]};
const observed={expectedProduct:old,expectedOffer:null};
const data={products:[old],stock:[stock],categories:[{id:'cat-dairy'}],freezerMeals:[meal]};
const locations=[{id:loc,name:'Shelf'}];
const draft={name:'Cream',ean:'4567',stockUnit:'cartons',categoryId:'cat-dairy',usage:'other',packSize:'200',unit:'ml',
  averageItemGrams:'',preparedYieldLiters:'',usualPrice:'1.49',targetPrice:'1.20',usualRetailer:'Rewe',defaultLocationId:loc};
const request=(changes={},source=data)=>fullProductEdit({observed,draft:{...draft,...changes}},source,new Map(),locations);

describe('full canonical product editor',()=>{
  it('changes all explicit product fields; carries exact linked barcode rows and reviewed stock, preserving source',()=>{
    const result=request();
    expect(result.payload.product).toEqual({...old,name:'Cream',ean:'4567',stockUnit:'cartons',categoryId:'cat-dairy',usage:'other',packUnit:'ml',defaultLocationId:loc});
    expect(result.payload.offer).toEqual({usualCents:149,targetCents:120,usualRetailer:'Rewe',observations:[]});
    expect(result.payload.expectedRecipes).toEqual([meal]);
    result.payload.expectedStocks=inspectCatalogPackageCorrection(data,result.payload).expectedStocks;
    expect(isNormalizedCatalogOfferMutation(result.payload)).toBe(true);
    expect(result.payload.expectedStocks).toEqual([stock]);
    expect(data.products[0]).toEqual(old);
    expect(meal.ingredients[0].productEan).toBe('1234');
  });
  it('blocks incompatible residual volume with exact actionable placement rather than reinterpreting the number',()=>{
    const measured={...stock,openedRemaining:80};
    const source={...data,stock:[measured]};
    expect(inspectCatalogPackageCorrection(source,request({},source).payload,true)).toEqual({error:'catalog.validation.packageRemainder',blockingStocks:[measured]});
  });
  it('denies duplicate barcode, stale product, missing category and null stock unit',()=>{
    expect(request({name:'  OTHER  '}, {...data,products:[old,{...old,id:'other',ean:'9999',name:'Other'}]})).toEqual({error:'catalog.full.nameDuplicate',name:'Other'});
    expect(request({}, {...data,products:[old,{...old,id:'other',ean:'4567',name:'Other'}]})).toEqual({error:'catalog.full.barcodeDuplicate',name:'Other'});
    expect(request({}, {...data,products:[{...old,name:'Changed'}]})).toEqual({error:'catalog.contextual.changed'});
    expect(request({categoryId:'nope'})).toEqual({error:'catalog.full.categoryInvalid'});
    expect(request({stockUnit:''})).toEqual({error:'catalog.full.stockUnitInvalid'});
  });
  it('corrects g to ml without creating a price and retains a missing barcode link',()=>{
    const result=request({ean:'1234',usualPrice:'',targetPrice:'',usualRetailer:''});
    expect(result.payload.offer).toBeNull();
    expect(result.payload).not.toHaveProperty('expectedRecipes');
    expect(result.payload.product.packUnit).toBe('ml');
  });
});
