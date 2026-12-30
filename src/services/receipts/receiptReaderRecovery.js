import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';

const known = value => value !== null && value !== undefined;
const coverage = receipt => Number.isSafeInteger(receipt.totalCents)&&receipt.totalCents>0&&Number.isSafeInteger(receipt.subtotalCents)
  ? Math.max(0,receipt.subtotalCents)/receipt.totalCents : null;

// Do not run two engines for a balanced receipt. A badly damaged short
// OCR text can still represent a long receipt if an explicit printed total
// demonstrates a very large coverage gap.
export function needsAlternateReceiptReader(result) {
  const receipt=parseReceiptOcr(result);
  if(receipt.reconciled)return false;
  const ratio=coverage(receipt);
  const lineCount=result.text.split(/\r?\n/).filter(Boolean).length;
  if(ratio!==null&&ratio<.25)return true;
  return lineCount>=20&&((ratio!==null&&ratio<.45)||receipt.items.length<lineCount*.3);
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

// Preserve whole observed candidates; never merge digit fragments from two
// attempts. A fresh worker is tried once after transient failure or very low
// evidence, and cancellation must not start another OCR pass.
export async function recoverAlternateReceiptReader(primary, read, signal) {
  let best = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted();
    try {
      const candidate = await read();
      signal?.throwIfAborted();
      if (preferAlternateReceiptReader(primary, candidate)) return { candidate, preferred: true };
      if (!best || preferAlternateReceiptReader(best, candidate)) best = candidate;
      if (!needsAlternateReceiptReader(candidate)) break;
    } catch (error) {
      signal?.throwIfAborted();
      if (!['OCR_INIT', 'OCR_READ', 'OCR_EMPTY'].includes(error?.code)) break;
    }
  }
  return { candidate: best, preferred: false };
}
