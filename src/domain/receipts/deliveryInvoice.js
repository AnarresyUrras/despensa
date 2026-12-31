import { canonicalPackageMeasure } from '../packageMeasure.js';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const clean = value => String(value ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
const money = value => {
  const match = /^(-?)(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})\s*€\s*\*?$/u.exec(clean(value));
  if (!match) return null;
  const amount = Number(match[2].replace(/\./gu, '')) * 100 + Number(match[3]);
  return Number.isSafeInteger(amount) && amount <= 1e9 ? (match[1] ? -amount : amount) : null;
};
const quantity = value => {
  const match = /^(-?\d+(?:,\d{1,3})?)\s*(kg|g|ml|l)?$/iu.exec(clean(value));
  if (!match) return null;
  const count = Number(match[1].replace(',', '.'));
  return Number.isFinite(count) && count !== 0 && Math.abs(count) <= 1e6 ? { count, unit:match[2]?.toLowerCase() ?? null } : null;
};
const isoDate = value => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/u.exec(clean(value));
  if (!m) return null;
  const date = `${m[3]}-${m[2]}-${m[1]}`;
  const n = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === date ? date : null;
};

// PDF text spans are grouped by their coordinates, not arbitrary stream order.
// This keeps the price columns aligned without ever rendering PDF HTML or OCR.
export function invoicePageRows(items) {
  const spans = items.filter(item => typeof item.str === 'string' && item.str.trim() &&
    Number.isFinite(item.transform?.[4]) && Number.isFinite(item.transform?.[5]))
    .map(item => ({ text:clean(item.str), x:item.transform[4], y:item.transform[5] }))
    .sort((a,b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const span of spans) {
    const prior = rows.at(-1);
    if (prior && Math.abs(prior.y - span.y) <= 2) prior.spans.push(span);
    else rows.push({ y:span.y, spans:[span] });
  }
  return rows.map(row => ({ ...row, spans:row.spans.sort((a,b) => a.x - b.x) }));
}
const rowText = row => clean(row.spans.map(span => span.text).join(' '));
function columnStarts(row) {
  const labels = ['Bezeichnung','Menge','MwSt.','Einzelpreis','Summe Pos.'];
  const found = labels.map(label => row.spans.find(span => span.text === label)?.x);
  if (found.some(x => !Number.isFinite(x)) || found.some((x,i) => i>0 && x<=found[i-1])) return null;
  return found;
}
function cells(row, starts) {
  const columns = Array.from({length:5},()=>[]);
  for (const span of row.spans) {
    let index = 0;
    for (let i=1;i<starts.length;i++) if (span.x >= starts[i]-8) index = i;
    columns[index].push(span.text);
  }
  return columns.map(col => clean(col.join(' ')));
}
function printedPack(name) {
  if (/\b(?:ca\.|circa|etwa)\s*\d/iu.test(name)) return null;
  const matches = [...name.matchAll(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|Stück|Stk\.?)\b/giu)];
  if (matches.length !== 1) return null;
  const match = matches[0];
  if (/\d\s*[x×]\s*$/u.test(name.slice(0, match.index).trim())) return null;
  return canonicalPackageMeasure(match[1], /^st/iu.test(match[2]) ? 'pieces' : match[2].toLowerCase());
}
function parseLine(fields) {
  const [name, qty, tax, rate, total] = fields;
  const q = quantity(qty);
  const rateMatch = /^(.+?€)(?:\s*\/\s*(kg|g|l|ml))?$/iu.exec(rate);
  const unitRate = rateMatch ? money(rateMatch[1]) : null;
  const amountCents = money(total);
  if (!name || name.length>300 || !q || !/^(?:A|B|A\/B)$/u.test(tax) || unitRate === null || unitRate < 0 || amountCents === null) fail('INVOICE_ROW');
  const rateUnit = rateMatch[2]?.toLowerCase() ?? null;
  let pack;
  let packageCount;
  if (q.unit) {
    const measure = canonicalPackageMeasure(Math.abs(q.count),q.unit);
    const rateMeasure = rateUnit && canonicalPackageMeasure(1,rateUnit);
    if (!measure || !rateMeasure || measure.unit !== rateMeasure.unit || q.count < 0 || Math.round(measure.size / rateMeasure.size * unitRate) !== amountCents) fail('INVOICE_ROW');
    pack = measure; packageCount=1;
  } else {
    if (rateUnit || !Number.isSafeInteger(q.count) || q.count*unitRate !== amountCents) fail('INVOICE_ROW');
    packageCount = q.count;
    pack = printedPack(name);
  }
  const deposit = /(?:\bpfand\w*\b|\br[uü]ckgabe\b|\brueckgabe\b|\bflasche\s+leer\b|\bleergut\b)/iu.test(name);
  const shipping = /^(?:liefergebühr|lieferkosten|servicegebühr)$/iu.test(name);
  const globalDiscount = /^(?:gutschein|warenkorbrabatt|gesamtgutschein)$/iu.test(name);
  const itemDiscount = /^(?:rabatt|nachlass|aktionsrabatt)\s*[:–-]\s*\S/iu.test(name);
  const discount = globalDiscount || itemDiscount;
  if ((amountCents<0 || q.count<0) && !deposit && !discount) fail('INVOICE_ADJUSTMENT');
  if (shipping && amountCents<0 || discount && amountCents>=0) fail('INVOICE_ADJUSTMENT');
  const adjustment = deposit ? (q.count<0 ? 'deposit-return' : 'deposit-charge') : shipping ? 'delivery-fee' : null;
  return { description:name, amountCents, unitPriceCents:unitRate, packageCount:adjustment || discount ? null : packageCount,
    packSize:adjustment || discount ? null : pack?.size ?? null, packUnit:adjustment || discount ? null : pack?.unit ?? null,
    kind:adjustment ? 'adjustment' : discount ? 'discount' : 'product', ...(adjustment ? { invoiceAdjustment:adjustment } : {}), ...(itemDiscount ? { allocatedDiscount:true } : {}) };
}
function moneyRow(row, label) {
  const text = rowText(row);
  if (!text.startsWith(label)) return null;
  return money(text.slice(label.length));
}

