import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { paddleReaderCompatible, paddleReaderAvailable, readPaddleReceipt } from '../../services/receipts/paddleReceiptReader.js';
import { supportedReceiptParsers } from '../../domain/receipts/parsers/registry.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { needsAlternateReceiptReader, preferAlternateReceiptReader, recoverAlternateReceiptReader } from '../../services/receipts/receiptReaderRecovery.js';
import { receiptValidationMessage } from './receiptValidationMessage.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { recognizeReceipt } from '../../services/receipts/ocrService.js';
import { createReceiptOcrPreparation } from '../../services/receipts/receiptImagePreprocessing.js';
import { runReceiptBenchmark } from '../../services/receipts/receiptOcrBenchmark.js';
import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';
import { NormalizedPurchaseForm } from '../spending/NormalizedPurchaseForm.jsx';
import { createNormalizedReceiptDraft } from '../../domain/receipts/normalizedReceiptDraft.js';
import { ReceiptReview } from './ReceiptReview.jsx';
import { ReceiptOcrDiagnostics, ReceiptOcrBenchmarkReport } from './ReceiptOcrReport.jsx';
import './receiptCapture.css';

function canSharePhoto(photo) {
  try {
    return typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' && navigator.canShare({ files: [photo] });
  } catch {
    return false;
  }
}

function PaddleDiagnostics({ candidate, t }) {
  if (!candidate?.diagnostics) return null;
  return <details className="receipt-ocr-advanced">
    <summary>{t('receipts.paddle.diagnostics')}</summary>
    <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(candidate.diagnostics,null,2)}</pre>
    <details>
      <summary>{t('receipts.paddle.rawText')}</summary>
      <p>{t('receipts.paddle.rawWarning')}</p>
      <textarea aria-label={t('receipts.paddle.rawText')} readOnly rows={8} style={{width:'100%'}} value={candidate.text}/>
      {candidate.alternatives?.map(alternative=><details key={alternative.stage}>
        <summary>{alternative.stage}</summary>
        <textarea aria-label={alternative.stage} readOnly rows={8} style={{width:'100%'}} value={alternative.text}/>
      </details>)}
    </details>
  </details>;
}

function OriginalReceipt({ photo, t }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const url = URL.createObjectURL(photo);
    ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [open, photo]);
  return <details className="receipt-original" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('receipts.prepare.viewOriginal')}</summary>
    {open && <img ref={ref} alt={t('receipts.capture.photoAlt')}/>}
  </details>;
}

function draftReading(result, override, existingId) {
  try {
    const draft=createNormalizedReceiptDraft(parseReceiptOcr(result,{retailerOverride:override || null}));
    return {draft:existingId ? {...draft,id:existingId} : draft, error:null};
  } catch (error) {
    return {draft:null,error};
  }
}

