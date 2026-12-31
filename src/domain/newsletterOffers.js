import { matchReceiptProduct } from './receipts/productMatcher.js';
import { priceTimelineWindow } from './productPriceTimeline.js';

// Verified structured evidence only: never load arbitrary email, HTML or URLs.
const hosts = new Map([
  ['Lidl', ['lidl.de','www.lidl.de']], ['REWE',['rewe.de','www.rewe.de']],
  ['NORMA',['norma-online.de','www.norma-online.de']], ['Kaufland',['filiale.kaufland.de','leaflets.kaufland.com']]
]);
const units = new Map([['g',['kg',.001]],['kg',['kg',1]],['ml',['l',.001]],['l',['l',1]],['pieces',['piece',1]]]);
const positive = value => Number.isFinite(value) && value > 0 && value <= 1e9;
const cents = value => Number.isSafeInteger(value) && positive(value);
const postcode = v => typeof v === 'string' && /^\d{5}$/u.test(v);
const text = (value, limit) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= limit && !/\p{Cc}/u.test(value);
const dayNumber = day => {
  if(typeof day !== 'string'||!/^\d{4}-\d{2}-\d{2}$/u.test(day))return null;
  const time=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===day?time:null;
};
function publicSource(retailer, sourceUrl) {
  if(!text(sourceUrl,600))return null;
  try {
    const url=new URL(sourceUrl);
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&hosts.get(retailer)?.includes(url.hostname)?url.href:null;
  }catch{return null;}
}
function flyerMetadata(row, manual) {
  if(!row||!hosts.has(row.retailer)||!['store','delivery'].includes(row.channel)||(row.channel==='delivery'&&row.retailer!=='REWE')||
    !(row.region==='DE'||postcode(row.region))||dayNumber(row.validFrom)===null||dayNumber(row.validUntil)===null||row.validFrom>row.validUntil)return null;
  const missingSource=row.sourceUrl==null||row.sourceUrl==='';
  const sourceUrl=missingSource?null:publicSource(row.retailer,row.sourceUrl);
  return (sourceUrl||(manual&&missingSource))?{retailer:row.retailer,channel:row.channel,region:row.region,validFrom:row.validFrom,validUntil:row.validUntil,sourceUrl}:null;
}
// Automated ingestion still requires a verified official public reference.
export const verifiedFlyerMetadata = row => flyerMetadata(row,false);
// Manual imports are local evidence, never assigned a fabricated URL.
export const verifiedManualFlyerMetadata = row => flyerMetadata(row,true);
function normalizeOffer(row, verifyMetadata) {
  const metadata=verifyMetadata(row);
  if(!metadata||!text(row.name,240)||!cents(row.priceCents)||!positive(row.quantity)||!units.has(row.unit)||
    (row.unit==='pieces'&&!Number.isSafeInteger(row.quantity))||!['conditional','unconditional','unknown'].includes(row.condition)||
    (row.condition==='conditional'?!text(row.conditionText,300):row.condition==='unconditional'?row.conditionText!=='':!(row.conditionText===''||text(row.conditionText,300))))return null;
  const [comparableUnit,factor]=units.get(row.unit);
  const comparableQuantity=Math.round(row.quantity*factor*1e9)/1e9;
  const unitCents=row.priceCents/comparableQuantity;
  if(!positive(comparableQuantity)||comparableQuantity<.000001||!positive(unitCents))return null;
  const key=JSON.stringify([row.retailer,row.channel,row.region,row.name.normalize('NFC').replace(/\s+/gu,' ').toLowerCase(),row.priceCents,
    comparableQuantity,comparableUnit,row.validFrom,row.validUntil,row.condition,row.conditionText]);
  return {...metadata,key,name:row.name,priceCents:row.priceCents,quantity:row.quantity,unit:row.unit,comparableQuantity,comparableUnit,unitCents,condition:row.condition,conditionText:row.conditionText};
}
export const normalizeNewsletterOffer = row => normalizeOffer(row,verifiedFlyerMetadata);
export const normalizeManualFlyerOffer = row => normalizeOffer(row,verifiedManualFlyerMetadata);
export const newsletterOfferCandidates = (rawOffers,context) => offerCandidates(rawOffers,context,normalizeNewsletterOffer);
export const manualFlyerOfferCandidates = (rawOffers,context) => offerCandidates(rawOffers,context,normalizeManualFlyerOffer);
function offerCandidates(rawOffers,context={}, normalize) {
  const {products,timeline,today,region,channel,purchaseChannels,alertedKeys=new Set()}=context??{};
  const alerts=[],review=[];
  if(!Array.isArray(rawOffers)||rawOffers.length>1000||!Array.isArray(products)||!Array.isArray(timeline)||dayNumber(today)===null||
    !postcode(region)||!['store','delivery'].includes(channel)||!(purchaseChannels instanceof Map)||!(alertedKeys instanceof Set))return {alerts,review};
  const catalog=products.filter(p=>p&&text(p.id,120)&&text(p.name,240));
  const observations=priceTimelineWindow(timeline,today,90).filter(row=>row.source==='purchase'&&purchaseChannels.get(row.key)===channel&&cents(row.amountCents)&&positive(row.comparableQuantity));
  const seen=new Set();
  for(const raw of rawOffers){
    const row=normalize(raw);
    if(!row||seen.has(row.key))continue;
    seen.add(row.key);
    const skip=reason=>review.push({...row,reason});
    if(row.channel!==channel){skip('channel');continue;}
    if(row.validFrom>today||row.validUntil<today){skip('inactive');continue;}
    if(row.region!=='DE'&&row.region!==region){skip('region');continue;}
    if(row.condition!=='unconditional'){skip('condition');continue;}
    const match=matchReceiptProduct({kind:'product',description:row.name},row.retailer,catalog);
    if(!match.productId){skip(match.source);continue;}
    const productUnit=units.get(catalog.find(p=>p.id===match.productId)?.packUnit)?.[0];
    if(productUnit&&productUnit!==row.comparableUnit){skip('unit');continue;}
    const references=observations.filter(item=>item.productId===match.productId&&item.unit===row.comparableUnit);
    const total=references.reduce((s,item)=>s+item.amountCents,0),quantity=references.reduce((s,item)=>s+item.comparableQuantity,0);
    const referenceUnitCents=total/quantity;
    if(!references.length||!Number.isSafeInteger(total)||!positive(quantity)||!positive(referenceUnitCents)){skip('no-confirmed-price');continue;}
    if(Math.round(referenceUnitCents)<=Math.round(row.unitCents)||alertedKeys.has(row.key))continue;
    alerts.push({...row,productId:match.productId,match:match.source,referenceCount:references.length,referenceDays:90,referenceUnitCents,savingPercent:(referenceUnitCents-row.unitCents)/referenceUnitCents*100});
  }
  alerts.sort((a,b)=>b.savingPercent-a.savingPercent||a.key.localeCompare(b.key));
  return {alerts,review};
}
