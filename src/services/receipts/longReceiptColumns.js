import { parseReceipt } from '../../domain/receipts/receiptParser.js';

const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const box = value => value && [value.x0,value.y0,value.x1,value.y1].every(Number.isFinite) && value.x1>value.x0 && value.y1>value.y0;
const center = b => (b.y0+b.y1)/2;
const height = b => b.y1-b.y0;
const money = /^\d{1,4}[,.]\s*\d{2}$/u;
// VAT marks are not purchase data. OCR can mistake a printed tax letter for
// punctuation; retain the independently read digits without inventing a tax code.
const priceOnly = /^(\d{1,4})[,.]\s*(\d{2})(?:\s*[A-Z#.,/'"„”|()\s]+|\s+[0-9])?$/iu;
const totalLabel = /^(?:SUMME|GESAMTSUMME|TOTAL|GESAMTBETRAG|ZU ZAHLEN)\b/i;
const description = s => /^[\p{L}]/u.test(s) && /\p{L}{3}/u.test(s) && !/\bEUR\s*\/\s*(?:kg|g|l|ml)\b/i.test(s) &&
  !/^(?:SUMME|GESAMTSUMME|TOTAL|GEG\.|KUNDENBELEG|EUR\b|UST\b|DATUM\b|TELEFON\b|ARTIKEL\b|KASSE\b)/i.test(s);
const detail = /^\d+(?:[,.]\d{1,3})?\s*(?:kg|g|l|ml|stk\.?)?\s*[x×*]\s*\d+[,.]\s*\d{2}(?:\s*(?:EUR|€))?(?:\s*\/\s*(?:kg|g|l|ml|stk\.?))?$/i;

function lines(blocks) {
  return (Array.isArray(blocks)?blocks:[]).flatMap(b=>(b.paragraphs??[]).flatMap(p=>p.lines??[]))
    .filter(l=>box(l.bbox)&&typeof l.text==='string'&&l.text.trim())
    .map(l=>({...l,text:l.text.trim()})).sort((a,b)=>center(a.bbox)-center(b.bbox));
}

// Scope this expensive second reading to a long, clearly separated amount
// column with an explicitly printed total and a visibly incomplete first pass.
export function planLongReceiptColumns(data, receipt, size) {
  if (!receipt || receipt.reconciled || !Number.isSafeInteger(receipt.totalCents) || receipt.totalCents<=0 ||
      !Number.isSafeInteger(size?.width)||!Number.isSafeInteger(size?.height) ||
      size.height<size.width*1.1) return null;
  const rows=lines(data?.blocks);
  if(rows.length<24||rows.length>180) return null;
  const footer=rows.find(l=>totalLabel.test(l.text));
  if(!footer)return null;
  const merchandise=rows.filter(l=>l.bbox.y1<footer.bbox.y0);
  const prices=merchandise.flatMap(l=>(l.words??[]).filter(w=>box(w.bbox)&&w.bbox.x0>size.width*.48&&money.test(w.text?.trim()??'')));
  if(prices.length<12)return null;
  const h=median(prices.map(w=>height(w.bbox))), x=median(prices.map(w=>w.bbox.x0));
  const clustered=prices.filter(w=>Math.abs(w.bbox.x0-x)<=h*2);
  if(h<6||clustered.length<prices.length*.8)return null;
  const first= Math.min(...clustered.map(w=>w.bbox.y0));
  const body=merchandise.filter(l=>l.bbox.y0>=first-h*8&&l.bbox.x0<x-h*3);
  const lefts=body.map(l=>l.bbox.x0).sort((a,b)=>a-b);
  if(lefts.length<12)return null;
  const left=Math.max(0,Math.floor(lefts[Math.floor(lefts.length*.1)]-h));
  const split=Math.floor(Math.min(...clustered.map(w=>w.bbox.x0))-h*1.5);
  const right=Math.min(size.width,Math.ceil(Math.max(...clustered.map(w=>w.bbox.x1))+h*3));
  const top=Math.max(0,Math.floor(first-h*13));
  const merchandiseBottom=Math.floor(footer.bbox.y0-h*.35);
  const bottom=Math.min(size.height,Math.floor(footer.bbox.y1+h*9));
  if(split-left<h*8||right-split<h*4||bottom-top<h*25||right-left>size.width*.95)return null;
  return {left,split,right,top,bottom,merchandiseBottom,h};
}

function encoded(canvas) {
  return new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
}

// Remove slowly varying illumination (folds/shadows) before scaling. Use a
// bounded crop; no persistent derivatives of the original photo.
export async function makeLongReceiptColumns(photo, plan, signal, api=globalThis) {
  if(typeof api.createImageBitmap!=='function'||!api.document)return null;
  signal?.throwIfAborted();
  const bitmap=await api.createImageBitmap(photo);
  const canvas=api.document.createElement('canvas'),blurred=api.document.createElement('canvas');
  try{
    const w=plan.right-plan.left,h=plan.bottom-plan.top;
    if(plan.right>bitmap.width||plan.bottom>bitmap.height||w*h>4_000_000)return null;
    canvas.width=blurred.width=w;canvas.height=blurred.height=h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true}),bctx=blurred.getContext('2d',{willReadFrequently:true});
    if(!ctx||!bctx)return null;
    ctx.filter='grayscale(1)';
    ctx.drawImage(bitmap,plan.left,plan.top,w,h,0,0,w,h);
    ctx.filter='none';
    bctx.fillStyle='#fff';bctx.fillRect(0,0,w,h);
    bctx.filter=`blur(${Math.max(4,Math.min(16,plan.h*.4))}px)`;
    bctx.drawImage(canvas,0,0);
    const image=ctx.getImageData(0,0,w,h),background=bctx.getImageData(0,0,w,h);
    for(let i=0;i<image.data.length;i+=4){
      const value=Math.max(0,Math.min(255,225+(image.data[i]-background.data[i])*3.2));
      image.data[i]=image.data[i+1]=image.data[i+2]=value;image.data[i+3]=255;
    }
    ctx.putImageData(image,0,0);
    signal?.throwIfAborted();
    const scale=Math.min(2,Math.sqrt(4_000_000/(w*h)),4096/h);
    const make=async(x,width)=>{
      const output=api.document.createElement('canvas');
      output.width=Math.max(1,Math.round(width*scale));output.height=Math.max(1,Math.round(h*scale));
      try{output.getContext('2d').drawImage(canvas,x,0,width,h,0,0,output.width,output.height);return await encoded(output);}
      finally{output.width=output.height=0;}
    };
    const [left,right]=await Promise.all([make(0,plan.split-plan.left),make(plan.split-plan.left,plan.right-plan.split)]);
    signal?.throwIfAborted();
    return left?.size&&right?.size?{left,right,height:Math.round(h*scale),h:plan.h*scale,merchandiseBottom:(plan.merchandiseBottom-plan.top)*scale,width:Math.round((plan.split-plan.left)*scale)}:null;
  }finally{bitmap.close();canvas.width=canvas.height=blurred.width=blurred.height=0;}
}

