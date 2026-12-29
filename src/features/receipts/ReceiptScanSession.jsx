import { useAppLocale } from '../../i18n/appLocale.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ReceiptCapture } from './ReceiptCapture.jsx';
import { ReceiptPreparation } from './ReceiptPreparation.jsx';
import { readReceiptDraft, writeReceiptDraft, clearReceiptDraft } from '../../services/receipts/receiptDraftStore.js';

export function ReceiptScanSession({ draftScope = null, ...props }) {
  const { t } = useAppLocale(props.t);
  const [loaded, setLoaded] = useState(() => draftScope ? null : {});
  const [loadWarning, setLoadWarning] = useState(false);
  useEffect(() => {
    if (!draftScope) return undefined;
    let active = true;
    readReceiptDraft(draftScope).then(draft => {
      if (active) setLoaded(draft ?? {});
    }).catch(() => {
      if (active) { setLoadWarning(true); setLoaded({}); }
    });
    return () => { active = false; };
  }, [draftScope]);
  if (loaded === null) return <div role="dialog" aria-modal="true" aria-label={t('receipts.capture.heading')} className="card">
    <p role="status">{t('receipts.draft.restoring')}</p>
    <button type="button" className="secondary" onClick={() => {
      // Cancel while restoring must discard the queued scoped draft too.
      if (draftScope) void clearReceiptDraft(draftScope).catch(() => {});
      props.onClose();
    }}>{t('common.actions.cancel')}</button>
  </div>;
  return <ReceiptSessionContent {...props} initial={loaded} draftScope={draftScope} loadWarning={loadWarning}/>;
}

function ReceiptSessionContent({ initial, draftScope, loadWarning, onClose, catalog = [], locations = [], purchases = [], purchaseData, onConfirm, canConfirm, pending, busy, message, onRetry, syncControls, onNormalizedPurchase, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const [photo, setPhoto] = useState(initial.phase === 'preparing' ? initial.photo : null);
  const [capturePhoto, setCapturePhoto] = useState(initial.phase === 'capture' ? initial.photo : null);
  const [snapshot, setSnapshot] = useState(initial.snapshot ?? {});
  const [draftWarning, setDraftWarning] = useState(loadWarning);
  const [draftSaved, setDraftSaved] = useState(Boolean(initial.photo));
  const saveVersion = useRef(0);
  const draft = useRef(initial);
  const closed = useRef(false);

  const persist = useCallback(patch => {
    if (!draftScope || closed.current) return;
    draft.current = { ...draft.current, ...patch };
    const version = ++saveVersion.current;
    const containsPhoto = Boolean(draft.current.photo);
    const task = containsPhoto ? writeReceiptDraft(draftScope, draft.current) : clearReceiptDraft(draftScope);
    setDraftSaved(false);
    void task.then(() => {
      if (!closed.current && version === saveVersion.current) {
        setDraftSaved(containsPhoto);
        setDraftWarning(false);
      }
    }).catch(() => {
      if (!closed.current && version === saveVersion.current) setDraftWarning(true);
    });
  }, [draftScope]);

  const saveSnapshot = useCallback(next => persist({ snapshot: next }), [persist]);

  // Edits are queued synchronously in layout effects, with no debounce to
  // flush. Retry a failed save when the app is about to be suspended.
  useEffect(() => {
    if (!draftScope || !draftWarning) return undefined;
    const retry = () => {
      if (draft.current.photo) persist({});
    };
    const hidden = () => { if (document.visibilityState === 'hidden') retry(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', retry);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', retry);
    };
  }, [draftScope, draftWarning, persist]);

  function updateCapture(file) {
    setCapturePhoto(file);
    setSnapshot({});
    persist({ photo: file, phase: 'capture', snapshot: {} });
  }

  function complete(file) {
    setSnapshot({});
    persist({ photo: file, phase: 'preparing', snapshot: {} });
    setPhoto(file);
  }

  function discard() {
    closed.current = true;
    if (draftScope) void clearReceiptDraft(draftScope).catch(() => {});
    onClose();
  }

  function retake() {
    updateCapture(null);
    setPhoto(null);
  }

  if (photo === null) {
    return <ReceiptCapture t={t} initialPhoto={capturePhoto} draftWarning={draftWarning} draftSaved={draftSaved}
      onPhotoChange={updateCapture} onComplete={complete} onClose={discard} />;
  }

  // Keep the original File available for recognition and later sharing.
  return <ReceiptPreparation t={t} formats={formats}
    photo={photo} initialSnapshot={snapshot} onSnapshot={draftScope ? saveSnapshot : undefined} draftWarning={draftWarning} draftSaved={draftSaved}
    catalog={catalog} locations={locations} purchases={purchases} purchaseData={purchaseData}
    onNormalizedPurchase={onNormalizedPurchase} onConfirm={onConfirm} canConfirm={canConfirm} pending={pending} busy={busy}
    message={message} onRetry={onRetry} syncControls={syncControls}
    onRetake={retake} onClose={discard}
  />;
}
