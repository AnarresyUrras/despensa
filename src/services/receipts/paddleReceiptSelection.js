import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';
const known=value=>value!==null&&value!==undefined;
const normalize=text=>String(text??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
// Whole-candidate comparison only. An independently printed, explicit total
// must reconcile, all known header evidence and recognized item amounts/names
// must survive, and known quantities cannot change. Do not fill the difference.
export function preferPaddleCandidate(previous,candidate){
 const before=parseReceiptOcr(previous),after=parseReceiptOcr(candidate);
 if(before.reconciled||!after.reconciled||!Number.isSafeInteger(after.totalCents)||after.totalCents<=0||after.totalEvidenceConflict||after.paymentTotalSuggestionCents!=null||after.taxTotalSuggestionCents!=null)return false;
 if(['retailer','date','totalCents'].some(k=>known(before[k])&&before[k]!==after[k]))return false;
 if(['paymentTotalSuggestionCents','taxTotalSuggestionCents'].some(k=>known(before[k])&&before[k]!==after.totalCents))return false;
 const remaining=[...after.items];
 for(const item of before.items){const index=remaining.findIndex(other=>other.amountCents===item.amountCents&&other.kind===item.kind&&normalize(other.description)===normalize(item.description)&&['quantity','unit','unitPriceCents','unitPriceUnit'].every(k=>!known(item[k])||item[k]===other[k]));if(index<0)return false;remaining.splice(index,1);}
 return after.items.length>0;
}
