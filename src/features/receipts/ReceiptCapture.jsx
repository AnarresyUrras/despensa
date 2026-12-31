import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  captureReceiptPhoto,
  openReceiptCamera,
  stopReceiptCamera
} from '../../services/receipts/cameraService.js';
import { inspectReceiptPhoto } from '../../services/receipts/photoQuality.js';

import './receiptCapture.css';
import { MAX_RECEIPT_PHOTO_BYTES, validateReceiptGalleryPhoto } from '../../services/receipts/receiptGallery.js';

const GALLERY_MESSAGES = {
  FORMAT: 'receipts.gallery.format',
  SIZE: 'receipts.gallery.size',
  DIMENSIONS: 'receipts.gallery.dimensions',
  DECODE: 'receipts.gallery.decode'
};

function releaseSession(session) {
  if (!session || !session.active) return;
  session.active = false;
  if (session.stream) stopReceiptCamera(session.stream);
  if (session.video.srcObject === session.stream) {
    session.video.srcObject = null;
  }
}

const QUALITY_MESSAGES = {
  dark: 'receipts.quality.dark',
  lowContrast: 'receipts.quality.lowContrast',
  lowDetail: 'receipts.quality.lowDetail',
  lowResolution: 'receipts.quality.lowResolution'
};

function ReceiptPreview({ photo, onRemove, onRetake, onApply, disabled, t, headingRef }) {
  const imageRef = useRef(null);
  const [warnings, setWarnings] = useState([]);

  useEffect(() => {
    let active = true;
    void inspectReceiptPhoto(photo).then(result => {
      if (active && result !== null) setWarnings(result);
    }).catch(() => {
      // A failed optional quality check must not interrupt capture.
    });
    return () => { active = false; };
  }, [photo]);

  useEffect(() => {
    const image = imageRef.current;
    const url = URL.createObjectURL(photo);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  return (
    <div className="receipt-capture-preview">
      <h3 ref={headingRef} tabIndex={-1}>{t('receipts.capture.captured')}</h3>
      <img
        ref={imageRef}
        alt={t('receipts.capture.photoAlt')}
        style={{ display: 'block', width: '100%', maxHeight: 'min(36dvh, 280px)', objectFit: 'contain' }}
      />
      <div className="receipt-capture-actions">
        <button type="button" className="primary" disabled={disabled} onClick={onApply}>{t('receipts.capture.apply')}</button>
        <button type="button" className="secondary" disabled={disabled} onClick={onRetake}>{t('receipts.capture.retake')}</button>
        <button type="button" className="secondary" disabled={disabled} onClick={onRemove}>{t('receipts.capture.remove')}</button>
      </div>
      {warnings.length > 0 && (
        <div className="notice" role="status">
          <strong>{t('receipts.quality.heading')}</strong>
          <ul>{warnings.map(warning => <li key={warning}>{QUALITY_MESSAGES[warning] ? t(QUALITY_MESSAGES[warning]) : null}</li>)}</ul>
          <p>{t('receipts.quality.hint')}</p>
        </div>
      )}
    </div>
  );
}

export function ReceiptCapture({ onComplete, onClose, onInvoice, initialPhoto = null, onPhotoChange, draftWarning = false, draftSaved = false, t: translator }) {
  const { t } = useAppLocale(translator);
  const videoRef = useRef(null);
  const sessionRef = useRef(null);
  const nextPhotoRef = useRef(1);
  const finishedRef = useRef(false);
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const previewHeadingRef = useRef(null);
  const cancelRetakeRef = useRef(null);
  const galleryRef = useRef(null);
  const invoiceRef = useRef(null);
  const importRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('opening');
  const [photo, setPhoto] = useState(initialPhoto);
  const [capturing, setCapturing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [galleryError, setGalleryError] = useState('');
  const [previewVersion, setPreviewVersion] = useState(0);
  const busy = capturing || importing;
  const [retaking, setRetaking] = useState(false);
  const [error, setError] = useState('');
  const cameraOpen = !photo || retaking;

  useLayoutEffect(() => {
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => {
      importRef.current = null;
      previousFocus?.focus?.();
    };
  }, []);

  useEffect(() => {
    if (!cameraOpen) return undefined;
    const video = videoRef.current;
    const session = { active: true, stream: null, video, capturing: false };
    sessionRef.current = session;

    async function start() {
      try {
        const stream = await openReceiptCamera();
        if (!session.active) {
          stopReceiptCamera(stream);
          return;
        }
        session.stream = stream;
        video.srcObject = stream;
        await video.play();
        if (session.active && video.videoWidth > 0 && video.videoHeight > 0) {
          setStatus('ready');
        }
      } catch (cause) {
        if (!session.active) return;
        releaseSession(session);
        setStatus('error');
        setError(cause?.name === 'NotAllowedError'
          ? 'receipts.capture.denied'
          : 'receipts.capture.unavailable');
      }
    }

    void start();
    return () => releaseSession(session);
  }, [attempt, cameraOpen]);

  useLayoutEffect(() => {
    if (!cameraOpen) {
      // The confirmation replaces the camera in the same position; don't
      // leave keyboard focus or the scroll position below the new preview.
      if (dialogRef.current) dialogRef.current.scrollTop = 0;
      previewHeadingRef.current?.focus({ preventScroll: true });
    } else if (retaking) {
      cancelRetakeRef.current?.focus({ preventScroll: true });
    } else {
      closeRef.current?.focus({ preventScroll: true });
    }
  }, [cameraOpen, retaking, previewVersion]);

  function markReady() {
    const session = sessionRef.current;
    if (session?.active && session.stream && session.video.videoWidth > 0 && session.video.videoHeight > 0) {
      setStatus('ready');
    }
  }

  function retry() {
    if (importRef.current) return;
    setError('');
    setStatus('opening');
    setAttempt(value => value + 1);
  }

  async function takePhoto() {
    const session = sessionRef.current;
    if (!session?.active || session.capturing || importRef.current || status !== 'ready' || (photo && !retaking)) return;
    session.capturing = true;
    setCapturing(true);
    setError('');
    try {
      const captured = await captureReceiptPhoto(session.video, `receipt-${nextPhotoRef.current}.jpg`);
      if (!session.active) return;
      if (captured.size > MAX_RECEIPT_PHOTO_BYTES) {
        setError('receipts.capture.tooLarge');
        return;
      }
      nextPhotoRef.current += 1;
      // The encoded File is independent of the camera; release it now rather
      // than at confirmation. Late/failed encodings never replace the photo.
      releaseSession(session);
      setPhoto(captured);
      onPhotoChange?.(captured);
      setPreviewVersion(value => value + 1);
      setGalleryError('');
      setRetaking(false);
    } catch {
      if (session.active) setError('receipts.capture.failed');
    } finally {
      session.capturing = false;
      if (!finishedRef.current && sessionRef.current === session) setCapturing(false);
    }
  }

  async function importPhoto(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Reset so choosing the exact same file again still raises change.
    input.value = '';
    if (!file || finishedRef.current || importRef.current || sessionRef.current?.capturing) return;
    const request = {};
    importRef.current = request;
    setImporting(true);
    setGalleryError('');
    try {
      const original = await validateReceiptGalleryPhoto(file);
      if (importRef.current !== request || finishedRef.current) return;
      releaseSession(sessionRef.current);
      setError('');
      setPhoto(original);
      onPhotoChange?.(original);
      setPreviewVersion(value => value + 1);
      setRetaking(false);
    } catch (cause) {
      if (importRef.current === request) {
        setGalleryError(GALLERY_MESSAGES[cause?.code] ?? 'receipts.gallery.failed');
      }
    } finally {
      if (importRef.current === request) {
        importRef.current = null;
        setImporting(false);
      }
    }
  }

  function retake() {
    if (busy) return;
    setError('');
    setGalleryError('');
    setStatus('opening');
    setRetaking(true);
  }

  function cancelRetake() {
    if (busy) return;
    releaseSession(sessionRef.current);
    setError('');
    setGalleryError('');
    setRetaking(false);
  }

  function removePhoto() {
    if (busy) return;
    setStatus('opening');
    setError('');
    setGalleryError('');
    setPhoto(null);
    onPhotoChange?.(null);
  }

  function close() {
    if (finishedRef.current) return;
    finishedRef.current = true;
    importRef.current = null;
    releaseSession(sessionRef.current);
    onClose();
  }

  function complete() {
    if (finishedRef.current || !photo || retaking || importRef.current || sessionRef.current?.capturing) return;
    finishedRef.current = true;
    releaseSession(sessionRef.current);
    onComplete(photo);
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('receipts.capture.heading')}
      onKeyDown={event => {
        if (event.key === 'Escape') close();
        if (event.key === 'Tab') {
          const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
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
        <h2>{t('receipts.capture.heading')}</h2>
        <div className="receipt-capture-actions">
          <button ref={closeRef} type="button" className="secondary" onClick={close}>{t('common.actions.cancel')}</button>
          <input ref={galleryRef} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png"
            aria-label={t('receipts.gallery.label')} hidden onChange={event => void importPhoto(event)} />
          <button type="button" className="secondary" disabled={busy} onClick={() => galleryRef.current?.click()}>
            {t('receipts.gallery.open')}
          </button>
          {onInvoice && <>
            <input ref={invoiceRef} type="file" accept="application/pdf,.pdf" aria-label={t('receipts.invoice.open')} hidden onChange={event=>{
              const file=event.currentTarget.files?.[0];event.currentTarget.value='';
              if(!file || busy || finishedRef.current)return;
              finishedRef.current=true;releaseSession(sessionRef.current);onInvoice(file);
            }}/>
            <button type="button" className="secondary" disabled={busy} onClick={()=>invoiceRef.current?.click()}>{t('receipts.invoice.open')}</button>
          </>}
        </div>
        {importing && <p role="status">{t('receipts.gallery.checking')}</p>}
        {galleryError && <p role="alert" className="notice">{t(galleryError)}</p>}
        {draftWarning && <p role="status" className="notice">{t('receipts.draft.storageUnavailable')}</p>}
        {draftSaved && !draftWarning && <p className="muted receipt-draft-saved">{t('receipts.draft.savedLocal')}</p>}
        {cameraOpen ? <>
          <p>{t('receipts.capture.hint')}</p>
          <div style={{ position: 'relative' }}>
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              onLoadedData={markReady}
              onCanPlay={markReady}
              style={{ display: 'block', width: '100%', maxHeight: 'min(44dvh, 420px)', background: '#000', objectFit: 'contain' }}
            />
            {status === 'ready' && (
              <div aria-hidden="true" style={{
                position: 'absolute', inset: '5% 12%', border: '2px dashed white',
                boxShadow: '0 0 0 1px #333', borderRadius: 8, pointerEvents: 'none'
              }}/>
            )}
          </div>
          {status === 'opening' && <p role="status">{t('receipts.capture.opening')}</p>}
          {error && <p role="alert" className="notice">{t(error)}</p>}
          <div className="receipt-capture-actions">
            {status === 'error' && <button type="button" className="secondary" disabled={busy} onClick={retry}>{t('receipts.capture.retry')}</button>}
            <button type="button" className="primary" disabled={status !== 'ready' || busy} onClick={takePhoto}>
              {capturing ? t('receipts.capture.taking') : retaking ? t('receipts.capture.takeReplacement') : t('receipts.capture.take')}
            </button>
            {retaking && <button ref={cancelRetakeRef} type="button" className="secondary" disabled={busy} onClick={cancelRetake}>{t('receipts.capture.cancelRetake')}</button>}
          </div>
          <button type="button" className="primary" disabled>{t('receipts.capture.apply')}</button>
        </> : (
          <ReceiptPreview
            key={previewVersion}
            photo={photo}
            t={t}
            disabled={busy}
            headingRef={previewHeadingRef}
            onRetake={retake}
            onRemove={removePhoto}
            onApply={complete}
          />
        )}
      </div>
    </div>
  );
}