// A tightly aligned adjacent tax letter may merge into the amount. Reread
// only its observed numeric cell, with neighbours supplying geometry (never
// the numeric content). The independent crop must itself recognize an amount.
export function planLongReceiptPriceRepairs(rightData,columns) {
  const all=lines(rightData?.blocks).filter(l=>center(l.bbox)<columns.merchandiseBottom);
  const known=all.filter(l=>priceOnly.test(l.text));
  if(known.length<12)return [];
  const first=center(known[0].bbox),last=center(known.at(-1).bbox);
  const candidates=all.filter(l=>!priceOnly.test(l.text)&&center(l.bbox)>=first&&center(l.bbox)<=last&&/^\d+[,.]\s*\d{3}/u.test(l.text));
  if(candidates.length>3)return [];
  return candidates.flatMap(l=>{
    const token=(l.words??[]).find(w=>box(w.bbox)&&/^\d+[,.]\s*\d{3}/u.test(w.text));
    if(!token)return [];
    const digits=token.text.split(/[,.]/u)[0].length;
    const anchors=known.flatMap(k=>(k.words??[]).filter(w=>box(w.bbox)&&money.test(w.text)&&w.text.split(/[,.]/u)[0].length===digits))
      .sort((a,b)=>Math.abs(center(a.bbox)-center(token.bbox))-Math.abs(center(b.bbox)-center(token.bbox))).slice(0,4);
    if(anchors.length<2)return [];
    const h=height(token.bbox),x=Math.floor(Math.min(token.bbox.x0,median(anchors.map(w=>w.bbox.x0)))-h*.12);
    const end=Math.ceil(median(anchors.map(w=>w.bbox.x1))+h*.16);
    const top=Math.max(0,Math.floor(token.bbox.y0)),bottom=Math.min(columns.height,Math.ceil(token.bbox.y1));
    if(end-x<h||end-x>h*5||bottom<=top||end>=token.bbox.x1)return [];
    const left=Math.max(0,x);
    return [{y:center(l.bbox),rectangle:{left,top,width:end-left,height:bottom-top}}];
  });
}

