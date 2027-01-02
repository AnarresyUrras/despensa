import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { verifiedManualFlyerMetadata } from '../../domain/newsletterOffers.js';
import { compareReviewedFlyer, confirmLocalFlyerRow, flyerReferenceEvidence, parseFlyerPageSelection } from '../../domain/flyers/flyerReview.js';
import { readLocalFlyers } from '../../services/flyers/flyerReader.js';
import { createFlyerLayoutProfile } from '../../domain/flyers/flyerEvidence.js';
import { loadFlyerLayoutProfiles, rememberFlyerLayoutProfile, forgetFlyerLayoutProfiles } from '../../services/flyers/flyerProfileStore.js';
import './flyerReview.css';

const translationKey=value=>value.replace(/-([a-z])/gu,(_,letter)=>letter.toUpperCase());
const initialMetadata={retailer:'Lidl',channel:'store',region:'',validFrom:'',validUntil:'',sourceUrl:null};
const draftOf=candidate=>({name:candidate.name??'',price:String(candidate.priceCents/100),quantity:candidate.quantity==null?'':String(candidate.quantity),
  unit:candidate.unit??'g',validFrom:candidate.validFrom,validUntil:candidate.validUntil,condition:candidate.condition==='conditional'?'conditional':'',
  conditionText:candidate.conditionText??'',verified:false});

