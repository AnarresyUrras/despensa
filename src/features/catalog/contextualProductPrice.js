import { normalizedOfferEdit, observeNormalizedOffer } from './normalizedOffers.js';

// The only fields this inline editor may change. The normal catalog RPC
// still validates every value and checks the exact observed product/offer.
const keys=new Set(['packSize','unit','averageItemGrams','preparedYieldLiters','recipeSpoonGrams','usualPrice','usualRetailer']);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

export function contextualProductPriceEdit({observed,changes}={},data,pricing,locations) {
  const old=observed?.expectedProduct;
  if(!old || !changes || !data || !(pricing instanceof Map) || !Array.isArray(locations) || !Object.keys(changes).length ||
      Object.keys(changes).some(key=>!keys.has(key))) return null;
  const product=data.products?.find(row=>row.id===old.id);
  if(!same(product,old) || !same(pricing.get(old.id)??null,observed.expectedOffer)) return null;
  const offer=observed.expectedOffer;
  const packageEdit=Object.hasOwn(changes,'packSize') || Object.hasOwn(changes,'unit');
  const priceEdit=Object.hasOwn(changes,'usualPrice') || Object.hasOwn(changes,'usualRetailer');
  const draft={
    name:old.name,packSize:old.packSize??'',unit:old.packUnit==='pieces'?'Stk':old.packUnit??'',
    defaultLocationId:old.defaultLocationId??'',usualPrice:offer?.usualCents>0 ? (offer.usualCents/100).toFixed(2) : '',
    targetPrice:offer?.targetCents>0 ? (offer.targetCents/100).toFixed(2) : '',
    ...(offer && Object.hasOwn(offer,'usualRetailer') ? {usualRetailer:offer.usualRetailer} : {}),
    ...changes
  };
  const request=normalizedOfferEdit(observed,draft,old.id,locations,data.retailers);
  if(!request || (packageEdit && (!request.product.packSize || !request.product.packUnit)))return null;
  // Do not opportunistically normalize unrelated legacy master metadata,
  // clear other fields, or persist a derived historical reference price.
  request.product={...old,
    ...(packageEdit ? {packSize:request.product.packSize,packUnit:request.product.packUnit} : {}),
    ...(Object.hasOwn(changes,'averageItemGrams') && Object.hasOwn(request.product,'averageItemGrams') ?
      {averageItemGrams:request.product.averageItemGrams} : {}),
    ...(Object.hasOwn(changes,'preparedYieldLiters') && Object.hasOwn(request.product,'preparedYield') ?
      {preparedYield:request.product.preparedYield} : {}),
    ...(Object.hasOwn(changes,'recipeSpoonGrams') && Object.hasOwn(request.product,'recipeSpoonGrams') ?
      {recipeSpoonGrams:request.product.recipeSpoonGrams} : {})};
  if(!priceEdit)request.offer=offer;
  return request;
}

export function sameObservedProductPrice(product,observed){
  return same(observeNormalizedOffer(product),observed);
}