export function ReceiptPreparation({
  photo, initialSnapshot = {}, onSnapshot, draftWarning = false, draftSaved = false, onRetake, onClose, catalog = [], locations = [], purchases = [], purchaseData,
  onConfirm, canConfirm = true, pending = false, busy = false, message = '', onRetry, syncControls, onNormalizedPurchase,
  t: translator, formats: formatters
}) {
  const { t, formats } = useAppLocale(translator, formatters);
  const normalized = purchaseData?.storageVersion === 2;
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  const latestTranslator=useRef(t);
  useLayoutEffect(()=>{latestTranslator.current=t;},[t]);
  const prepare = useMemo(() => createReceiptOcrPreparation(photo), [photo]);
  const [attempt, setAttempt] = useState(0);
  const restoredOcr = useRef(Boolean(initialSnapshot.result || initialSnapshot.error));
  const [result, setResult] = useState(initialSnapshot.result ?? null);
  const [error, setError] = useState(initialSnapshot.error ?? false);
  const [diagnostics, setDiagnostics] = useState(initialSnapshot.diagnostics ?? null);
  const benchmarkRef = useRef(null);
  const [benchmarkRunning, setBenchmarkRunning] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState(0);
  const [benchmarkReports, setBenchmarkReports] = useState(initialSnapshot.benchmarkReports ?? {});
  const [benchmarkStrategy, setBenchmarkStrategy] = useState('fast');
  const [benchmarkMessage, setBenchmarkMessage] = useState('');
  const [comparisonRunning, setComparisonRunning] = useState(false);
  const [comparisonMessage, setComparisonMessage] = useState('');
  const [comparison, setComparison] = useState(() => initialSnapshot.comparisonAlternatives ? { photo, alternatives: initialSnapshot.comparisonAlternatives } : null);
  const [retailerOverride, setRetailerOverride] = useState(initialSnapshot.retailerOverride ?? '');
  const [requestedFormat,setRequestedFormat] = useState(initialSnapshot.retailerOverride ?? '');
  const recognitionFormat=useRef(initialSnapshot.retailerOverride ?? '');
  const recognitionDraftId=useRef(initialSnapshot.normalizedDraft?.id ?? null);
  const [initialReview] = useState(() => initialSnapshot.normalizedDraft
    ? {draft:initialSnapshot.normalizedDraft,error:null}
    : normalized && initialSnapshot.result ? draftReading(initialSnapshot.result,initialSnapshot.retailerOverride) : {draft:null,error:null});
  const [normalizedDraft, setNormalizedDraft] = useState(initialReview.draft);
  const [reviewRevision,setReviewRevision] = useState(0);
  const [formDraft, setFormDraft] = useState(initialSnapshot.formDraft ?? null);
  const [legacyReviewDraft, setLegacyReviewDraft] = useState(initialSnapshot.legacyReviewDraft ?? null);
  const [paddleCandidate, setPaddleCandidate] = useState(initialSnapshot.paddleCandidate ?? null);
  const [paddleCandidateReview, setPaddleCandidateReview] = useState(() => {
    const saved=initialSnapshot.paddleCandidateReview;
    if (!saved) return {};
    return 'normalizedDraft' in saved ? { [initialSnapshot.paddleCandidate?.stage ?? 'legacy']:saved } : saved;
  });
  const [paddlePrevious, setPaddlePrevious] = useState(initialSnapshot.paddlePrevious ?? null);
  const [paddleAvailability, setPaddleAvailability] = useState(null);
  const [primaryFallback, setPrimaryFallback] = useState(initialSnapshot.primaryFallback ?? false);
  const [primaryReader, setPrimaryReader] = useState('paddle');
  const [alternateReader, setAlternateReader] = useState('paddle');
  const [paddleRunning, setPaddleRunning] = useState(false);
  const [paddleMessage, setPaddleMessage] = useState('');
  const paddleRef = useRef(null);
  const [operationId, setOperationId] = useState(initialSnapshot.operationId ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(() => initialReview.error ? receiptValidationMessage(initialReview.error,t) : '');
  const submissionRef = useRef(false);
  const shareRef = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState('');
  const confirmed = saved || (normalizedDraft && purchases.some(purchase => purchase.id === normalizedDraft.id)) || (operationId !== null && purchases.some(purchase =>
    purchase.id === 'receipt:' + operationId && typeof purchase.receiptFingerprint === 'string'
  ));
  const locked = submitting || pending || busy || benchmarkRunning || comparisonRunning || paddleRunning;
  const receipt = result && !confirmed ? parseReceiptOcr(result, normalized ? { retailerOverride: retailerOverride || null } : undefined) : null;
  const missing = receipt ? [!receipt.retailer && t('spending.field.shop'), !receipt.date && t('spending.field.date'), !Number.isSafeInteger(receipt.totalCents) && t('spending.field.expectedTotal')].filter(Boolean) : [];

  const incomplete = Boolean(error || (receipt && (missing.length || !receipt.reconciled)));
  const showReaderOptions = !confirmed && operationId === null && !paddlePrevious && Boolean(result || error);
  const showPaddle = showReaderOptions && (incomplete || Boolean(primaryFallback)) && result?.engine !== 'paddle-tiny';
  const showTesseract = showReaderOptions && result?.engine === 'paddle-tiny';
  const retryTesseract = showTesseract && paddleCandidate?.engine === 'tesseract' && needsAlternateReceiptReader(paddleCandidate);
  const paddleParsed = paddleCandidate ? parseReceiptOcr(paddleCandidate, normalized ? { retailerOverride: retailerOverride || null } : undefined) : null;

  useEffect(() => {
    if (!showPaddle || paddleAvailability !== null || !paddleReaderCompatible()) return;
    const controller = new AbortController();
    void paddleReaderAvailable({signal:controller.signal}).then(available=>{
      if(!controller.signal.aborted)setPaddleAvailability(available);
    });
    return ()=>controller.abort();
  }, [showPaddle, paddleAvailability]);
  useEffect(() => () => { const controller = paddleRef.current; paddleRef.current = null; controller?.abort(); }, [photo]);

  async function tryReader(engine, retry = false) {
    if (locked || paddleRef.current || !showReaderOptions || (retry && !retryTesseract) || (!retry && paddleCandidate?.engine===(engine==='paddle'?'paddle-tiny':'tesseract')) || (engine==='paddle' && !paddleAvailability) || (engine==='tesseract' && !showTesseract)) return;
    const cached=paddleCandidate?.alternatives?.find(entry=>entry.engine===(engine==='paddle'?'paddle-tiny':'tesseract'));
    if(cached && !retry){previewPaddleAlternative(cached);return;}
    const controller = new AbortController();
    paddleRef.current = controller;
    setAlternateReader(engine);setPaddleRunning(true);setPaddleMessage('');
    try {
      let report=null;
      const candidate = engine==='paddle' ? await readPaddleReceipt(photo,{signal:controller.signal}) :
        {...await recognizeReceipt(photo,{signal:controller.signal,strategy:'adaptive',prepare,onDiagnostics:value=>{report=value;}}),engine:'tesseract',stage:'tesseract',tesseractDiagnostics:report};
      if(!controller.signal.aborted && paddleRef.current===controller){
        if (retry) {
          // A manual retry is a new preview: retain the primary review and
          // never replace a stronger alternate with a weaker one.
          if (preferAlternateReceiptReader(paddleCandidate, candidate)) {
            setPaddleCandidate({ ...candidate, stage: 'tesseract-retry-' + crypto.randomUUID() });
          } else setPaddleMessage('receipts.paddle.noImprovement');
        } else {
          setPaddleCandidate(candidate);setPaddleCandidateReview(previous=>{const next={...previous};delete next[candidate.stage??'legacy'];return next;});
        }
      }
    } catch (failure) {
      if(paddleRef.current===controller) setPaddleMessage(controller.signal.aborted
        ? 'receipts.paddle.cancelled' : failure?.code==='PADDLE_TIMEOUT' ? 'receipts.paddle.timeout' : 'receipts.paddle.failed');
    } finally {
      if(paddleRef.current===controller){paddleRef.current=null;setPaddleRunning(false);}
    }
  }
  function previewPaddleAlternative(alternative) {
    if(locked || !paddleCandidate || !showReaderOptions) return;
    // Switching the preview alone never changes the editable receipt draft.
    const { alternatives, diagnostics: report, ...previous } = paddleCandidate;
    const paddleReport=alternative.engine==='paddle-tiny'?(result?.engine==='paddle-tiny'?result.diagnostics:report):null;
    setPaddleCandidate({...alternative, alternatives:[previous,...(alternatives??[]).filter(entry=>entry.stage!==alternative.stage)],
      diagnostics:paddleReport?{...paddleReport,selected:alternative.stage,selection:'manual-preview'}:null});
    setPaddleMessage('');
  }
  function previewPrimaryAlternatives(){
    if(locked || !showTesseract || !result?.alternatives?.some(entry=>entry.text!==result.text))return;
    const first=result.alternatives.find(entry=>entry.text!==result.text);
    const otherReadings=new Map(result.alternatives.filter(entry=>entry.stage!==first.stage).map(entry=>[entry.stage,entry]));
    if(paddleCandidate?.engine==='tesseract'){
      const {alternatives:_ignored,diagnostics:_ignoredReport,...candidate}=paddleCandidate;
      otherReadings.set(candidate.stage,candidate);
    }else for(const entry of paddleCandidate?.alternatives??[])if(entry.engine==='tesseract')otherReadings.set(entry.stage,entry);
    setPaddleCandidate({...first,alternatives:[...otherReadings.values()],diagnostics:result.diagnostics?{...result.diagnostics,selected:first.stage,selection:'manual-preview'}:null});
    setPaddleMessage('');
  }
  function selectPaddle() {
    if(locked || !showReaderOptions || !paddleCandidate || !paddleParsed) return;
    try {
      const next = normalized ? createNormalizedReceiptDraft(paddleParsed) : null;
      if(next && normalizedDraft)next.id=normalizedDraft.id;
      setPaddlePrevious({ result,error,diagnostics,normalizedDraft,formDraft,legacyReviewDraft,retailerOverride });
      setResult(paddleCandidate);setError(false);setDiagnostics(paddleCandidate.tesseractDiagnostics??null);
      const previousReview=paddleCandidateReview[paddleCandidate.stage ?? 'legacy'];
      setNormalizedDraft(previousReview?.normalizedDraft ?? next);setFormDraft(previousReview?.formDraft ?? null);setLegacyReviewDraft(previousReview?.legacyReviewDraft ?? null);
      if(previousReview){
        setRetailerOverride(previousReview.retailerOverride);setRequestedFormat(previousReview.retailerOverride);
        recognitionFormat.current=previousReview.retailerOverride;
      }
      setSaveError('');
    } catch (failure) { setPaddleMessage(receiptValidationMessage(failure,t)); }
  }
  function restorePaddleOriginal() {
    if(locked || operationId!==null || !paddlePrevious) return;
    setPaddleCandidateReview(previous=>({...previous,[result?.stage ?? 'legacy']:{normalizedDraft,formDraft,legacyReviewDraft,retailerOverride}}));
    setResult(paddlePrevious.result);setError(paddlePrevious.error);setDiagnostics(paddlePrevious.diagnostics);
    // Older persisted snapshots could contain a valid original reading that
    // had never received the previous extra Review click.
    const restored=normalized && !paddlePrevious.normalizedDraft && paddlePrevious.result
      ? draftReading(paddlePrevious.result,paddlePrevious.retailerOverride,normalizedDraft?.id)
      : {draft:paddlePrevious.normalizedDraft,error:null};
    setNormalizedDraft(restored.draft);setFormDraft(paddlePrevious.formDraft);
    setLegacyReviewDraft(paddlePrevious.legacyReviewDraft);setRetailerOverride(paddlePrevious.retailerOverride);
    setRequestedFormat(paddlePrevious.retailerOverride);recognitionFormat.current=paddlePrevious.retailerOverride;
    setPaddlePrevious(null);setSaveError(restored.error ? receiptValidationMessage(restored.error,t) : '');setPaddleMessage('');
  }

  async function submit(payload) {
    if (!onConfirm || !canConfirm || locked || confirmed || submissionRef.current || benchmarkRef.current) return;
    const possibleDuplicate = purchases.some(purchase =>
      purchase.date === payload.date && purchase.shop?.trim().toLowerCase() === payload.retailer.toLowerCase() &&
      Math.round(Number(purchase.price) * Number(purchase.qty) * 100) === payload.totalCents &&
      typeof purchase.receiptFingerprint === 'string'
    ) || (operationId !== null && /possible duplicate receipt/i.test(message));
    if (possibleDuplicate && !window.confirm(t('receipts.prepare.duplicate'))) return;
    const id = operationId ?? crypto.randomUUID();
    submissionRef.current = true;
    setOperationId(id);
    setSubmitting(true);
    setSaveError('');
    try {
      await onConfirm(possibleDuplicate ? { ...payload, allowDuplicate: true } : payload, id, receipt => {
        if (['register_receipt_purchase', 'register_reviewed_receipt_purchase'].includes(receipt?.action) && receipt.records?.some(record =>
          record.kind === 'purchase' && record.id === 'receipt:' + id
        )) setSaved(true);
      });
    } catch {
      setSaveError(t('receipts.prepare.saveError'));
    } finally {
      submissionRef.current = false;
      setSubmitting(false);
    }
  }

  async function sharePhoto() {
    if (!confirmed || shareRef.current || !canSharePhoto(photo)) return;
    shareRef.current = true;
    setSharing(true);
    setShareError('');
    try {
      // Invoke native sharing directly from the click, preserving user activation.
      await navigator.share({ files: [photo] });
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setShareError(t('receipts.prepare.shareError'));
      }
    } finally {
      shareRef.current = false;
      setSharing(false);
    }
  }

  function downloadPhoto() {
    if (!confirmed || shareRef.current) return;
    setShareError('');
    let url;
    let link;
    try {
      url = URL.createObjectURL(photo);
      link = document.createElement('a');
      link.href = url;
      link.download = photo.name;
      document.body.appendChild(link);
      link.click();
    } catch {
      setShareError(t('receipts.prepare.downloadError'));
    } finally {
      link?.remove();
      // Give the browser time to consume the URL before releasing it.
      if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  function closeReview() {
    if(submitting || busy || pending || submissionRef.current || shareRef.current) return;
    if((normalizedDraft || legacyReviewDraft) && !window.confirm(t('receipts.prepare.discardReview'))) return;
    close();
  }

  function close() {
    paddleRef.current?.abort();
    if (submitting || busy || submissionRef.current || shareRef.current) return;
    if (pending && !confirmed && !window.confirm(t('receipts.prepare.confirmDiscard'))) return;
    benchmarkRef.current?.abort();
    onClose();
  }

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!normalizedDraft || confirmed) return;
    const heading = dialogRef.current?.querySelector('.receipt-review-form h2');
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  }, [normalizedDraft, confirmed]);

  useEffect(() => {
    if (attempt === 0 && restoredOcr.current) return undefined;
    const controller = new AbortController();
    const finishRecognition=value=>{
      setResult(value);
      if(normalized){
        const outcome=draftReading(value,recognitionFormat.current,recognitionDraftId.current);
        setNormalizedDraft(outcome.draft);
        setFormDraft(null);
        setSaveError(outcome.error ? receiptValidationMessage(outcome.error,latestTranslator.current) : '');
      }
    };
    async function recognizePrimary(){
      try {
        if(paddleReaderCompatible()){
          setPrimaryReader('paddle');
          const available=await paddleReaderAvailable({signal:controller.signal}).catch(()=>false);
          if(controller.signal.aborted)return;
          setPaddleAvailability(available);
          if(available){
            try {
              const value=await readPaddleReceipt(photo,{signal:controller.signal});
              if(controller.signal.aborted)return;
              if(value?.text?.trim()){
                if(needsAlternateReceiptReader(value)){
                  try{
                    const recovered=await recoverAlternateReceiptReader(value, async () => {
                      let diagnosticsReport;
                      const alternate=await recognizeReceipt(photo,{signal:controller.signal,strategy:'adaptive',prepare,
                        onDiagnostics:report=>{diagnosticsReport=report;}});
                      return {...alternate,engine:'tesseract',stage:'tesseract',tesseractDiagnostics:diagnosticsReport};
                    },controller.signal);
                    if(controller.signal.aborted)return;
                    const candidate=recovered.candidate;
                    if(candidate?.tesseractDiagnostics)setDiagnostics(candidate.tesseractDiagnostics);
                    if(recovered.preferred){
                      setPrimaryFallback('quality');setPrimaryReader('tesseract');
                      setPaddleCandidate(value);finishRecognition(candidate);return;
                    }
                    if(candidate)setPaddleCandidate(candidate);
                  }catch{if(controller.signal.aborted)return;}
                }
                finishRecognition(value);return;
              }
            }catch{if(controller.signal.aborted)return;}
          }
        }else setPaddleAvailability(false);
        if(controller.signal.aborted)return;
        setPrimaryFallback(true);setPrimaryReader('tesseract');
        const value=await recognizeReceipt(photo,{signal:controller.signal,strategy:'adaptive',prepare,
          onDiagnostics:report=>{if(!controller.signal.aborted)setDiagnostics(report);}});
        if(!controller.signal.aborted)finishRecognition({...value,engine:'tesseract',stage:'tesseract'});
      }catch(cause){
        if(!controller.signal.aborted){
          const code=['OCR_INIT','OCR_IMAGE','OCR_READ','OCR_EMPTY'].includes(cause?.code)?cause.code:'OCR_UNKNOWN';
          setError(code);
        }
      }
    }
    void recognizePrimary();
    return () => controller.abort();
  }, [photo, attempt, prepare, normalized]);

  // Queue the complete snapshot before the browser paints the edited review.
  useLayoutEffect(() => {
    onSnapshot?.({ result, error, diagnostics, benchmarkReports,
      comparisonAlternatives: comparison?.alternatives ?? null,
      normalizedDraft, retailerOverride, formDraft, legacyReviewDraft, operationId, paddleCandidate, paddleCandidateReview, paddlePrevious, primaryFallback });
  }, [onSnapshot, result, error, diagnostics, benchmarkReports, comparison, normalizedDraft, retailerOverride, formDraft, legacyReviewDraft, operationId, paddleCandidate, paddleCandidateReview, paddlePrevious, primaryFallback]);

  useEffect(() => () => {
    const controller = benchmarkRef.current;
    benchmarkRef.current = null;
    controller?.abort();
  }, [photo]);

  async function benchmark(strategy = 'fast') {
    if (!result || locked || confirmed || operationId !== null || benchmarkRef.current || submissionRef.current) return;
    const controller = new AbortController();
    benchmarkRef.current = controller;
    setBenchmarkRunning(true);
    setBenchmarkStrategy(strategy);
    const reuseBaseline = strategy === 'fast' && diagnostics?.strategy === 'fast';
    setBenchmarkProgress(reuseBaseline ? 1 : 0);
    setBenchmarkMessage('');
    try {
      // Compare three runs of the requested strategy. Only a restored fast
      // scan can serve as the first fast benchmark sample.
      const report = await runReceiptBenchmark(photo, {
        baseline: reuseBaseline ? result : null,
        baselineDiagnostics: reuseBaseline ? diagnostics : null,
        strategy, recognize: (file, options) => recognizeReceipt(file, { ...options, prepare }),
        signal: controller.signal,
        onProgress: count => {
          if (benchmarkRef.current === controller && !controller.signal.aborted) setBenchmarkProgress(count);
        }
      });
      if (benchmarkRef.current === controller && !controller.signal.aborted) {
        setBenchmarkReports(previous => ({ ...previous, [strategy]: report }));
      }
    } catch {
      if (benchmarkRef.current === controller) {
        setBenchmarkMessage(controller.signal.aborted ? t('receipts.benchmark.cancelled') : t('receipts.benchmark.failed'));
      }
    } finally {
      if (benchmarkRef.current === controller) {
        benchmarkRef.current = null;
        setBenchmarkRunning(false);
      }
    }
  }

  async function compareDrafts(compareRegions = false) {
    if (!result || locked || confirmed || operationId !== null || benchmarkRef.current || submissionRef.current) return;
    const controller = new AbortController();
    benchmarkRef.current = controller;
    setComparisonRunning(true);
    setComparisonMessage('');
    try {
      const advanced = await recognizeReceipt(photo, {
        signal: controller.signal, strategy: 'advanced', prepare, collectCandidates: true, compareRegions
      });
      if (benchmarkRef.current !== controller) return;
      if (controller.signal.aborted) {
        setComparisonMessage(t('receipts.compare.cancelled'));
        return;
      }
      if (!advanced.candidates?.length) {
        setComparisonMessage(compareRegions ? t('receipts.compare.noRegions') :
          t('receipts.compare.noVariants'));
        return;
      }
      setComparison(previous => {
        const existing = previous?.photo === photo ? previous.alternatives : result.engine==='paddle-tiny'?[]:[{ mode: 'fast', source: 'initial', result }];
        const alternatives = new Map(existing.map(candidate => [candidate.mode, candidate]));
        for (const candidate of advanced.candidates) alternatives.set(candidate.mode, candidate);
        return { photo, alternatives: [...alternatives.values()] };
      });
    } catch {
      if (benchmarkRef.current === controller) {
        setComparisonMessage(controller.signal.aborted ? t('receipts.compare.cancelled') : t('receipts.compare.failed'));
      }
    } finally {
      if (benchmarkRef.current === controller) {
        benchmarkRef.current = null;
        setComparisonRunning(false);
      }
    }
  }

  function reparseFormat() {
    if(!result || !normalized || locked || confirmed || operationId!==null || pending) return;
    if(formDraft && !window.confirm(t('receipts.review.confirmReplace'))) return;
    const outcome=draftReading(result,requestedFormat,normalizedDraft?.id);
    if(outcome.error){setSaveError(receiptValidationMessage(outcome.error,t));return;}
    setRetailerOverride(requestedFormat);recognitionFormat.current=requestedFormat;
    setNormalizedDraft(outcome.draft);setFormDraft(null);setReviewRevision(value=>value+1);setSaveError('');
  }

  function retake() {
    if(locked || pending || operationId!==null) return;
    if(normalizedDraft && !window.confirm(t('receipts.prepare.retakeReview'))) return;
    onRetake();
  }

  function retry() {
    if(locked || pending || operationId!==null || confirmed) return;
    if((normalizedDraft || legacyReviewDraft) && !window.confirm(t('receipts.review.confirmReplace'))) return;
    recognitionDraftId.current=normalizedDraft?.id ?? recognitionDraftId.current;
    setNormalizedDraft(null);setFormDraft(null);setLegacyReviewDraft(null);
    paddleRef.current?.abort();
    setPaddleCandidate(null);setPaddleCandidateReview({});setPaddlePrevious(null);setPaddleMessage('');
    setComparison(null);
    setComparisonMessage('');
    setDiagnostics(null);
    setBenchmarkReports({});
    setBenchmarkMessage('');
    setError(false);setResult(null);setSaveError('');setPrimaryFallback(false);setPrimaryReader('paddle');setPaddleAvailability(null);
    setAttempt(value => value + 1);
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('receipts.prepare.heading')}
      onKeyDown={event => {
        if (event.key === 'Escape') closeReview();
        if (event.key === 'Tab') {
          const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary')]
            .filter(element => !element.closest('details:not([open])') || (element.tagName === 'SUMMARY' && element.parentElement === element.closest('details:not([open])')));
          const first = buttons[0];
          const last = buttons.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.75)', overflowY: 'auto', padding: 16 }}
    >
      <div className="card" style={{ maxWidth: 480, margin: '0 auto', padding: 16, background: '#fff' }}>
        <h2 ref={headingRef} tabIndex={-1}>{t('receipts.prepare.heading')}</h2>
        <p>{t('receipts.prepare.onePhoto')}</p>
        {!result && !error && <><p role="status">{t('receipts.prepare.recognizing')}</p><p>{t(primaryReader==='paddle'?'receipts.paddle.primaryRunning':'receipts.paddle.fallbackRunning')}</p></>}
        {primaryFallback && result?.engine!=='paddle-tiny' && <p className="notice">{t(primaryFallback==='quality'?'receipts.paddle.qualityFallbackNotice':'receipts.paddle.fallbackNotice')}</p>}
        {result && !confirmed && <p>{t(result.engine==='paddle-tiny'?'receipts.paddle.primaryLabel':'receipts.paddle.tesseractLabel')}</p>}
        {error && (
          <>
            <p role="alert">{t('receipts.prepare.ocrFailed', { code: error })}</p>
            <button type="button" className="secondary" onClick={retry}>{t('receipts.prepare.retry')}</button>
          </>
        )}
        {draftWarning && <p role="status" className="notice">{t('receipts.draft.storageUnavailable')}</p>}
        {draftSaved && !draftWarning && <p className="muted receipt-draft-saved">{t('receipts.draft.savedLocal')}</p>}
        {result && !confirmed && receipt && <p role="status">{t('receipts.diagnostics.receiptSummary', {
          count: formats.formatNumber(receipt.items.length),
          amount: Number.isSafeInteger(receipt.totalCents) ? formats.formatEur(receipt.totalCents / 100) : t('receipts.review.notDetected')
        })}</p>}
        {!normalizedDraft && receipt && !receipt.reconciled && <p className="notice" role="status">{receipt.unresolvedDescriptionCount>0?t('receipts.prepare.unresolvedDescriptions',{count:formats.formatNumber(receipt.unresolvedDescriptionCount)}):t('receipts.prepare.checkAmounts')}</p>}
        {!normalizedDraft && missing.length > 0 && <p className="notice" role="status">{t('receipts.prepare.missingFields', { fields: missing.join(', ') })}</p>}
        {result && !confirmed && <OriginalReceipt photo={photo} t={t}/>}
        {!confirmed && (showReaderOptions || result?.engine==='paddle-tiny' || paddlePrevious || (result && normalized)) && <details className="receipt-ocr-advanced" open={!normalized || (!normalizedDraft && !error) ? true : undefined}>
          <summary>{t('receipts.prepare.readerOptions')}</summary>
          {normalizedDraft && receipt && !receipt.reconciled && <p className="notice">{receipt.unresolvedDescriptionCount>0?t('receipts.prepare.unresolvedDescriptions',{count:formats.formatNumber(receipt.unresolvedDescriptionCount)}):t('receipts.prepare.checkAmounts')}</p>}
          {normalizedDraft && missing.length>0 && <p className="notice">{t('receipts.prepare.missingFields',{fields:missing.join(', ')})}</p>}
          {result && normalized && operationId===null && !pending && <div>
            <label>{t('receipts.review.format')}<select value={requestedFormat} disabled={locked} onChange={event=>setRequestedFormat(event.target.value)}>
              <option value="">{t('receipts.review.automatic')}</option>
              {alphabeticalLabels(supportedReceiptParsers, formats.locale).map(retailer=><option key={retailer} value={retailer}>{retailer}</option>)}
            </select></label>
            <button type="button" className="secondary" disabled={locked}
              onClick={reparseFormat}>{t('receipts.review.reparse')}</button>
          </div>}
        {showReaderOptions && <>
          {showPaddle && paddleReaderCompatible() && (paddleAvailability === false ? <p className="muted">{t('receipts.paddle.unavailable')}</p> : <>
            <button type="button" className="secondary receipt-review-primary" disabled={locked || paddleAvailability!==true || paddleCandidate?.engine==='paddle-tiny'}
              onClick={() => void tryReader('paddle')}>{t('receipts.paddle.try')}</button>
            <small>{t('receipts.paddle.local')}</small>
          </>)}
          {showTesseract && <button type="button" className="secondary receipt-review-primary" disabled={locked||(!retryTesseract&&paddleCandidate?.engine==='tesseract')} onClick={()=>void tryReader('tesseract', retryTesseract)}>{t(retryTesseract?'receipts.paddle.retryTesseract':'receipts.paddle.tryTesseract')}</button>}
          {showTesseract && result.alternatives?.some(entry=>entry.text!==result.text) && <button type="button" className="secondary" disabled={locked} onClick={previewPrimaryAlternatives}>{t('receipts.paddle.comparePrimary')}</button>}
          {paddleRunning && <div className="notice" role="status">{t(alternateReader==='tesseract'?'receipts.paddle.tesseractRunning':'receipts.paddle.running')}
            <button type="button" className="secondary" onClick={()=>paddleRef.current?.abort()}>{t('common.actions.cancel')}</button>
          </div>}
          {paddleMessage && <p role="status">{paddleMessage.startsWith('receipts.')?t(paddleMessage):paddleMessage}</p>}
          {paddleParsed && <section className="card" aria-label={t(paddleCandidate.engine==='tesseract'?'receipts.paddle.tesseractPreview':'receipts.paddle.preview')}>
            <h3>{t(paddleCandidate.engine==='tesseract'?'receipts.paddle.tesseractPreview':'receipts.paddle.preview')}</h3>
            <p>{t('receipts.diagnostics.receiptSummary',{count:formats.formatNumber(paddleParsed.items.length),
              amount:Number.isSafeInteger(paddleParsed.totalCents)?formats.formatEur(paddleParsed.totalCents/100):t('receipts.review.notDetected')})}</p>
            <p>{paddleParsed.retailer??t('receipts.review.notDetected')} · {paddleParsed.date?formats.formatDate(paddleParsed.date):t('receipts.review.notDetected')}</p>
            <p>{t(paddleParsed.reconciled?'receipts.paddle.reconciled':'receipts.prepare.checkAmounts')}</p>
            <ul>{paddleParsed.items.map((item,index)=><li key={index}>{item.description} · {formats.formatEur(item.amountCents/100)}</li>)}</ul>
            {paddleCandidate.alternatives?.some(entry=>entry.text!==paddleCandidate.text) && <details>
              <summary>{t('receipts.paddle.compareReadings')}</summary>
              <p>{t('receipts.paddle.compareWarning')}</p>
              {paddleCandidate.alternatives.filter(entry=>entry.text!==paddleCandidate.text).map(entry=>{
                const candidateReceipt=parseReceiptOcr(entry, normalized ? { retailerOverride: retailerOverride || null } : undefined);
                return <section key={entry.stage} className="card">
                  <h4>{entry.stage}</h4>
                  <p>{t('receipts.diagnostics.receiptSummary',{count:formats.formatNumber(candidateReceipt.items.length),amount:Number.isSafeInteger(candidateReceipt.totalCents)?formats.formatEur(candidateReceipt.totalCents/100):t('receipts.review.notDetected')})}</p>
                  <p>{t(candidateReceipt.reconciled?'receipts.paddle.reconciled':'receipts.prepare.checkAmounts')}</p>
                  <ul>{candidateReceipt.items.map((item,index)=><li key={index}>{item.description} · {formats.formatEur(item.amountCents/100)}</li>)}</ul>
                  <button type="button" className="secondary" disabled={locked||!candidateReceipt.items.length} onClick={()=>previewPaddleAlternative(entry)}>{t('receipts.paddle.previewReading',{stage:entry.stage})}</button>
                </section>;
              })}
            </details>}
            <PaddleDiagnostics candidate={paddleCandidate} t={t}/>
            <p>{t('receipts.paddle.keepHint')}</p>
            <button type="button" className="primary" disabled={locked||!paddleParsed.items.length} onClick={selectPaddle}>{t('receipts.paddle.use')}</button>
            <button type="button" className="secondary" disabled={locked} onClick={()=>{setPaddleCandidate(null);setPaddleCandidateReview({});}}>{t('receipts.paddle.keep')}</button>
          </section>}
        </>}
        {!confirmed && (result?.engine==='paddle-tiny'||paddlePrevious) && <div className="notice">
          {paddlePrevious && <p>{t('receipts.paddle.selectedReading')}</p>}
          {result?.engine==='paddle-tiny' && <PaddleDiagnostics candidate={result} t={t}/>}
          {paddlePrevious && <button type="button" className="secondary" disabled={locked||operationId!==null}
            onClick={restorePaddleOriginal}>{t('receipts.paddle.restore')}</button>}
        </div>}
        </details>}
        {confirmed ? (
          <>
            <p role="status">{t('receipts.prepare.saved')}</p>
            {canSharePhoto(photo) && <button type="button" className="primary" disabled={sharing} onClick={() => void sharePhoto()}>{t('receipts.prepare.share')}</button>}
            <button type="button" className="secondary" disabled={sharing} onClick={downloadPhoto}>{t('receipts.prepare.download')}</button>
            {shareError && <p role="alert">{shareError}</p>}
          </>
        ) : (
          <>
            {normalized && normalizedDraft && <NormalizedPurchaseForm key={`${result?.engine??'original'}:${result?.stage??'initial'}:${reviewRevision}`} compactReceipt t={t} formats={formats}
              data={purchaseData} initialDraft={normalizedDraft} resumeDraft={formDraft} onDraftChange={setFormDraft}
              onCancel={closeReview}
              onSubmit={async request => {
                if (!canConfirm || locked || !onNormalizedPurchase) throw new Error(t('receipts.prepare.noSync'));
                const accepted = await onNormalizedPurchase(request);
                if (accepted !== true) throw new Error(t('receipts.prepare.saveUnconfirmed'));
                setSaved(true);
              }}/>}
            {result && !normalized && <ReceiptReview key={`${result?.engine??'original'}:${result?.stage??'initial'}`} t={t} formats={formats}
              receipt={receipt} ocrResult={result} resumeDraft={legacyReviewDraft} onDraftChange={setLegacyReviewDraft} ocrAlternatives={comparison?.photo === photo ? comparison.alternatives : []} canReparse={operationId === null} catalog={catalog} locations={locations} purchaseData={purchaseData}
              onConfirm={onConfirm ? submit : undefined} canConfirm={canConfirm} locked={locked}
            />}
            {operationId === null ? <p>{t('receipts.prepare.noneSaved')}</p> :
              <p role="status">{locked ? t('receipts.prepare.saving') : t('receipts.prepare.unconfirmed')}</p>}
            {result && !(normalized ? onNormalizedPurchase : onConfirm) && <p>{t('receipts.prepare.cloudRequired')}</p>}
            {saveError && <p role="alert">{saveError}</p>}
            {message && operationId !== null && <p className="notice">{message}</p>}
            {pending && syncControls?.(() => {
              setOperationId(null);
              setSaveError('');
            })}
            {pending && onRetry && <button type="button" className="secondary" disabled={busy || submitting} onClick={() => void onRetry()}>{t('receipts.prepare.sync')}</button>}
            <button type="button" className="secondary" disabled={locked || operationId !== null} onClick={retake}>{t('receipts.prepare.retake')}</button>
          </>
        )}
        {!confirmed && (diagnostics || result) && <details className="receipt-ocr-advanced">
          <summary>{t('receipts.prepare.advancedTools')}</summary>
        {diagnostics && !confirmed && (
          <ReceiptOcrDiagnostics t={t} formats={formats} report={diagnostics} receipt={receipt} result={result}/>
        )}
        {result && !confirmed && operationId === null && (
          <section className="notice" aria-label={t('receipts.benchmark.heading')}>
            <h3>{t('receipts.benchmark.heading')}</h3>
            <p>{t('receipts.benchmark.description')}</p>
            {benchmarkRunning ? (
              <>
                <p role="status">{t('receipts.benchmark.progress', { strategy: benchmarkStrategy === 'fast' ? t('receipts.benchmark.fastShort') : t('receipts.benchmark.advancedShort'), count: formats.formatNumber(benchmarkProgress) })}</p>
                <button type="button" className="secondary" onClick={() => benchmarkRef.current?.abort()}>{t('receipts.benchmark.cancel')}</button>
              </>
            ) : (
              <>
                <button type="button" className="secondary" disabled={locked} onClick={() => void benchmark()}>{t('receipts.benchmark.startFast')}</button>
                <button type="button" className="secondary" disabled={locked} onClick={() => void benchmark('advanced')}>{t('receipts.benchmark.startAdvanced')}</button>
              </>
            )}
            {benchmarkMessage && <p role="status">{benchmarkMessage}</p>}
            {Object.entries(benchmarkReports).map(([strategy, report]) => (
              <ReceiptOcrBenchmarkReport t={t} formats={formats} key={strategy} strategy={strategy} report={report}/>
            ))}
          </section>
        )}
        {result && !confirmed && operationId === null && (
          <section aria-label={t('receipts.compare.heading')}>
            {comparisonRunning ? (
              <>
                <p role="status">{t('receipts.compare.running')}</p>
                <button type="button" className="secondary" onClick={() => benchmarkRef.current?.abort()}>{t('receipts.compare.cancel')}</button>
              </>
            ) : (
              <>
                <button type="button" className="secondary" disabled={locked} onClick={() => void compareDrafts()}>{t('receipts.compare.start')}</button>
                <button type="button" className="secondary" disabled={locked} onClick={() => void compareDrafts(true)}>{t('receipts.compare.regions')}</button>
              </>
            )}
            {comparisonMessage && <p role="status">{comparisonMessage}</p>}
          </section>
        )}
        </details>}
        <button type="button" className="secondary" disabled={submitting || busy || sharing} onClick={close}>{t('receipts.prepare.discard')}</button>
      </div>
    </div>
  );
}
