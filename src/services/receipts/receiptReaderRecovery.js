import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';

const known = value => value !== null && value !== undefined;
const coverage = receipt => Number.isSafeInteger(receipt.totalCents)&&receipt.totalCents>0&&Number.isSafeInteger(receipt.subtotalCents)
  ? Math.max(0,receipt.subtotalCents)/receipt.totalCents : null;

// Do not make a normal, short or reconciled Paddle scan run two engines.
// A long reading with few parseable merchandise lines or a very large
// difference is evidence of a layout failure rather than a confident result.
export function needsAlternateReceiptReader(result) {
  const receipt=parseReceiptOcr(result);
  if(receipt.reconciled||result.text.split(/\r?\n/).filter(Boolean).length<20)return false;
  const ratio=coverage(receipt);
  return (ratio!==null&&ratio<.45)||receipt.items.length<result.text.split(/\r?\n/).filter(Boolean).length*.3;
}

export function preferAlternateReceiptReader(primary,alternate) {
  const before=parseReceiptOcr(primary),after=parseReceiptOcr(alternate);
  if(!needsAlternateReceiptReader(primary)||!after.items.length||!Number.isSafeInteger(after.totalCents)||
     after.totalCents<=0||after.totalEvidenceConflict||
     ['retailer','date','totalCents'].some(k=>known(before[k])&&known(after[k])&&before[k]!==after[k]))return false;
  if(after.reconciled&&after.items.length>=before.items.length)return true;
  const old=coverage(before)??0, next=coverage(after);
  // A partial reading is still editable and explicitly unreconciled. Prefer
  // one whole independent candidate only if its observed total and much fuller
  // price coverage agree, not simply because it has more OCR lines.
  return next!==null&&next<=1&&next>=.55&&next-old>=.3&&after.items.length>=Math.max(before.items.length*2,before.items.length+5);
}
