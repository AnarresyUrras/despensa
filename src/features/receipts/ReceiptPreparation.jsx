import { useEffect, useRef, useState } from 'react';
import { recognizeReceipt } from '../../services/receipts/ocrService.js';
import { runReceiptBenchmark } from '../../services/receipts/receiptOcrBenchmark.js';
import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';
import { ReceiptReview } from './ReceiptReview.jsx';

function canSharePhoto(photo) {
  try {
    return typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' && navigator.canShare({ files: [photo] });
  } catch {
    return false;
  }
}

export function ReceiptPreparation({
  photo, onRetake, onClose, catalog = [], locations = [], purchases = [],
  onConfirm, canConfirm = true, pending = false, busy = false, message = '', onRetry, syncControls
}) {
  const closeRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(false);
  const [diagnostics, setDiagnostics] = useState(null);
  const benchmarkRef = useRef(null);
  const [benchmarkRunning, setBenchmarkRunning] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState(0);
  const [benchmarkReports, setBenchmarkReports] = useState({});
  const [benchmarkStrategy, setBenchmarkStrategy] = useState('fast');
  const [benchmarkMessage, setBenchmarkMessage] = useState('');
  const [operationId, setOperationId] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const submissionRef = useRef(false);
  const shareRef = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState('');
  const confirmed = saved || (operationId !== null && purchases.some(purchase =>
    purchase.id === 'receipt:' + operationId && typeof purchase.receiptFingerprint === 'string'
  ));
  const locked = submitting || pending || busy || benchmarkRunning;

  async function submit(payload) {
    if (!onConfirm || !canConfirm || locked || confirmed || submissionRef.current || benchmarkRef.current) return;
    const possibleDuplicate = purchases.some(purchase =>
      purchase.date === payload.date && purchase.shop?.trim().toLowerCase() === payload.retailer.toLowerCase() &&
      Math.round(Number(purchase.price) * Number(purchase.qty) * 100) === payload.totalCents &&
      typeof purchase.receiptFingerprint === 'string'
    ) || (operationId !== null && /possible duplicate receipt/i.test(message));
    if (possibleDuplicate && !window.confirm('Möglicherweise wurde dieser Kassenbon bereits erfasst. Wirklich als separaten Einkauf speichern?')) return;
    const id = operationId ?? crypto.randomUUID();
    submissionRef.current = true;
    setOperationId(id);
    setSubmitting(true);
    setSaveError('');
    try {
      await onConfirm(possibleDuplicate ? { ...payload, allowDuplicate: true } : payload, id, receipt => {
        if (receipt?.action === 'register_receipt_purchase' && receipt.records?.some(record =>
          record.kind === 'purchase' && record.id === 'receipt:' + id
        )) setSaved(true);
      });
    } catch {
      setSaveError('Speicherung nicht bestätigt. Bitte Synchronisierung prüfen.');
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
        setShareError('Foto konnte nicht geteilt werden. Bitte erneut versuchen oder herunterladen.');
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
      setShareError('Foto konnte nicht heruntergeladen werden. Bitte erneut versuchen.');
    } finally {
      link?.remove();
      // Give the browser time to consume the URL before releasing it.
      if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  function close() {
    if (submitting || busy || submissionRef.current || shareRef.current) return;
    if (pending && !confirmed && !window.confirm('Der Einkauf ist noch nicht bestätigt und kann später synchronisiert werden. Foto trotzdem verwerfen?')) return;
    benchmarkRef.current?.abort();
    onClose();
  }

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    recognizeReceipt(photo, {
      signal: controller.signal, strategy: 'fast',
      onDiagnostics: report => { if (!controller.signal.aborted) setDiagnostics(report); }
    }).then(value => {
      if (!controller.signal.aborted) setResult(value);
    }).catch(cause => {
      if (!controller.signal.aborted) {
        const code = ['OCR_INIT', 'OCR_IMAGE', 'OCR_READ', 'OCR_EMPTY'].includes(cause?.code) ? cause.code : 'OCR_UNKNOWN';
        setError(code);
      }
    });
    return () => controller.abort();
  }, [photo, attempt]);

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
    setBenchmarkProgress(strategy === 'fast' ? 1 : 0);
    setBenchmarkMessage('');
    try {
      // Fast repeats reuse the initial draft. Advanced comparisons measure
      // three independent attempts, even if the first one fails.
      const report = await runReceiptBenchmark(photo, {
        baseline: strategy === 'fast' ? result : null,
        baselineDiagnostics: strategy === 'fast' ? diagnostics : null,
        strategy, recognize: recognizeReceipt,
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
        setBenchmarkMessage(controller.signal.aborted ? 'Benchmark abgebrochen.' : 'Benchmark fehlgeschlagen.');
      }
    } finally {
      if (benchmarkRef.current === controller) {
        benchmarkRef.current = null;
        setBenchmarkRunning(false);
      }
    }
  }

  function retry() {
    setDiagnostics(null);
    setBenchmarkReports({});
    setBenchmarkMessage('');
    setError(false);
    setAttempt(value => value + 1);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kassenbon vorbereitet"
      onKeyDown={event => {
        if (event.key === 'Escape') close();
        if (event.key === 'Tab') {
          const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary')];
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
        <h2>Kassenbon vorbereitet</h2>
        <p>1 Foto aufgenommen.</p>
        {!result && !error && <p role="status">Kassenbon wird erkannt…</p>}
        {error && (
          <>
            <p role="alert">Kassenbon konnte nicht erkannt werden. Bitte erneut versuchen oder ein neues Foto aufnehmen. (Fehlercode: {error})</p>
            <button type="button" className="secondary" onClick={retry}>Erneut versuchen</button>
          </>
        )}
        {diagnostics && !confirmed && (
          <details className="notice">
            <summary>OCR-Diagnose</summary>
            <p>{diagnostics.totalMs} ms · {diagnostics.passCount} OCR-Durchläufe</p>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(diagnostics, null, 2)}</pre>
          </details>
        )}
        {result && !confirmed && operationId === null && (
          <section className="notice" aria-label="OCR-Benchmark">
            <h3>OCR-Benchmark</h3>
            <p>Vergleicht drei Läufe mit demselben Originalfoto. Der schnelle Benchmark nutzt die erste Erkennung als Referenz. Der erweiterte Benchmark führt drei separate Erkennungen durch. Beide ändern den Einkaufsentwurf nicht.</p>
            {benchmarkRunning ? (
              <>
                <p role="status">{benchmarkStrategy === 'fast' ? 'Schnell' : 'Erweitert'}: {benchmarkProgress}/3 Läufe abgeschlossen</p>
                <button type="button" className="secondary" onClick={() => benchmarkRef.current?.abort()}>Benchmark abbrechen</button>
              </>
            ) : (
              <>
                <button type="button" className="secondary" disabled={locked} onClick={() => void benchmark()}>Wiederholbarkeit testen</button>
                <button type="button" className="secondary" disabled={locked} onClick={() => void benchmark('advanced')}>Erweiterten OCR-Benchmark starten</button>
              </>
            )}
            {benchmarkMessage && <p role="status">{benchmarkMessage}</p>}
            {Object.entries(benchmarkReports).map(([strategy, report]) => (
              <div key={strategy}>
                <h4>{strategy === 'fast' ? 'Schneller Benchmark' : 'Erweiterter Benchmark'}</h4>
                <p>{report.successCount}/3 erfolgreiche Läufe</p>
                <p>Median: {report.timing.medianMs ?? '–'} ms · Min: {report.timing.minMs ?? '–'} ms · Max: {report.timing.maxMs ?? '–'} ms</p>
                <p>Gleiche Ergebnisse sind kein Nachweis für korrekte Erkennung. Bitte mit dem Original vergleichen.</p>
                <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(report, null, 2)}</pre>
              </div>
            ))}
          </section>
        )}
        {confirmed ? (
          <>
            <p role="status">Einkauf erfolgreich erfasst!</p>
            {canSharePhoto(photo) && <button type="button" className="primary" disabled={sharing} onClick={() => void sharePhoto()}>Foto teilen</button>}
            <button type="button" className="secondary" disabled={sharing} onClick={downloadPhoto}>Foto herunterladen</button>
            {shareError && <p role="alert">{shareError}</p>}
          </>
        ) : (
          <>
            {result && <ReceiptReview
              receipt={parseReceiptOcr(result)} ocrResult={result} canReparse={operationId === null} catalog={catalog} locations={locations}
              onConfirm={onConfirm ? submit : undefined} canConfirm={canConfirm} locked={locked}
            />}
            {operationId === null ? <p>Noch kein Einkauf gespeichert.</p> :
              <p role="status">{locked ? 'Speicherung oder Synchronisierung läuft…' : 'Speicherung noch nicht bestätigt.'}</p>}
            {result && !onConfirm && <p>Kassenbon speichern ist nur im Cloud-Modus verfügbar.</p>}
            {saveError && <p role="alert">{saveError}</p>}
            {message && operationId !== null && <p className="notice">{message}</p>}
            {pending && syncControls?.(() => {
              setOperationId(null);
              setSaveError('');
            })}
            {pending && onRetry && <button type="button" className="secondary" disabled={busy || submitting} onClick={() => void onRetry()}>Jetzt synchronisieren</button>}
            <button type="button" className="secondary" disabled={locked || operationId !== null} onClick={onRetake}>Foto neu aufnehmen</button>
          </>
        )}
        <button ref={closeRef} type="button" className="secondary" disabled={submitting || busy || sharing} onClick={close}>Foto verwerfen</button>
      </div>
    </div>
  );
}