// For a missing description only, use a small freshly normalized cell from
// the original image instead of the full-column crop. Bound the vertical
// window to one printed row and keep it separate from amount recognition.
export async function makeLongReceiptNameCell(photo,plan,columns,row,shift,signal,api=globalThis) {
  if(typeof api.createImageBitmap!=='function'||!api.document)return null;
  signal?.throwIfAborted();
  const bitmap=await api.createImageBitmap(photo);
  const c=api.document.createElement('canvas'),b=api.document.createElement('canvas'),out=api.document.createElement('canvas');
  try{
    const scale=columns.height/(plan.bottom-plan.top),h=row.h/scale,cy=plan.top+(row.expected+shift*row.h)/scale;
    const top=Math.max(0,Math.round(cy-h*.52)),bottom=Math.min(bitmap.height,Math.round(cy+h*.52));
    const width=plan.split-plan.left,height=bottom-top;
    if(height<6||width<50||width*height>100_000||plan.split>bitmap.width)return null;
    c.width=b.width=width;c.height=b.height=height;
    const ctx=c.getContext('2d',{willReadFrequently:true}),bg=b.getContext('2d',{willReadFrequently:true});
    ctx.filter='grayscale(1)';ctx.drawImage(bitmap,plan.left,top,width,height,0,0,width,height);ctx.filter='none';
    bg.fillStyle='#fff';bg.fillRect(0,0,width,height);bg.filter=`blur(${Math.max(4,Math.min(10,h*.32))}px)`;bg.drawImage(c,0,0);
    const image=ctx.getImageData(0,0,width,height),background=bg.getImageData(0,0,width,height);
    for(let i=0;i<image.data.length;i+=4){
      const value=Math.max(0,Math.min(255,225+(image.data[i]-background.data[i])*3.2));
      image.data[i]=image.data[i+1]=image.data[i+2]=value;image.data[i+3]=255;
    }
    ctx.putImageData(image,0,0);
    out.width=width*3;out.height=height*3;
    out.getContext('2d').drawImage(c,0,0,out.width,out.height);
    signal?.throwIfAborted();
    return await encoded(out);
  }finally{bitmap.close();c.width=c.height=b.width=b.height=out.width=out.height=0;}
}

