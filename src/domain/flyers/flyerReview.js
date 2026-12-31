import { matchReceiptProduct } from '../receipts/productMatcher.js';
import { priceTimelineWindow } from '../productPriceTimeline.js';
import { manualFlyerOfferCandidates, verifiedManualFlyerMetadata } from '../newsletterOffers.js';
import { confirmFlyerPromotion } from './flyerEvidence.js';

export function parseFlyerPageSelection(value){
  if(typeof value!=='string'||value.length>1000)return null;
  if(!value.trim())return undefined;
  const pages=[];
  for(const part of value.split(',')){
    const m=part.trim().match(/^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/u);
    if(!m)return null;
    const start=Number(m[1]),end=Number(m[2]??m[1]);
    if(start<1||end<start||end>200||pages.length+end-start+1>80)return null;
    for(let i=start;i<=end;i++)pages.push(i);
  }
  return new Set(pages).size===pages.length?pages:null;
}
export function flyerPriceCents(value){
  const m=typeof value==='string'&&value.trim().match(/^(\d{1,7})(?:[,.](\d{1,2}))?$/u);
  return m?Number(m[1])*100+Number((m[2]??'').padEnd(2,'0')):null;
}
export function flyerQuantity(value){
  return typeof value==='string'&&/^\d{1,8}(?:[,.]\d{1,6})?$/u.test(value.trim())?Number(value.trim().replace(',','.')):null;
}
export function confirmLocalFlyerRow(candidate,metadata,form){
  const context=verifiedManualFlyerMetadata(metadata);
  if(!context||!candidate||form?.verified!==true||form.validFrom<context.validFrom||form.validUntil>context.validUntil||
    candidate.retailer!==context.retailer||candidate.channel!==context.channel||candidate.region!==context.region||candidate.sourceUrl!==context.sourceUrl)return null;
  const original=candidate.conditionText?.trim()??'',edited=form.conditionText?.trim()??'';
  const conditionText=candidate.condition==='conditional'&&original&&!edited.includes(original)?[original,edited].filter(Boolean).join('; '):edited;
  return confirmFlyerPromotion(candidate,{name:form.name?.trim(),priceCents:flyerPriceCents(form.price),quantity:flyerQuantity(form.quantity),
    unit:form.unit,condition:form.condition,conditionText:form.condition==='unconditional'?'':conditionText,validFrom:form.validFrom,validUntil:form.validUntil},'confirmed-promotion');
}
export function flyerReferenceEvidence(row,context){
  if(!row||context?.confirmed?.storageVersion!==2||!Array.isArray(context.timeline)||!Array.isArray(context.confirmed.products))return [];
  const {products,purchases=[]}=context.confirmed;
  const match=matchReceiptProduct({kind:'product',description:row.name},row.retailer,products);
  if(!match.productId)return [];
  const deliveryKeys=new Set(purchases.filter(p=>p.invoice?.source==='rewe-delivery').flatMap(p=>(p.lines??[]).map(l=>JSON.stringify(['purchase',p.id,l.id]))));
  return priceTimelineWindow(context.timeline,context.today,90)
    .filter(p=>p.source==='purchase'&&p.productId===match.productId&&p.unit===row.comparableUnit&&Number.isSafeInteger(p.amountCents)&&p.amountCents>0&&Number.isFinite(p.comparableQuantity)&&p.comparableQuantity>0)
    .map(p=>({...p,knownChannel:deliveryKeys.has(p.key)?'delivery':null}));
}
export function compareReviewedFlyer(row,context,selectedKeys){
  if(!row||context?.confirmed?.storageVersion!==2||!Array.isArray(context.confirmed.products)||!Array.isArray(context.timeline)||!/^\d{5}$/u.test(context.region??'')||!/^\d{4}-\d{2}-\d{2}$/u.test(context.today??'')||!Number.isFinite(Date.parse(context.today+'T00:00:00Z')))return {state:'unavailable'};
  const refs=flyerReferenceEvidence(row,context),known=new Map(refs.flatMap(p=>p.knownChannel?[[p.key,p.knownChannel]]:selectedKeys?.has(p.key)?[[p.key,row.channel]]:[]));
  const result=manualFlyerOfferCandidates([row],{products:context.confirmed.products,timeline:context.timeline,today:context.today,region:context.region,channel:row.channel,purchaseChannels:known});
  if(result.alerts.length)return {state:'cheaper',alert:result.alerts[0]};
  if(result.review.length)return {state:'review',reason:result.review[0].reason};
  return {state:'not-cheaper'};
}

// A locally accepted correction must not leave the old confirmed price eligible
// for a flyer comparison. Wait for the authoritative snapshot, not an optimistic
// projection; a missing/changed line can no longer supply the old evidence.
export function hasOldCorrectedFlyerEvidence(confirmed, request) {
  if (!confirmed || !Array.isArray(confirmed.purchases)) return true;
  return request.purchases.some(({expected,changes}) => {
    const purchase=confirmed.purchases.find(item=>item.id===expected.id);
    if (!purchase) return false;
    return changes.some(change=>{
      const before=expected.lines.find(line=>line.id===change.id);
      const current=purchase.lines.find(line=>line.id===change.id);
      return current && before && current.packSize===before.packSize && current.packUnit===before.packUnit;
    });
  });
}
