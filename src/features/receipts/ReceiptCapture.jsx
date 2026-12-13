import { useEffect, useRef, useState } from 'react';
import {
  captureReceiptPhoto,
  openReceiptCamera,
  stopReceiptCamera
} from '../../services/receipts/cameraService.js';
import { inspectReceiptPhoto } from '../../services/receipts/photoQuality.js';

const MAX_BYTES = 48 * 1024 * 1024;

function releaseSession(session) {
  if (!session || !session.active) return;
  session.active = false;
  if (session.stream) stopReceiptCamera(session.stream);
  if (session.video.srcObject === session.stream) {
    session.video.srcObject = null;
  }
}

const QUALITY_MESSAGES = {
  dark: 'Das Foto ist möglicherweise zu dunkel.',
  lowContrast: 'Der Kontrast ist möglicherweise zu gering.',
  lowDetail: 'Das Foto enthält möglicherweise zu wenig scharfe Details.',
  lowResolution: 'Die Fotoauflösung ist möglicherweise zu gering.'
};

function ReceiptPreview({ photo, onRemove, onRetake, disabled }) {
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
    <div className="card">
      <img
        ref={imageRef}
        alt="Kassenbon Foto"
        style={{ width: '100%', maxHeight: 360, objectFit: 'contain' }}
      />
      {warnings.length > 0 && (
        <div className="notice" role="status">
          <strong>Fotoqualität prüfen</strong>
          <ul>{warnings.map(warning => <li key={warning}>{QUALITY_MESSAGES[warning]}</li>)}</ul>
          <p>Du kannst das Foto trotzdem übernehmen oder ein neues aufnehmen.</p>
        </div>
      )}
      <button type="button" className="secondary" disabled={disabled} onClick={onRemove}>
        Foto entfernen
      </button>
      <button type="button" className="secondary" disabled={disabled} onClick={onRetake}>
        Foto wiederholen
      </button>
    </div>
  );
}

export function ReceiptCapture({ onComplete, onClose }) {
  const videoRef = useRef(null);
  const sessionRef = useRef(null);
  const nextPhotoRef = useRef(1);
  const finishedRef = useRef(false);
  const closeRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('opening');
  const [photo, setPhoto] = useState(null);
  const [capturing, setCapturing] = useState(false);
  const [retaking, setRetaking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => previousFocus?.focus?.();
  }, []);

  useEffect(() => {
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
          ? 'Kamerazugriff verweigert. Bitte erlaube den Zugriff in den Browsereinstellungen.'
          : 'Kamera nicht verfügbar. Bitte prüfe die Kamera und eine sichere HTTPS-Verbindung.');
      }
    }

    void start();
    return () => releaseSession(session);
  }, [attempt]);

  function markReady() {
    const session = sessionRef.current;
    if (session?.active && session.stream && session.video.videoWidth > 0 && session.video.videoHeight > 0) {
      setStatus('ready');
    }
  }

  function retry() {
    setError('');
    setStatus('opening');
    setAttempt(value => value + 1);
  }

  async function takePhoto() {
    const session = sessionRef.current;
    if (!session?.active || session.capturing || status !== 'ready' || (photo && !retaking)) return;
    session.capturing = true;
    setCapturing(true);
    setError('');
    try {
      const captured = await captureReceiptPhoto(session.video, `receipt-${nextPhotoRef.current}.jpg`);
      if (!session.active) return;
      if (captured.size > MAX_BYTES) {
        setError('Das Foto ist zu groß. Bitte verwende eine niedrigere Kameraauflösung.');
        return;
      }
      nextPhotoRef.current += 1;
      setPhoto(captured);
      setRetaking(false);
    } catch {
      if (session.active) setError('Foto konnte nicht aufgenommen werden. Bitte versuche es erneut.');
    } finally {
      session.capturing = false;
      if (session.active) setCapturing(false);
    }
  }

  function close() {
    if (finishedRef.current) return;
    finishedRef.current = true;
    releaseSession(sessionRef.current);
    onClose();
  }

  function complete() {
    if (finishedRef.current || !photo || retaking || sessionRef.current?.capturing) return;
    finishedRef.current = true;
    releaseSession(sessionRef.current);
    onComplete(photo);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kassenbon scannen"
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
        <h2>Kassenbon scannen</h2>
        <button ref={closeRef} type="button" className="secondary" onClick={close}>Abbrechen</button>
        <p>Halte den Kassenbon möglichst formatfüllend und gerade vor die Kamera. Alle Ränder müssen sichtbar sein. Vermeide Schatten und warte, bis die Schrift scharf ist.</p>
        <div style={{ position: 'relative' }}>
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            onLoadedData={markReady}
            onCanPlay={markReady}
            style={{ display: 'block', width: '100%', maxHeight: 420, background: '#000', objectFit: 'contain' }}
          />
          {status === 'ready' && (!photo || retaking) && (
            <div aria-hidden="true" style={{
              position: 'absolute', inset: '5% 12%', border: '2px dashed white',
              boxShadow: '0 0 0 1px #333', borderRadius: 8, pointerEvents: 'none'
            }}/>
          )}
        </div>
        {status === 'opening' && <p role="status">Kamera wird geöffnet…</p>}
        {error && <p role="alert" className="notice">{error}</p>}
        {status === 'error' && <button type="button" className="secondary" onClick={retry}>Kamera erneut öffnen</button>}
        <button type="button" className="primary" disabled={status !== 'ready' || capturing || (photo && !retaking)} onClick={takePhoto}>
          {capturing ? 'Foto wird aufgenommen…' : retaking ? 'Ersatzfoto aufnehmen' : 'Foto aufnehmen'}
        </button>
        {retaking && <button type="button" className="secondary" disabled={capturing} onClick={() => setRetaking(false)}>Wiederholung abbrechen</button>}
        {photo && (
          <ReceiptPreview
            key={photo.name}
            photo={photo}
            disabled={capturing || retaking}
            onRetake={() => setRetaking(true)}
            onRemove={() => setPhoto(null)}
          />
        )}
        <button type="button" className="primary" disabled={!photo || capturing || retaking} onClick={complete}>Foto übernehmen</button>
      </div>
    </div>
  );
}
