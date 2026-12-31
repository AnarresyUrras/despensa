import { normalizeManualFlyerOffer } from '../newsletterOffers.js';

const clean=v=>String(v??'').normalize('NFC').replace(/\s+/gu,' ').trim();
const amountPattern=/^(\d{1,4})[.,](\d{2})\s*(?:€|EUR)?\s*[*¹²³⁴ᵃᵇᶜᵈ°]*$/iu;
const measurePattern=/^(?:je\s*)?(?:(\d{1,3})\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*-?\s*(kg|g|ml|l)\b/iu;
const conditionPattern=/\b(?:mit\s+(?:Lid[lI1]\s*Plus|REWE\s*Bonus)|Lid[lI1]\s*Plus|REWE\s*Bonus|NORMA\s*Plus|Kaufland\s*Card(?:\s*XTRA)?|XTRA(?:[- ]?(?:Preis|Rabatt))?|Coupon|App[- ]?(?:Preis|Rabatt)|nur\s+mit|Kundenkarte)\b/iu;
const discountPattern=/(?:^|\s)[−-]\s*(\d{1,2})\s*%/u;
const startPattern=/\bab\s+(?:(?:mo|di|mi|do|fr|sa|so)\.?\s*)?(\d{1,2})[.]\s*(\d{1,2})[.]/iu;
const currency=value=>{
  const t=clean(value),m=t.match(amountPattern),d=t.match(/^[-–—][.,](\d{2})\s*[*¹²³⁴°]*$/u);
  return m?Number(m[1])*100+Number(m[2]):d?Number(d[1]):null;
};
export const hasPackageRange=value=>/\b\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l)?\s*[-–—]\s*\d+(?:[.,]\d+)?\s*-?\s*(?:kg|g|ml|l)\b/iu.test(value);
const size=value=>{
  const t=clean(value);
  if(/^je\s+stück\.?$/iu.test(t))return {quantity:1,unit:'pieces'};
  if(hasPackageRange(t)||/^\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l)\s*=/iu.test(t))return null;
  const m=t.match(measurePattern);
  if(!m)return null;
  const quantity=Number(m[2].replace(',','.'))*Number(m[1]??1);
  return quantity>0&&quantity<1e6?{quantity,unit:m[3].toLowerCase()}:null;
};
const unitRate=value=>{
  const m=clean(value).match(/(?:^|[;\s(])1\s*(kg|l)\s*=\s*(\d{1,4})[.,](\d{2})/iu);
  return m?{unit:m[1].toLowerCase(),cents:Number(m[2])*100+Number(m[3])}:null;
};
const toBase=({quantity,unit})=>({quantity:quantity/(unit==='g'||unit==='ml'?1000:1),unit:unit==='g'?'kg':unit==='ml'?'l':unit});
const isMetadata=value=>/^(?:je\b|je\d|ursprung\b|klasse\s*[i1]+\b|\d|[-−%*]|ab\b|uvp\b|normalpreis|statt\b|mit\b|plus\b|auch online|gültig\b|zzgl\b|pfand\b|standard|packung:|\w+\s*=)/iu.test(value)||conditionPattern.test(value);
function geometry(item,width,height,index){
  if(!Array.isArray(item?.poly)||item.poly.length!==4||!Number.isFinite(item.score)||item.score<.7||item.score>1||item.poly.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))return null;
  const x0=Math.min(...item.poly.map(p=>p[0]))/width,x1=Math.max(...item.poly.map(p=>p[0]))/width;
  const y0=Math.min(...item.poly.map(p=>p[1]))/height,y1=Math.max(...item.poly.map(p=>p[1]))/height;
  const text=clean(item.text);
  if(!text||text.length>400||x0<0||y0<0||x1>1.001||y1>1.001||x1<=x0||y1<=y0)return null;
  return {index,text,score:item.score,x0,x1,y0,y1,x:(x0+x1)/2,y:(y0+y1)/2,h:y1-y0};
}
const median=values=>{const v=[...values].sort((a,b)=>a-b);return v[Math.floor(v.length/2)]??0;};
function distance(box,price){
  const dx=box.x-price.x,dy=box.y-price.y;
  if(dx>.20||dx<-.43||dy>.09||dy<-.18)return Infinity;
  return Math.abs(dx)*(dx>.025?2.8:.8)+Math.abs(dy)*2.8;
}
function nearestBoxGroups(boxes,prices){
  const groups=prices.map(p=>({p,boxes:[],ambiguous:false}));
  for(const box of boxes){
    if(prices.includes(box))continue;
    const ranks=groups.map(g=>({g,d:distance(box,g.p)})).filter(r=>Number.isFinite(r.d)).sort((a,b)=>a.d-b.d);
    if(!ranks.length)continue;
    if(ranks.length>1&&ranks[1].d-ranks[0].d<.018){
      if(size(box.text)||hasPackageRange(box.text)||unitRate(box.text)||conditionPattern.test(box.text)){ranks[0].g.ambiguous=true;ranks[1].g.ambiguous=true;}
      continue;
    }
    ranks[0].g.boxes.push(box);
  }
  return groups;
}
function canonicalMeasure(boxes){
  if(boxes.some(b=>hasPackageRange(b.text)))return {measure:null,box:null,conflict:true};
  const measured=boxes.map(box=>({box,measure:size(box.text)})).filter(v=>v.measure);
  const explicit=measured.filter(v=>/^je\s*/iu.test(v.box.text)||/^\d{1,3}\s*[x×]/u.test(v.box.text));
  const supported=explicit.length?explicit:measured;
  if(!supported.length)return {measure:null,box:null,conflict:false};
  const values=supported.map(v=>toBase(v.measure));
  if(values.some(v=>v.unit!==values[0].unit||Math.abs(v.quantity-values[0].quantity)>1e-8))return {measure:null,box:null,conflict:true};
  return {...supported[0],conflict:false};
}
function nameFrom(group,anchor){
  const reference=anchor??group.p;
  const labels=group.boxes.filter(b=>!isMetadata(b.text)&&!size(b.text)&&!unitRate(b.text)&&currency(b.text)===null&&
    /\p{L}{2}/u.test(b.text)&&b.h<group.p.h*.68&&Math.abs(b.x0-reference.x0)<.065&&b.y<=reference.y+.006&&reference.y-b.y<.13);
  const sorted=labels.sort((a,b)=>b.y-a.y);
  if(!sorted.length)return '';
  const selected=[sorted[0]];
  for(const label of sorted.slice(1)){
    const prev=selected.at(-1);
    if(selected.length===4||prev.y-label.y-((prev.h+label.h)/2)>.012||Math.abs(prev.x0-label.x0)>.04)break;
    selected.push(label);
  }
  return selected.reverse().map(b=>b.text).join(' ').slice(0,240);
}
function localStart(text,metadata){
  const keys=[...new Set(text.map(t=>t.match(startPattern)).filter(Boolean).map(m=>Number(m[1])+'-'+Number(m[2])))];
  if(!keys.length)return null;
  if(keys.length!==1)return 'ambiguous';
  const [day,month]=keys[0].split('-').map(Number);
  for(const year of new Set([metadata.validFrom?.slice(0,4),metadata.validUntil?.slice(0,4)])){
    const iso=year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
    const time=Date.parse(iso+'T00:00:00Z');
    if(iso>=metadata.validFrom&&iso<=metadata.validUntil&&Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===iso)return iso;
  }
  return 'ambiguous';
}
const overlap=(a,b)=>Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0)>Math.min(a.x1-a.x0,b.x1-b.x0)*.35&&Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0)>Math.min(a.h,b.h)*.35;
// Native PDF text must corroborate visible boxes; never trust hidden price anchors.
export function extractFlyerPage({items,nativeItems=[],width,height,page,metadata}={}){
  if(!Array.isArray(items)||items.length>4000||!Array.isArray(nativeItems)||nativeItems.length>12000||!Number.isFinite(width)||width<=0||!Number.isFinite(height)||height<=0||!Number.isInteger(page)||page<1||!metadata)return [];
  const boxes=items.map((item,i)=>geometry(item,width,height,i)).filter(Boolean);
  const typical=median(boxes.filter(b=>currency(b.text)===null&&b.y>.08&&b.y<.96).map(b=>b.h));
  const prices=boxes.filter(b=>b.score>=.74&&currency(b.text)>0&&b.h>=Math.max(typical*1.65,.017)&&b.y<.96);
  if(prices.length>150)return [];
  const ordinaryPage=boxes.some(b=>b.y<.14&&/dauerhaft\s+im\s+sortiment/iu.test(b.text));
  const native=nativeItems.map((item,i)=>geometry(item,width,height,i+items.length)).filter(Boolean)
    .filter(b=>currency(b.text)===null&&(size(b.text)||unitRate(b.text)||conditionPattern.test(b.text)||hasPackageRange(b.text))&&boxes.some(v=>currency(v.text)===null&&overlap(b,v)));
  return nearestBoxGroups([...boxes,...native],prices).map(({p,boxes,ambiguous})=>{
    const {measure,box,conflict}=canonicalMeasure(boxes),rates=boxes.map(b=>unitRate(b.text)).filter(Boolean);
    for(const b of boxes.filter(b=>/1\s*(kg|l)\s*=\s*$/iu.test(b.text))){
      const next=boxes.find(c=>c.y>b.y&&c.y-b.y<.025&&Math.abs(c.x0-b.x0)<.045&&/^\d+[.,]\d{2}\b/u.test(c.text));
      const rate=next&&unitRate(b.text+' '+next.text);if(rate)rates.push(rate);
    }
    const hint=box??boxes.find(b=>/^je(?:\s|\d)/iu.test(b.text));
    const origin=boxes.find(b=>/^ursprung\b/iu.test(b.text)&&(!hint||Math.abs(b.x0-hint.x0)<.065));
    const name=nameFrom({p,boxes},origin??hint),priceCents=currency(p.text);
    const conditions=[...new Set(boxes.filter(b=>conditionPattern.test(b.text)).map(b=>b.text))];
    const discounts=boxes.flatMap(b=>{const m=b.text.match(discountPattern);return m?[Number(m[1])]:[];});
    const start=localStart(boxes.map(b=>b.text),metadata),base=measure?toBase(measure):null;
    const printedRateMatches=base&&rates.length?rates.every(r=>base.unit===r.unit&&Math.abs(priceCents/base.quantity-r.cents)<=1):null;
    const reasons=['review-required'];
    if(!name)reasons.push('unknown-product');
    if(!measure)reasons.push(conflict?'conflicting-package':'unknown-quantity');
    if(ambiguous)reasons.push('nearby-ambiguous-evidence');
    if(printedRateMatches===false)reasons.push('unit-price-mismatch');
    if(start==='ambiguous')reasons.push('ambiguous-start');
    if(boxes.some(b=>/^ab$/iu.test(b.text)&&distance(b,p)<.13))reasons.push('starting-price-only');
    if(ordinaryPage)reasons.push('ordinary-price');
    return {...metadata,page,name,priceCents,quantity:measure?.quantity??null,unit:measure?.unit??null,printedRateMatches,
      type:ordinaryPage?'ordinary':discounts.length?'promotion':'unknown',validFrom:start&&start!=='ambiguous'?start:metadata.validFrom,
      condition:conditions.length?'conditional':'unknown',conditionText:conditions.join('; ').slice(0,300),
      priceBox:{x:p.x0,y:p.y0,width:p.x1-p.x0,height:p.y1-p.y0},evidence:boxes.sort((a,b)=>a.y-b.y).map(b=>b.text),reasons};
  });
}
export function confirmFlyerPromotion(candidate,correction,decision){
  if(!candidate||decision!=='confirmed-promotion'||candidate.type==='ordinary'||candidate.reasons?.includes('starting-price-only')||
    !correction||!['conditional','unconditional'].includes(correction.condition)||(candidate.condition==='conditional'&&correction.condition==='unconditional'))return null;
  return normalizeManualFlyerOffer({...candidate,...correction,retailer:candidate.retailer,region:candidate.region,channel:candidate.channel,sourceUrl:candidate.sourceUrl});
}
