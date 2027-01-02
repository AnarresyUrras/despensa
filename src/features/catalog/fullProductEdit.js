import { normalizedOfferEdit } from './normalizedOffers.js';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const stockUnits=new Set(['packages','cans','jars','bags','pieces','cartons']);
const usages=new Set(['ingredient','readyMeal','other']);
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;

// A linked recipe's barcode is redundant identity evidence, never a separate
// product association. Only that evidence needs updating with the master.
export function linkedBarcodeRecipes(data,id,ean){
  return (data.freezerMeals??[]).filter(meal=>['ingredients','recipeIngredients'].some(key=>
    Array.isArray(meal[key]) && meal[key].some(row=>row?.productId===id && row.productEan && row.productEan!==ean)))
    .map(row=>structuredClone(row)).sort(byId);
}

export function fullProductEdit({observed,draft},data,pricing,locations){
  const old=observed?.expectedProduct;
  if(!old||!same(data.products?.find(row=>row.id===old.id),old)||!same(pricing?.get(old.id)??null,observed.expectedOffer))
    return {error:'catalog.contextual.changed'};
  const name=String(draft.name??'').trim();
  const key=value=>value.trim().replace(/\s+/gu,' ').toLowerCase().normalize('NFC');
  const duplicateName=name!==old.name&&data.products.find(row=>row.id!==old.id&&key(row.name)===key(name));
  if(duplicateName)return {error:'catalog.full.nameDuplicate',name:duplicateName.name};
  const ean=String(draft.ean??'').trim();
  if(ean!==old.ean&&!/^\d{0,80}$/u.test(ean))return {error:'catalog.full.barcodeInvalid'};
  const duplicate=data.products.find(row=>row.id!==old.id&&ean&&row.ean.trim()===ean);
  if(duplicate)return {error:'catalog.full.barcodeDuplicate',name:duplicate.name};
  const categoryId=draft.categoryId||null;
  if(categoryId!==old.categoryId&&categoryId!==null&&!data.categories?.some(row=>row.id===categoryId))
    return {error:'catalog.full.categoryInvalid'};
  const stockUnit=draft.stockUnit||null;
  if(stockUnit!==null&&!stockUnits.has(stockUnit) || stockUnit===null&&data.stock.some(row=>row.productId===old.id))
    return {error:'catalog.full.stockUnitInvalid'};
  if(draft.usage&&!usages.has(draft.usage))return {error:'catalog.full.usageInvalid'};
  const payload=normalizedOfferEdit(observed,draft,old.id,locations,data.retailers);
  if(!payload)return {error:'catalog.validation.normalizedOffer'};
  Object.assign(payload.product,{ean,categoryId,stockUnit});
  if(draft.usage)payload.product.usage=draft.usage;
  else delete payload.product.usage;
  if(ean!==old.ean)payload.expectedRecipes=linkedBarcodeRecipes(data,old.id,ean);
  return {payload};
}