// Strict first adapter. Only table cells, approved monetary labels and the
// delivery date leave this parser; raw identity/footer data never do.
export function parseDeliveryInvoice(pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length>50) fail('INVOICE_FORMAT');
  const first = pages[0];
  if (!first.some(row => /\bREWE Markt GmbH\b/u.test(rowText(row)))) fail('INVOICE_FORMAT');
  const identifiers = first.flatMap(row => row.spans.map(span => /^Rechnung\s+([A-Z0-9-]{6,80})$/iu.exec(span.text)?.[1]).filter(Boolean));
  if (identifiers.length !== 1) fail('INVOICE_FORMAT');
  const deliveryDates = first.flatMap(row=>{
    const index=row.spans.findIndex(span=>span.text==='Lieferdatum:');
    return index<0 ? [] : [isoDate(row.spans[index+1]?.text)];
  });
  if (deliveryDates.length!==1 || !deliveryDates[0]) fail('INVOICE_FORMAT');
  const items=[]; let subtotal=null, total=null, card=null, bonus=null;
  for (const page of pages) {
    let starts=null, wrap='', ended=false, previousLine=null;
    const flush=()=>{if(previousLine){items.push(parseLine(previousLine.fields));previousLine=null;}};
    for (const row of page) {
      const text=rowText(row);
      if (!starts && !ended) { const header=columnStarts(row); if(header){ starts=header; continue; } }
      if (starts) {
        if (/^Summe\s/u.test(text)) {
          if (wrap || subtotal!==null) fail('INVOICE_ROW');
          flush();subtotal=moneyRow(row,'Summe'); if(subtotal===null)fail('INVOICE_TOTAL'); starts=null;ended=true;continue;
        }
        if (/^\d+\s+von\s+\d+$/u.test(text) || /^REWE Markt GmbH\s+Registergericht/u.test(text)) {
          if(wrap)fail('INVOICE_ROW');flush();starts=null;ended=true;continue;
        }
        const field=cells(row,starts);
        if (field[0] && field.slice(1).every(x=>!x)) {
          // Left-only continuation within a table row (closer than regular
          // row spacing), or a leading wrapped description for the next row.
          if(previousLine && previousLine.y-row.y<=10 && !wrap) {
            previousLine.fields[0]=clean(`${previousLine.fields[0]} ${field[0]}`);
            previousLine.y=row.y;
          } else wrap=clean(`${wrap} ${field[0]}`);
          continue;
        }
        if(wrap){field[0]=clean(`${wrap} ${field[0]}`);wrap='';}
        flush();previousLine={y:row.y,fields:field};continue;
      }
      if (subtotal!==null) {
        for (const [label,kind] of [['Gesamtbetrag','total'],['Eingelöstes Bonus-Guthaben','bonus'],['Kreditkarte','card']]) {
          const amount=moneyRow(row,label);
          if(amount===null)continue;
          if(amount<0)fail('INVOICE_PAYMENT');
          if(kind==='total'){if(total!==null)fail('INVOICE_TOTAL');total=amount;}
          if(kind==='bonus'){if(bonus!==null)fail('INVOICE_PAYMENT');bonus=amount;}
          if(kind==='card'){if(card!==null)fail('INVOICE_PAYMENT');card=amount;}
        }
      }
    }
    if(wrap)fail('INVOICE_ROW');flush();
  }
  if (!items.some(item=>item.kind==='product') || items.length>500 || subtotal===null || total===null || subtotal!==total || items.reduce((sum,item)=>sum+item.amountCents,0)!==total) fail('INVOICE_TOTAL');
  if(card===null || (bonus??0)+card!==total)fail('INVOICE_PAYMENT');
  return { source:'rewe-delivery', invoiceIdentity:identifiers[0], date:deliveryDates[0], totalCents:total, payment:{bonusCents:bonus??0,cardCents:card}, items };
}

