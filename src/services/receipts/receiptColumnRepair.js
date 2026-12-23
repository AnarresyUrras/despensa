import { parseReceipt } from '../../domain/receipts/receiptParser.js';

// The receipt's printed line amounts remain untouched. Re-read only the left
// text column when a NORMA receipt has a clear monetary column, a known total,
// and unresolved merchandise. Any ambiguous alignment or arithmetic fails closed.
const money = /^\d+[,.]\d{2}(?:€|EUR)?$/i;
const amountTail = /^\d+[,.]\d{2}\s*(?:€|EUR)?\s*(?:[AB])?$/i;
const qty = /^\d+\s*[x×*]\s*\d+[,.]\d{2}\s*(?:€|EUR)?$/i;
const centerY = box => (box.y0 + box.y1) / 2;
const height = box => box.y1 - box.y0;
const median = values => [...values].sort((a,b) => a-b)[Math.floor(values.length/2)];
const validBox = b => b && [b.x0,b.y0,b.x1,b.y1].every(Number.isFinite) && b.x1 > b.x0 && b.y1 > b.y0;

function readLines(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks.flatMap(b => (b.paragraphs ?? []).flatMap(p => p.lines ?? []))
    .filter(l => typeof l.text === 'string' && validBox(l.bbox) && Array.isArray(l.words))
    .map(l => ({ ...l, text: l.text.trim() })).filter(l => l.text);
}

export function planReceiptColumnRepair(data, receipt, size) {
  const { width, height: imageHeight } = size ?? {};
  if (receipt?.retailer !== 'NORMA' || receipt.reconciled || receipt.totalCents == null ||
      !Number.isSafeInteger(width) || !Number.isSafeInteger(imageHeight)) return null;
  const lines = readLines(data.blocks);
  const original = data.text.trim().split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if (lines.length !== original.length || lines.some((l,i)=>l.text!==original[i])) return null;
  const end = lines.findIndex(l=>/^EINKAUFSWERT\b/i.test(l.text));
  if (end < 4) return null;
  const rows = [];
  for (let i=0;i<end;i++) {
    const words = lines[i].words;
    const at = words.findIndex(w => validBox(w.bbox) && w.bbox.x0 > width*.5 && money.test(w.text));
    if (at < 0) continue;
    const tail = words.slice(at).map(w=>w.text).join(' ');
    if (!amountTail.test(tail)) continue;
    rows.push({ i, bbox:words[at].bbox, tail });
  }
  if (rows.length<3 || rows.length>100) return null;
  const h=median(rows.map(r=>height(r.bbox)));
  const x=median(rows.map(r=>r.bbox.x0));
  if (h<8 || rows.some(r=>Math.abs(r.bbox.x0-x)>h*1.2)) return null;
  const first=rows[0].i;
  // Include a preceding unpriced item description, never an address header.
  const start=first>0 && /^[\p{L}]/u.test(lines[first-1].text) &&
    !/[€%]|\d[,.]\d|^UST\b|^WWW\b/i.test(lines[first-1].text) &&
    centerY(rows[0].bbox)-centerY(lines[first-1].bbox)<h*3 ? first-1 : first;
  const left=Math.max(0,Math.floor(Math.min(...lines.slice(start,end).map(l=>l.bbox.x0))-h));
  const right=Math.floor(Math.min(...rows.map(r=>r.bbox.x0))-h*1.3);
  const top=Math.max(0, Math.floor(lines[start].bbox.y0-h*.6), start>0?Math.ceil(lines[start-1].bbox.y1):0);
  const bottom=Math.min(imageHeight, Math.floor((lines[end-1].bbox.y1+lines[end].bbox.y0)/2));
  if (right-left<width*.3 || bottom-top<h*4 || lines.slice(start,end).some(l=>
    l.words.some(w=>validBox(w.bbox)&&w.bbox.x0<right&&w.bbox.x1>right))) return null;
  return { lines, start, end, rows, h, rectangle:{left,top,width:right-left,height:bottom-top} };
}

export function repairReceiptColumn(data, receipt, plan, reread) {
  const left = readLines(reread.blocks);
  if (!left.length) return null;
  // Tesseract rectangle output uses original-image bounding boxes.
  const { rectangle }=plan;
  if (left.some(l=>l.bbox.x0<rectangle.left || l.bbox.x1>rectangle.left+rectangle.width ||
    l.bbox.y0<rectangle.top || l.bbox.y1>rectangle.top+rectangle.height)) return null;
  const originals = new Set(receipt.items.flatMap(item=>item.rawLine.split(/\r?\n/)));
  const replacements = new Map();
  for (const row of plan.rows) {
    const old = plan.lines[row.i].text;
    if (originals.has(old)) continue;
    const nearest = left.map((l,i)=>({l,i,d:Math.abs(centerY(l.bbox)-centerY(row.bbox))}))
      .filter(x=>x.d<=plan.h*.8).sort((a,b)=>a.d-b.d);
    if (!nearest.length || (nearest.length>1&&nearest[1].d-nearest[0].d<plan.h*.35)) continue;
    const {l,i}=nearest[0];
    if (!qty.test(l.text) || i===0 || row.i<=plan.start) continue;
    const desc=left[i-1];
    const oldDesc=plan.lines[row.i-1];
    if (!/^[\p{L}]/u.test(desc.text) || /[€%]|\d[,.]\d/.test(desc.text) ||
        originals.has(oldDesc.text) || Math.abs(centerY(desc.bbox)-centerY(oldDesc.bbox))>plan.h ||
        (replacements.has(row.i-1)||replacements.has(row.i))) continue;
    // The independently re-read quantity must agree with the original amount.
    const normalizedTail=row.tail.replace(/(\d)\.(\d{2})(?=\s|€|$)/,'$1,$2');
    const proposed=parseReceipt('NORMA\n'+desc.text+'\n'+l.text+' '+normalizedTail);
    if(proposed.items.length!==1||proposed.items[0].quantityConflict||
      !Number.isFinite(proposed.items[0].unitPriceCents)) continue;
    replacements.set(row.i-1,desc.text);
    replacements.set(row.i,l.text+' '+row.tail);
  }
  if (!replacements.size) return null;
  const text=plan.lines.map((l,i)=>replacements.get(i)??l.text).join('\n');
  const parsed=parseReceipt(text);
  // Only a fully reconciled draft may replace the baseline. Retain every good
  // original line and every recognized price; never synthesize missing prices.
  if (!parsed.reconciled||parsed.totalCents!==receipt.totalCents||parsed.retailer!==receipt.retailer||
      parsed.date!==receipt.date||parsed.items.length<=receipt.items.length ||
      receipt.items.some(item=>!parsed.items.some(other=>other.rawLine===item.rawLine))) return null;
  return {text,confidence:Math.min(data.confidence,reread.confidence)};
}