// Every printed amount must be independently present and sum to the original
// total. Never allocate a remaining difference or make up a quantity.
export function planLongReceiptRows(leftData,rightData,receipt,columns={}) {
  const values=lines(rightData?.blocks).filter(l=>center(l.bbox)<(columns.merchandiseBottom??Infinity)).flatMap(l=>{
    const repaired=columns.priceRepairs?.find(p=>p.y===center(l.bbox));
    const m=priceOnly.exec(repaired?.text??l.text);
    return m?[{...l,amount:Number(m[1])*100+Number(m[2]),money:`${m[1]},${m[2]}`}]:[];
  });
  if(values.length<12||values.length>100||values.some(v=>!Number.isSafeInteger(v.amount)||v.amount<=0)||
      values.reduce((sum,v)=>sum+v.amount,0)!==receipt.totalCents)return null;
  const left=lines(leftData?.blocks),names=left.filter(l=>description(l.text));
  const h=median(values.map(v=>height(v.bbox)));
  const anchors=values.flatMap(v=>{
    const nearest=names.map(l=>({l,d:center(l.bbox)-center(v.bbox)})).sort((a,b)=>Math.abs(a.d)-Math.abs(b.d));
    return nearest[0]&&Math.abs(nearest[0].d)<=h*.8&&(!nearest[1]||Math.abs(nearest[1].d)-Math.abs(nearest[0].d)>h*.3)
      ?[{y:center(v.bbox),d:nearest[0].d}]:[];
  });
  if(anchors.length<values.length*.6)return null;
  const used=new Set();
  const rows=values.map(v=>{
    const y=center(v.bbox);
    const offset=median([...anchors].sort((a,b)=>Math.abs(a.y-y)-Math.abs(b.y-y)).slice(0,5).map(a=>a.d));
    const expected=y+offset;
    const near=names.map(l=>({l,d:Math.abs(center(l.bbox)-expected)})).filter(a=>!used.has(a.l)).sort((a,b)=>a.d-b.d);
    const best=near[0];
    const name=best&&best.d<=h*.7&&(!near[1]||near[1].d-best.d>h*.25)&&
      (!Number.isFinite(best.l.confidence)||best.l.confidence>=40)?best.l:null;
    if(name)used.add(name);
    const next=name?left.find(l=>center(l.bbox)>center(name.bbox)&&center(l.bbox)-center(name.bbox)<h*2.5):null;
    const normalizedDetail=next?.text.replace(/([x×*]\s*\d+)[,.]\s*(\d{2})(?=\s|$)/iu,'$1,$2');
    const parsed=next&&detail.test(next.text)?parseReceipt(name.text+' '+v.money+'\n'+normalizedDetail):null;
    return {expected,h,name:name?.text??null,money:v.money,amount:v.amount,
      detail:parsed?.items.length===1&&parsed.items[0].quantity!==null&&parsed.items[0].unitPriceCents!==null?normalizedDetail:null};
  });
  return rows;
}

// Only reuse a missing measured detail when the original full-frame OCR
// independently recognized the same name AND price on the same spatial row,
// followed immediately by a compatible, cent-checked rate. Never infer a
// weight from a price or borrow metadata across rows.
export function recoverLongReceiptMeasuresFromBaseline(rows, data, plan, columns) {
  const scale = columns.height / (plan.bottom - plan.top);
  const baseline = lines(data?.blocks);
  const normalized = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');
  for (const row of rows.filter(row => row.name && !row.detail)) {
    const matches = [];
    for (let i = 0; i < baseline.length - 1; i++) {
      const current = baseline[i], next = baseline[i + 1];
      const y = (center(current.bbox) - plan.top) * scale;
      const gap = (center(next.bbox) - center(current.bbox)) * scale;
      if (Math.abs(y - row.expected) > row.h * .55 || gap <= 0 || gap > row.h * 2.5 ||
          !Number.isFinite(current.confidence) || current.confidence < 50 ||
          !Number.isFinite(next.confidence) || next.confidence < 50 || !detail.test(next.text)) continue;
      const parsed = parseReceipt(current.text + '\n' + next.text);
      const item = parsed.items[0];
      if (parsed.items.length !== 1 || item.kind !== 'product' || normalized(item.description) !== normalized(row.name) ||
          item.amountCents !== row.amount || !['kg', 'g', 'l', 'ml'].includes(item.unit) || item.unitPriceCents === null ||
          !Number.isFinite(item.quantity) || item.quantity <= 0) continue;
      if (rows.some(other => other !== row && Math.abs(y - other.expected) <= Math.abs(y - row.expected))) continue;
      matches.push(next.text);
    }
    if (matches.length === 1) row.detail = matches[0];
  }
}