export async function invoiceDraftId(householdId, invoiceIdentity) {
  if(typeof householdId!=='string'||!householdId||typeof invoiceIdentity!=='string'||!invoiceIdentity)fail('INVOICE_SCOPE');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['squiroo-rewe-delivery-v1',householdId,invoiceIdentity]))));
  digest[6]=(digest[6]&15)|80;digest[8]=(digest[8]&63)|128;
  const hex=[...digest.slice(0,16)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20,32)}`;
}

export async function createDeliveryInvoiceDraft(invoice, householdId, createId=()=>crypto.randomUUID()) {
  const id=await invoiceDraftId(householdId,invoice.invoiceIdentity);
  let couponCents=0;const discounts=[];
  const lines=invoice.items.flatMap(item=>{
    if(item.kind==='discount'){
      if(item.allocatedDiscount) discounts.push({id:createId(),description:item.description,amount:(-item.amountCents/100).toFixed(2)});
      else couponCents-=item.amountCents;return [];
    }
    const product=item.kind==='product';
    const packageCount=product&&item.packageCount?String(item.packageCount):'';
    return [{id:createId(),description:item.description,amount:(item.amountCents/100).toFixed(2),destination:product?'':'expense',
      productId:'',locationId:'',packageCount, ...(packageCount?{receiptQuantity:packageCount}:{}),
      packSize:item.packSize?String(item.packSize):'',packUnit:item.packUnit??'',...(item.packSize?{packMetadataSource:'receipt'}:{}),
      stockUnit:'packages',ean:'',onOffer:'',...(item.invoiceAdjustment?{invoiceAdjustment:item.invoiceAdjustment}:{} )}];
  });
  return {id,date:invoice.date,store:'REWE Lieferservice',expectedTotal:(invoice.totalCents/100).toFixed(2),coupon:(couponCents/100).toFixed(2),
    invoice:{source:invoice.source,bonusCents:invoice.payment.bonusCents,cardCents:invoice.payment.cardCents},lines,discounts};
}
