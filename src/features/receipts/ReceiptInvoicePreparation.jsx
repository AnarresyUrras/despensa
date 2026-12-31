import { useEffect, useRef, useState } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { readDeliveryInvoicePdf } from '../../services/receipts/deliveryInvoicePdf.js';
import { NormalizedPurchaseForm } from '../spending/NormalizedPurchaseForm.jsx';

const errors={INVALID_PDF:'invalid',PDF_TOO_LARGE:'tooLarge',PDF_TOO_MANY_PAGES:'tooLarge',PDF_TOO_MUCH_TEXT:'tooLarge',
  PDF_PASSWORD_REQUIRED:'password',INVOICE_NO_TEXT:'noText',INVOICE_FORMAT:'unsupported',INVOICE_ROW:'row',
  INVOICE_ADJUSTMENT:'row',INVOICE_TOTAL:'total',INVOICE_PAYMENT:'payment'};

export function ReceiptInvoicePreparation({ file, draft, formDraft, onParsed, onFormDraft, onClose, onRetake,
  purchaseData, purchases=[], onNormalizedPurchase, canConfirm, pending, busy, onRetry, syncControls, message,
  draftSaved, draftWarning, t:translator, formats:formatters }) {
  const {t,formats}=useAppLocale(translator,formatters);
  const [failure,setFailure]=useState('');
  const [submitting,setSubmitting]=useState(false);
  const submittingRef=useRef(false);
  const heading=useRef(null);
  const confirmed=Boolean(draft&&purchases.some(p=>p.id===draft.id));
  useEffect(()=>{heading.current?.focus();},[]);
  useEffect(()=>{
    if(!file||draft)return undefined;
    const controller=new AbortController();
    void readDeliveryInvoicePdf(file,purchaseData?.householdId,{signal:controller.signal}).then(parsed=>{
      if(!controller.signal.aborted)onParsed(parsed);
    }).catch(cause=>{if(!controller.signal.aborted)setFailure(errors[cause?.code]??'failed');});
    return ()=>controller.abort();
  },[file,draft,purchaseData?.householdId,onParsed]);
  const locked=Boolean(pending||busy||submitting);
  function close(){if(!locked&&!submittingRef.current)onClose();}
  async function submit(request){
    if(!canConfirm||!onNormalizedPurchase||locked||confirmed||submittingRef.current)throw new Error(t('receipts.prepare.noSync'));
    submittingRef.current=true;setSubmitting(true);
    try{if(await onNormalizedPurchase(request)!==true)throw new Error(t('receipts.prepare.saveUnconfirmed'));}
    finally{submittingRef.current=false;setSubmitting(false);}
  }
  return <div role="dialog" aria-modal="true" aria-label={t('receipts.invoice.heading')}
    onKeyDown={event=>{
      if(event.key==='Escape')close();
      if(event.key==='Tab'){
        const controls=[...event.currentTarget.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary')]
          .filter(element=>!element.closest('details:not([open])')||element===element.closest('details:not([open])')?.querySelector('summary'));
        if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1)?.focus();}
        else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0]?.focus();}
      }
    }} style={{position:'fixed',inset:0,zIndex:1000,background:'rgba(0,0,0,.75)',overflowY:'auto',padding:16}}>
    <div className="card" style={{maxWidth:480,margin:'0 auto',padding:16}}>
      <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:12}}>
        <h2 ref={heading} tabIndex={-1} style={{margin:0}}>{t('receipts.invoice.heading')}</h2>
        <button type="button" className="secondary" disabled={locked} onClick={close}>{t('receipts.invoice.close')}</button>
      </div>
      <p>{t('receipts.invoice.privacy')}</p>
      {!draft&&!failure&&<p role="status">{t('receipts.invoice.reading')}</p>}
      {failure&&<p role="alert">{t('receipts.invoice.error.'+failure)}</p>}
      {draftSaved&&!draftWarning&&!confirmed&&<p role="status">{t('receipts.draft.savedLocal')}</p>}
      {draftWarning&&<p role="status">{t('receipts.draft.storageUnavailable')}</p>}
      {confirmed?<p role="status">{t('receipts.invoice.alreadySaved')}</p>:draft&&<>
        <p role="status">{t('receipts.invoice.summary',{count:formats.formatNumber(draft.lines.filter(line=>!line.invoiceAdjustment).length),total:formats.formatEur(Number(draft.expectedTotal))})}</p>
        <fieldset disabled={locked||!canConfirm||!onNormalizedPurchase}>
          <NormalizedPurchaseForm compactReceipt t={t} formats={formats} data={purchaseData} initialDraft={draft}
            resumeDraft={formDraft} onDraftChange={onFormDraft} onCancel={close} onSubmit={submit}/>
        </fieldset>
        <p>{t('receipts.prepare.noneSaved')}</p>
        {!canConfirm&&!pending&&<p>{t('receipts.prepare.cloudRequired')}</p>}
      </>}
      {pending&&syncControls?.(()=>{})}
      {pending&&onRetry&&<button type="button" className="secondary" disabled={busy||submitting} onClick={()=>void onRetry()}>{t('receipts.prepare.sync')}</button>}
      {message&&pending&&<p role="status">{message}</p>}
      {failure&&<button type="button" className="secondary" disabled={locked} onClick={onRetake}>{t('receipts.invoice.open')}</button>}
      <button type="button" className="secondary" disabled={locked} onClick={close}>{t('receipts.invoice.close')}</button>
    </div>
  </div>;
}
