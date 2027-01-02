import {
  useEffect,
  useEffectEvent,
  useRef,
  useState
} from 'react';

import {
  canDiscardRejectedQueue,
  conflictMessageKey,
  reviewSignature,
  manualRetryEvent,
  unfinishedOperations
} from '../../services/outbox/outboxReview.js';
import { recipeMutation } from '../../services/outbox/recipeConflict.js';
import { operationPresentation, recipeDraftText } from '../../services/outbox/reviewPresentation.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import './outboxReview.css';

const stateKeys = {
  pending: 'pending', processing: 'processing', retry_wait: 'retryWait',
  auth_required: 'authRequired', conflict: 'conflict', failed: 'failed',
  confirmed: 'confirmed'
};

function OperationDetails({record,index,t,stateKey}){
  const [technical,setTechnical]=useState(false);
  return <li>
    <strong>{index+1}. {operationPresentation(record,t)}</strong> · {t(stateKey(record.status))}
    <details onToggle={event=>setTechnical(event.currentTarget.open)}>
      <summary>{t('sync.review.technicalDetails')}</summary>
      {technical&&<pre>{JSON.stringify(record.payload.request,null,2)}</pre>}
    </details>
  </li>;
}

function RecipeDraft({record,t}){
  const text=recipeDraftText(record,t);
  const [open,setOpen]=useState(false);
  const [copied,setCopied]=useState(false);
  const [manual,setManual]=useState(false);
  const textarea=useRef(null);
  useEffect(()=>{
    if(manual&&textarea.current){
      textarea.current.focus();
      textarea.current.select();
    }
  },[manual]);
  if(!text)return null;

  async function copy(){
    setCopied(false);
    try{
      await navigator.clipboard.writeText(text);
      setCopied(true);
    }catch{
      setManual(true);
      setOpen(true);
    }
  }
  return <div className="outbox-recipe-draft">
    <p>{t('sync.review.recipeDraftHelp')}</p>
    <button type="button" className="secondary" onClick={()=>void copy()}>{t('sync.review.copyRecipeDraft')}</button>
    {copied&&<p role="status">{t('sync.review.recipeCopied')}</p>}
    <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
      <summary>{t('sync.review.recipeLocalChanges')}</summary>
      {manual?<><label>{t('sync.review.recipeCopyManually')}<textarea ref={textarea} readOnly value={text}/></label></>:open&&<pre>{text}</pre>}
    </details>
  </div>;
}

export function OutboxReview({
  read,
  readQuarantined,
  retry,
  discard,
  version,
  disabled,
  panelId,
  t: translator
}) {
  const { t } = useAppLocale(translator);
  const [records, setRecords] = useState([]);
  const [quarantined, setQuarantined] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [readRevision, setReadRevision] = useState(0);

  const readLatest = useEffectEvent(() => Promise.all([read(), readQuarantined?.() ?? 0]));

  useEffect(() => {
    let active = true;

    async function inspect() {
      try {
        const [result, count] = await readLatest();

        if (!active) return;

        setRecords(unfinishedOperations(result));
        setQuarantined(count);
        setUnavailable(false);
      } catch {
        if (active) setUnavailable(true);
      }
    }

    void inspect();

    return () => {
      active = false;
    };
  }, [version, readRevision]);

  if (unavailable) {
    return (
      <div className="notice" id={panelId} tabIndex={panelId?-1:undefined}>
        <p role="alert">{t('sync.review.unavailable')}</p>
        <button type="button" className="secondary" disabled={disabled} onClick={() => setReadRevision(value => value + 1)}>{t('sync.review.readAgain')}</button>
      </div>
    );
  }

  const quarantineNotice = quarantined > 0 ? <p role="status">{t('sync.review.quarantined', { count: quarantined })}</p> : null;
  if (!records.length) return quarantineNotice ? <section className="notice outbox-review" id={panelId} tabIndex={panelId?-1:undefined} aria-label={t('sync.review.heading')}>{quarantineNotice}</section> : null;

  const head = records[0];
  const conflictKey = conflictMessageKey(head);
  const knownConflict = head.status === 'conflict' && conflictKey !== 'sync.review.conflict';
  const stateKey = status => `sync.review.state.${stateKeys[status] ?? 'failed'}`;
  const isRecipe=recipeMutation(head);
  const conflict=head.status==='conflict';
  const canDiscard=canDiscardRejectedQueue(records);
  const uncertain=conflict&&!canDiscard;

  const canRetry = Boolean(
    manualRetryEvent(head) ||
    ['pending', 'processing', 'confirmed'].includes(
      head.status
    )
  );

  function discardReviewed() {
    const message = t('sync.review.confirmDiscard', { count: records.length });

    if (window.confirm(message)) {
      void discard(reviewSignature(records));
    }
  }
  const discardLabel=t(conflict?(isRecipe&&records.length===1?'sync.review.discardRecipeLocal':
    records.length>1?'sync.review.discardAll':'sync.review.discardConflict'):
    records.length>1?'sync.review.discardAll':'sync.review.discardRejected',{count:records.length});
  const discardButton=<button type="button" className="secondary" disabled={disabled} onClick={discardReviewed}>{discardLabel}</button>;

  return (
    <section className="notice outbox-review" id={panelId} tabIndex={panelId?-1:undefined} aria-label={t('sync.review.heading')}>
      {quarantineNotice}
      <p role="status">
        <strong>{t('sync.pendingOperations', { count: records.length })}</strong>
      </p>
      <p className="outbox-primary-action"><strong>{operationPresentation(head,t)}</strong></p>
      <p role={['conflict', 'failed', 'auth_required'].includes(head.status) ? 'alert' : 'status'}>
        <span>{t(stateKey(head.status))}</span>
        {knownConflict && <><br/><span>{t(conflictKey)}</span></>}
      </p>
      {records.length>1&&<p>{t('sync.review.blockedBehind',{count:records.length-1})}</p>}
      {conflict&&!knownConflict&&<p>{t(conflictKey)}</p>}
      {isRecipe&&conflict&&canDiscard&&<RecipeDraft key={head.operationId+':'+head.revision} record={head} t={t}/>}
      {isRecipe&&conflict&&canDiscard&&<p>{t('sync.review.recipeManualRecovery')}</p>}
      {uncertain&&<p>{t('sync.review.keepUncertain')}</p>}
      {isRecipe&&head.failure?.code==='UNCONFIRMED_OUTCOME'&&
        <p>{t('sync.review.recipeDeliveryUncertain')}</p>}
      {head.status === 'failed' && canDiscard && <p>{t('sync.review.rejectedPurchase')}</p>}
      {canRetry&&<button type="button" className="secondary" disabled={disabled} onClick={()=>void retry()}>{t('sync.review.retry')}</button>}
      {canDiscard&&records.length===1&&discardButton}
      <details>
        <summary>{t('sync.review.inspect')}</summary>
        <ol className="outbox-operation-list">
          {records.map((record,index)=><OperationDetails key={record.operationId} {...{record,index,t,stateKey}}/>)}
        </ol>
        {canDiscard&&records.length>1&&<>
          <p role="note">{t('sync.review.discardAllWarning',{count:records.length})}</p>
          {discardButton}
        </>}
      </details>
    </section>
  );
}