// A second independent rendition of the same left-column text already
// exists in the full-frame OCR. Reuse an unambiguous spatial name only, not
// its possibly incorrect price; do not invent or infer a missing description.
export function recoverLongReceiptNamesFromBaseline(rows,data,plan,columns) {
  const scale=columns.height/(plan.bottom-plan.top);
  const candidates=lines(data?.blocks).flatMap(l=>{
    const words=(l.words??[]).filter(w=>box(w.bbox)&&w.bbox.x1<=plan.split&&w.bbox.x0>=plan.left&&
      typeof w.text==='string'&&w.text.trim());
    if(!words.length)return [];
    const text=words.map(w=>w.text.trim()).join(' ');
    const confidences=words.map(w=>w.confidence).filter(Number.isFinite);
    if(!description(text)||!/\p{L}{5}/u.test(text)||(text.match(/\p{L}/gu)?.length??0)<7||!confidences.length||median(confidences)<55)return [];
    const y=median(words.map(w=>center(w.bbox)));
    return [{text,y:(y-plan.top)*scale}];
  });
  const used=new Set();
  for(const row of rows.filter(r=>!r.name)){
    const near=candidates.map(c=>({c,d:Math.abs(c.y-row.expected)})).filter(a=>!used.has(a.c)).sort((a,b)=>a.d-b.d);
    if(near[0]&&near[0].d<=row.h*.55&&(!near[1]||near[1].d-near[0].d>row.h*.3)&&
        !rows.some(other=>other!==row&&Math.abs(near[0].c.y-other.expected)<near[0].d)){
      row.name=near[0].c.text;used.add(near[0].c);
    }
  }
}

export function assembleLongReceipt(rows,receipt) {
  if(!rows||rows.some(row=>!row.name||!description(row.name)))return null;
  const header=[receipt.retailer,receipt.date?.split('-').reverse().join('.')].filter(Boolean);
  const text=[...header,...rows.flatMap(row=>[row.name+' '+row.money,...(row.detail?[row.detail]:[])]),`SUMME ${(receipt.totalCents/100).toFixed(2).replace('.',',')}`].join('\n');
  const parsed=parseReceipt(text);
  if(!parsed.reconciled||parsed.totalCents!==receipt.totalCents||parsed.items.length!==rows.length||
      parsed.items.some((item,index)=>item.amountCents!==rows[index].amount)||parsed.retailer!==receipt.retailer||parsed.date!==receipt.date)return null;
  return text;
}

export function assembleLongReceiptDraft(rows,receipt) {
  if(!rows||rows.length<12||rows.filter(row=>row.name&&description(row.name)).length<rows.length*.7)return null;
  const columnRows=rows.map(row=>({name:row.name&&description(row.name)?row.name:null,money:row.money,
    detail:row.name&&description(row.name)?row.detail:null}));
  const header=[receipt.retailer,receipt.date?.split('-').reverse().join('.')].filter(Boolean);
  const text=[...header,...columnRows.flatMap(row=>[row.name?row.name+' '+row.money:row.money,...(row.detail?[row.detail]:[])]),
    `SUMME ${(receipt.totalCents/100).toFixed(2).replace('.',',')}`].join('\n');
  return {text,columnRows};
}

export function usableLongReceiptDescription(text) {
  const name=typeof text==='string'?text.trim().replace(/\s+/gu,' '):'';
  return description(name)&&!detail.test(name)?name:null;
}
