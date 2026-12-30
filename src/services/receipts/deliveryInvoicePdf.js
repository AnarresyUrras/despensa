import { createDeliveryInvoiceDraft, invoicePageRows, parseDeliveryInvoice } from '../../domain/receipts/deliveryInvoice.js';

const limits = { bytes:20*1024*1024, pages:50, characters:500000, spans:50000 };
const error = code => Object.assign(new Error(code),{code});
const check = signal => { if(signal?.aborted)throw new DOMException('Invoice import cancelled','AbortError'); };

// The binary and raw PDF text are ephemeral. Only the sanitized draft is
// returned; no invoice bytes, name, invoice number or account data persist.
export async function readDeliveryInvoicePdf(file, householdId, {signal,loadEngine=()=>import('../pdf/pdfTextEngine.js')}={}) {
  check(signal);
  if(!file || typeof file.arrayBuffer!=='function' || !(file.size>0))throw error('INVALID_PDF');
  if(file.size>limits.bytes)throw error('PDF_TOO_LARGE');
  let task,destruction;
  const destroy=()=>{if(task&&!destruction)destruction=Promise.resolve().then(()=>task.destroy()).catch(()=>undefined);return destruction;};
  const abort=()=>{void destroy();};
  try {
    const bytes=new Uint8Array(await file.arrayBuffer());check(signal);
    if(bytes.length>limits.bytes)throw error('PDF_TOO_LARGE');
    if(!new TextDecoder().decode(bytes.subarray(0,1024)).includes('%PDF-'))throw error('INVALID_PDF');
    const engine=await loadEngine();check(signal);
    task=engine.getDocument({data:bytes,isEvalSupported:false,stopAtErrors:true,disableFontFace:true});
    signal?.addEventListener('abort',abort,{once:true});check(signal);
    const doc=await task.promise;check(signal);
    if(!Number.isSafeInteger(doc.numPages)||doc.numPages<1)throw error('INVALID_PDF');
    if(doc.numPages>limits.pages)throw error('PDF_TOO_MANY_PAGES');
    let characters=0,spans=0;const pages=[];
    for(let i=1;i<=doc.numPages;i++){
      check(signal);const page=await doc.getPage(i);
      try{
        check(signal);const {items}=await page.getTextContent();check(signal);
        characters+=items.reduce((sum,item)=>sum+(typeof item.str==='string'?item.str.length:0),0);spans+=items.length;
        if(characters>limits.characters||spans>limits.spans)throw error('PDF_TOO_MUCH_TEXT');
        const rows=invoicePageRows(items);if(!rows.length)throw error('INVOICE_NO_TEXT');pages.push(rows);
      }finally{page.cleanup();}
    }
    const invoice=parseDeliveryInvoice(pages);check(signal);
    const draft=await createDeliveryInvoiceDraft(invoice,householdId);check(signal);return draft;
  }catch(cause){
    check(signal);
    if(cause?.name==='PasswordException')throw error('PDF_PASSWORD_REQUIRED');
    if(typeof cause?.code==='string' && /^(?:INVOICE_|PDF_|INVALID_PDF)/u.test(cause.code))throw cause;
    throw error('PDF_READ_FAILED');
  }finally{signal?.removeEventListener('abort',abort);await destroy();}
}