const failureStageKeys = {'setup':'setup','pdf':'pdf','ocr-setup':'ocrSetup','pdf-page':'pdfPage','pdf-render':'pdfRender','pdf-text':'pdfText','pdf-cleanup':'pdfCleanup',image:'image',ocr:'ocr',evidence:'evidence',preview:'preview'};
function failureMessage(t,failure){
  const stage=t('flyer.stage.'+(failureStageKeys[failure.stage]??'setup'));
  const reason=t('flyer.reason.'+(failure.code==='FLYER_TIMEOUT'?'timeout':failure.code==='FLYER_CANDIDATE_LIMIT'?'limit':failure.code==='FLYER_OCR_UNAVAILABLE'?'unavailable':'read'));
  if(failure.page==null)return t('flyer.stageError',{stage,reason});
  return t('flyer.pageFailed',{page:failure.page,stage,reason,remaining:failure.remainingPages.join(', ')});
}
const layoutRoles=['currentId','previousId','discountId'];
const roleNames={currentId:'current',previousId:'previous',discountId:'discount'};
function LayoutCheck({sample,preview,t,formats,onDecision}){
  const [selection,setSelection]=useState(()=>sample.proposed??{currentId:'',previousId:'',discountId:''});
  const profile=createFlyerLayoutProfile(sample,selection);
  return <section className="flyer-layout-check" aria-label={t('flyer.layout.heading')}>
    <h3>{t('flyer.layout.page',{number:sample.page})}</h3>
    <p>{t('flyer.layout.hint')}</p>
    <div className="flyer-preview flyer-layout-preview"><img src={preview} alt={t('flyer.layout.preview',{number:sample.page})}/>
      {layoutRoles.flatMap(role=>{
        const box=sample.boxes.find(box=>box.id===selection[role]);
        return box?[<span key={role} className={'flyer-role-box flyer-role-'+roleNames[role]} aria-hidden="true" style={{left:box.priceBox.x*100+'%',top:box.priceBox.y*100+'%',width:box.priceBox.width*100+'%',height:box.priceBox.height*100+'%'}}/>]:[];
      })}
    </div>
    <div className="flyer-fields">{layoutRoles.map(role=><label key={role} className={'flyer-role-label flyer-role-'+roleNames[role]}>{t('flyer.layout.'+roleNames[role])}
      <select value={selection[role]??''} onChange={event=>setSelection(previous=>({...previous,[role]:event.target.value||undefined}))}>
        <option value="">{t(role==='currentId'?'flyer.choose':'flyer.layout.notPrinted')}</option>
        {sample.boxes.map((box,index)=><option key={box.id} value={box.id} disabled={layoutRoles.some(other=>other!==role&&selection[other]===box.id)}>{index+1}. {box.text||formats.formatEur(box.amountCents/100)}</option>)}
      </select>
    </label>)}</div>
    {!profile&&<p>{t('flyer.layout.invalid')}</p>}
    <div className="flyer-layout-actions"><Button disabled={!profile} onClick={()=>onDecision(profile)}>{t('flyer.layout.confirm')}</Button>
      <Button variant="outline" onClick={()=>onDecision(null)}>{t('flyer.layout.skip')}</Button></div>
  </section>;
}
function ReviewedCandidate({candidate,metadata,preview,context,t,formats,duplicateKeys,onConfirm}){
  const [form,setForm]=useState(()=>draftOf(candidate));
  const [expanded,setExpanded]=useState(false);
  const [row,setRow]=useState(null);
  const [selected,setSelected]=useState(()=>new Map());
  const [invalid,setInvalid]=useState(false);
  const update=key=>event=>{
    if(row)onConfirm(null);
    const value=key==='verified'?event.target.checked:event.target.value;
    setForm(prev=>({...prev,[key]:value,...(key==='verified'?{}:{verified:false})}));
    setRow(null);setSelected(new Map());setInvalid(false);
  };
  const submit=event=>{
    event.preventDefault();
    const reviewed=confirmLocalFlyerRow(candidate,metadata,form);
    setInvalid(!reviewed);
    if(reviewed){setRow(reviewed);onConfirm(reviewed.key);setSelected(new Map());}
  };
  const refs=row?flyerReferenceEvidence(row,context):[];
  // A selected reference is tied to the exact paid-price record, not a mutable
  // id alone. If a cloud update changes a purchase, ask for channel evidence again.
  const signature=p=>JSON.stringify([context.referenceRevision,p.amountCents,p.comparableQuantity,p.packSize,p.packUnit,p.packageCount,p.retailer,p.date]);
  const keys=new Set(refs.filter(p=>selected.get(p.key)===signature(p)).map(p=>p.key));
  const result=row?compareReviewedFlyer(row,context,keys):null;
  const blocked=candidate.type==='ordinary'||candidate.reasons.includes('starting-price-only');
  return <details className="flyer-candidate" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{candidate.name||t('flyer.unknownName')} · {formats.formatEur(candidate.priceCents/100)} · {t('flyer.page',{number:candidate.page})}</summary>
    {expanded&&preview&&<div className="flyer-preview"><img src={preview} alt={t('flyer.preview',{number:candidate.page})}/>
      <span className="flyer-price-box" aria-hidden="true" style={{left:candidate.priceBox.x*100+'%',top:candidate.priceBox.y*100+'%',width:candidate.priceBox.width*100+'%',height:candidate.priceBox.height*100+'%'}}/>
    </div>}
    <p>{t('flyer.detected')}: {candidate.evidence.join(' · ')}</p>
    <ul className="flyer-reasons">{candidate.reasons.map(reason=><li key={reason}>{t('flyer.evidence.'+translationKey(reason))}</li>)}</ul>
    {blocked?<p>{t('flyer.blocked')}</p>:<form className="flyer-fields" onSubmit={submit}>
      <label>{t('flyer.name')}<input maxLength={240} required value={form.name} onChange={update('name')}/></label>
      <label>{t('promotions.packPrice')}<input required inputMode="decimal" value={form.price} onChange={update('price')}/></label>
      <label>{t('promotions.packSize')}<input required inputMode="decimal" value={form.quantity} onChange={update('quantity')}/></label>
      <label>{t('promotions.unit')}<select aria-label={t('promotions.unit')} value={form.unit} onChange={update('unit')}><option>g</option><option>kg</option><option>ml</option><option>l</option><option value="pieces">{t('shopping.row.pieces')}</option></select></label>
      <label>{t('promotions.validFrom')}<input type="date" required min={metadata.validFrom} max={metadata.validUntil} value={form.validFrom} onChange={update('validFrom')}/></label>
      <label>{t('promotions.validUntil')}<input type="date" required min={form.validFrom} max={metadata.validUntil} value={form.validUntil} onChange={update('validUntil')}/></label>
      <label>{t('flyer.condition')}<select aria-label={t('flyer.condition')} required value={form.condition} onChange={update('condition')}><option value="">{t('flyer.choose')}</option><option value="unconditional" disabled={candidate.condition==='conditional'}>{t('flyer.unconditional')}</option><option value="conditional">{t('flyer.conditional')}</option></select></label>
      {form.condition==='conditional'&&<label>{t('flyer.conditionDetail')}<input maxLength={300} required value={form.conditionText} onChange={update('conditionText')}/></label>}
      <label className="flyer-check"><input type="checkbox" checked={form.verified} onChange={update('verified')}/>{t('flyer.verified')}</label>
      <Button type="submit" disabled={!form.verified}>{t('flyer.confirm')}</Button>
      {invalid&&<p role="alert">{t('flyer.invalid')}</p>}
    </form>}
    {row&&duplicateKeys.has(row.key)?<p role="status">{t('flyer.duplicate')}</p>:row&&<>
      <p>{t('flyer.unitPrice',{amount:formats.formatEur(row.unitCents/100),unit:t('priceAnalysis.'+row.comparableUnit)})}</p>
      {row.condition==='conditional'&&<p>{t('flyer.conditionDetail')}: {row.conditionText}</p>}
      {refs.some(p=>!p.knownChannel)&&<fieldset><legend>{t('flyer.referenceHint')}</legend>{refs.filter(p=>!p.knownChannel).map(p=>
        <label className="flyer-check" key={p.key}><input type="checkbox" checked={keys.has(p.key)} onChange={e=>{
          const checked=e.target.checked;setSelected(prev=>{const next=new Map(prev);if(checked)next.set(p.key,signature(p));else next.delete(p.key);return next;});
        }}/>{p.retailer.label||'–'} · {formats.formatDate(p.date)} · {formats.formatEur(p.amountCents/100)} / {formats.formatNumber(p.comparableQuantity)} {t('priceAnalysis.'+p.unit)}</label>)}</fieldset>}
      <p role="status">{result.state==='cheaper'?t('flyer.saving',{saving:formats.formatNumber(result.alert.savingPercent,{maximumFractionDigits:1}),reference:formats.formatEur(result.alert.referenceUnitCents/100),unit:t('priceAnalysis.'+row.comparableUnit),count:result.alert.referenceCount}):
        result.state==='review'?t('flyer.review.'+translationKey(result.reason)):t('flyer.'+translationKey(result.state))}</p>
    </>}
  </details>;
}
export function FlyerImportReview({confirmed,timeline,today,referenceRevision=0,t,formats,read=readLocalFlyers}){
  const [open,setOpen]=useState(false);
  const [metadata,setMetadata]=useState(initialMetadata);
  const [files,setFiles]=useState([]);
  const [pageSelection,setPageSelection]=useState('');
  const [batch,setBatch]=useState(null);
  const [error,setError]=useState('');
  const [progress,setProgress]=useState(null);
  const [keys,setKeys]=useState(()=>new Map());
  const [comparisonRegion,setComparisonRegion]=useState('');
  const [profiles,setProfiles]=useState(loadFlyerLayoutProfiles);
  const [layoutPrompt,setLayoutPrompt]=useState(null);
  const [layoutNotice,setLayoutNotice]=useState('');
  const [reusedCount,setReusedCount]=useState(0);
  const controller=useRef(null),decisionRef=useRef(null);
  function requestLayout(current,request){
    if(controller.current!==current||current.signal.aborted)return Promise.resolve(null);
    return new Promise(resolve=>{
      const finish=decision=>{
        current.signal.removeEventListener('abort',cancel);
        if(decisionRef.current===finish){decisionRef.current=null;setLayoutPrompt(null);}
        resolve(decision);
      };
      const cancel=()=>finish(null);
      decisionRef.current=finish;setLayoutPrompt(request);
      current.signal.addEventListener('abort',cancel,{once:true});
    });
  }
  function decideLayout(profile){
    const finish=decisionRef.current;if(!finish)return;
    if(profile){
      const saved=rememberFlyerLayoutProfile(profiles,profile);
      setProfiles(saved.profiles);setLayoutNotice(saved.persisted?'flyer.layout.saved':'flyer.layout.sessionOnly');
    }
    finish(profile);
  }
  const layoutOptions=current=>({profiles,onLayout:request=>requestLayout(current,request),onProfile:()=>{
    if(controller.current===current)setReusedCount(count=>count+1);
  }});
  const forgetFormats=()=>{
    const forgotten=forgetFlyerLayoutProfiles();setProfiles([]);setLayoutNotice(forgotten?'flyer.layout.forgotten':'flyer.layout.forgetFailed');
  };
  useEffect(()=>()=>controller.current?.abort(),[]);
  const close=()=>{
    controller.current?.abort();controller.current=null;
    setOpen(false);setFiles([]);setBatch(null);setError('');setProgress(null);setKeys(new Map());
    setMetadata(initialMetadata);setPageSelection('');setComparisonRegion('');setLayoutNotice('');setReusedCount(0);
  };
  const update=key=>e=>{
    const value=e.target.value;
    setMetadata(prev=>({...prev,[key]:value,...(key==='retailer'&&value!=='REWE'?{channel:'store'}:{})}));
  };
  const pdf=files.length===1&&files[0].type==='application/pdf';
  const start=async e=>{
    e.preventDefault();
    const verified=verifiedManualFlyerMetadata(metadata);
    const pageNumbers=pdf?parseFlyerPageSelection(pageSelection):undefined;
    if(pageNumbers===null){setError('FLYER_PAGE_SELECTION');return;}
    if(!verified||!files.length){setError('FLYER_FILE');return;}
    const current=new AbortController();controller.current?.abort();controller.current=current;
    setError('');setBatch(null);setKeys(new Map());setProgress({current:0,total:0});setLayoutNotice('');setReusedCount(0);
    try{
      const data=await read(files,{metadata:verified,pageNumbers,signal:current.signal,...layoutOptions(current),onProgress:value=>{
        if(controller.current===current)setProgress(value);
      }});
      if(controller.current===current&&!current.signal.aborted){setBatch(data);setComparisonRegion(data.metadata.region==='DE'?'':data.metadata.region);}
    }catch(cause){if(controller.current===current&&!current.signal.aborted)setError(cause?.failure??cause?.code??'FLYER_READ_FAILED');}
    finally{if(controller.current===current){controller.current=null;setProgress(null);}}
  };
  const retryRemaining=async()=>{
    const prior=batch;
    if(!pdf||progress||!prior?.incomplete?.remainingPages?.length||prior.candidates.length>=1000)return;
    const current=new AbortController();controller.current?.abort();controller.current=current;
    setError('');setProgress({current:0,total:prior.incomplete.remainingPages.length});
    try{
      const data=await read(files,{metadata:prior.metadata,pageNumbers:prior.incomplete.remainingPages,candidateLimit:1000-prior.candidates.length,
        signal:current.signal,...layoutOptions(current),onProgress:value=>{if(controller.current===current)setProgress(value);}});
      if(controller.current===current&&!current.signal.aborted)setBatch({...data,pages:[...prior.pages,...data.pages],candidates:[...prior.candidates,...data.candidates]});
    }catch(cause){if(controller.current===current&&!current.signal.aborted)setError(cause?.failure??cause?.code??'FLYER_READ_FAILED');}
    finally{if(controller.current===current){controller.current=null;setProgress(null);}}
  };
  return <section className="card flyer-review" aria-label={t('flyer.heading')}>
    <Button variant="outline" aria-expanded={open} onClick={()=>open?close():setOpen(true)}>{t(open?'flyer.close':'flyer.heading')}</Button>
    {open&&<>
      <h2>{t('flyer.heading')}</h2><p>{t('flyer.hint')}</p>
      {profiles.length>0&&<div className="flyer-layout-actions"><p>{t('flyer.layout.savedCount',{count:profiles.length})}</p><Button variant="outline" disabled={Boolean(progress)} onClick={forgetFormats}>{t('flyer.layout.forget')}</Button></div>}
      {layoutNotice&&<p>{t(layoutNotice)}</p>}
      {reusedCount>0&&<p>{t('flyer.layout.reused',{count:reusedCount})}</p>}
      {layoutPrompt&&<LayoutCheck key={layoutPrompt.sample.page+':'+(layoutPrompt.sample.proposed?.currentId??'manual')} {...layoutPrompt} t={t} formats={formats} onDecision={decideLayout}/>}
      {!batch&&<form className="flyer-fields" onSubmit={start}>
        <label>{t('promotions.retailer')}<select aria-label={t('promotions.retailer')} disabled={Boolean(progress)} value={metadata.retailer} onChange={update('retailer')}>{alphabeticalLabels(['Lidl','REWE','NORMA','Kaufland'], formats.locale).map(retailer=><option key={retailer}>{retailer}</option>)}</select></label>
        <label>{t('flyer.channel')}<select aria-label={t('flyer.channel')} disabled={Boolean(progress)} value={metadata.channel} onChange={update('channel')}><option value="store">{t('flyer.store')}</option>{metadata.retailer==='REWE'&&<option value="delivery">{t('flyer.delivery')}</option>}</select></label>
        <label>{t('flyer.region')}<input disabled={Boolean(progress)} maxLength={5} required value={metadata.region} onChange={update('region')} pattern="([0-9]{5}|DE)"/></label>
        <label>{t('promotions.validFrom')}<input disabled={Boolean(progress)} type="date" required value={metadata.validFrom} onChange={update('validFrom')}/></label>
        <label>{t('promotions.validUntil')}<input disabled={Boolean(progress)} type="date" min={metadata.validFrom} required value={metadata.validUntil} onChange={update('validUntil')}/></label>
        <label>{t('flyer.files')}<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" multiple required disabled={Boolean(progress)} onChange={e=>{setFiles([...e.target.files]);setPageSelection('');}}/></label>
        {pdf&&<label>{t('flyer.pages')}<input disabled={Boolean(progress)} maxLength={1000} value={pageSelection} onChange={e=>setPageSelection(e.target.value)} placeholder="1-3, 5, 102"/></label>}
        <Button type="submit" pending={Boolean(progress)}>{t('flyer.read')}</Button>
      </form>}
      {progress&&!layoutPrompt&&<p role="status">{t('flyer.progress',progress)}</p>}
      {error&&<p role="alert">{(error==='FLYER_PAGE_SELECTION'||error==='FLYER_PAGE_LIMIT'||['FLYER_PAGE_SELECTION','FLYER_PAGE_LIMIT'].includes(error?.code))?t('flyer.pageError'):typeof error==='object'?failureMessage(t,error):t('flyer.error')}</p>}
      {batch&&<>
        <p role="status">{t(batch.incomplete?'flyer.partialResult':'flyer.result',{count:batch.candidates.length,pages:batch.pages.length})}</p>
        {batch.incomplete&&<><p role="alert">{failureMessage(t,batch.incomplete)} {t('flyer.partialHint')}</p>{pdf&&batch.candidates.length<1000&&batch.incomplete.code!=='FLYER_CANDIDATE_LIMIT'&&<Button variant="outline" pending={Boolean(progress)} onClick={retryRemaining}>{t('flyer.retryRemaining')}</Button>}</>}
        {batch.pages.some(page=>page.layoutReviewRequired)&&<section className="flyer-layout-deferred" aria-label={t('flyer.layout.deferredHeading')}>
          <h3>{t('flyer.layout.deferredHeading')}</h3>
          <p role="status">{t('flyer.layout.deferred',{pages:batch.pages.filter(page=>page.layoutReviewRequired).map(page=>page.page).join(', ')})}</p>
          {batch.pages.filter(page=>page.layoutReviewRequired).map(page=><details key={page.page}>
            <summary>{t('flyer.page',{number:page.page})}</summary><img className="flyer-deferred-preview" src={page.preview} alt={t('flyer.preview',{number:page.page})}/>
          </details>)}
        </section>}
        <p>{t('flyer.regionHint')}</p>
        {batch.metadata.region==='DE'&&<label>{t('flyer.comparisonRegion')}<input maxLength={5} inputMode="numeric" value={comparisonRegion} onChange={e=>setComparisonRegion(e.target.value)}/></label>}
        <Button variant="outline" disabled={Boolean(progress)} onClick={()=>{setBatch(null);setFiles([]);setKeys(new Map());setError('');}}>{t('flyer.restart')}</Button>
        {batch.candidates.map((candidate,index)=>{
          const duplicateKeys=new Set([...keys.entries()].filter(([other])=>other<index).map(([,key])=>key));
          return <ReviewedCandidate key={index} candidate={candidate} metadata={batch.metadata} preview={batch.pages.find(p=>p.page===candidate.page)?.preview}
            context={{confirmed,timeline,today,region:comparisonRegion,referenceRevision}} duplicateKeys={duplicateKeys}
            onConfirm={key=>setKeys(prev=>{const next=new Map(prev);if(key)next.set(index,key);else next.delete(index);return next;})} t={t} formats={formats}/>;
        })}
      </>}
    </>}
  </section>;
}
