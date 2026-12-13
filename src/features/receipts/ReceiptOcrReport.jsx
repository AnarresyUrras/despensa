import { useRef, useState } from 'react';
import { copyReceiptReport } from './receiptReportClipboard.js';

const duration = value => Number.isFinite(value) ? `${value} ms` : '–';
const confidence = value => Number.isFinite(value) ? `${value} %` : '–';
const amountFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function totalLabel(totalCents, suggestedTotalCents) {
  if (Number.isSafeInteger(totalCents)) return amountFormat.format(totalCents / 100);
  if (Number.isSafeInteger(suggestedTotalCents)) return `${amountFormat.format(suggestedTotalCents / 100)} (Vorschlag)`;
  return 'nicht erkannt';
}

function ReportJson({ report, copyLabel }) {
  const json = JSON.stringify(report, null, 2);
  const [feedback, setFeedback] = useState(null);
  const requestRef = useRef(0);
  const status = feedback?.json === json ? feedback.status : null;

  async function copy() {
    const request = ++requestRef.current;
    setFeedback({ json, status: 'pending' });
    const copied = await copyReceiptReport(json);
    if (request === requestRef.current) setFeedback({ json, status: copied ? 'copied' : 'manual' });
  }

  return (
    <>
      <button type="button" className="secondary" disabled={status === 'pending'} onClick={() => void copy()}>{copyLabel}</button>
      {status === 'copied' && <p role="status">In Zwischenablage kopiert.</p>}
      {status === 'manual' && (
        <div>
          <p role="status">Automatisches Kopieren nicht verfügbar. Bitte den Text auswählen und manuell kopieren.</p>
          <textarea aria-label="JSON zum manuellen Kopieren" readOnly value={json} rows={5}
            onFocus={event => event.currentTarget.select()} style={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}/>
        </div>
      )}
      <details>
        <summary>JSON anzeigen</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{json}</pre>
      </details>
    </>
  );
}

export function ReceiptOcrDiagnostics({ report, receipt, result }) {
  const suggestion = receipt?.taxTotalSuggestionCents ?? receipt?.paymentTotalSuggestionCents ?? receipt?.numericTotalSuggestionCents;
  return (
    <section className="notice" aria-label="OCR-Diagnose">
      <h3>OCR-Diagnose</h3>
      <p>{duration(report.totalMs)} · {report.passCount ?? '–'} OCR-Durchläufe</p>
      <p>OCR-Konfidenz: {confidence(report.confidence ?? result?.confidence)}</p>
      {report.errorCode && <p>Fehlercode: {report.errorCode}</p>}
      {receipt && <p>Positionen: {receipt.items.length} · Summe: {totalLabel(receipt.totalCents, suggestion)}</p>}
      <ReportJson report={report} copyLabel="Diagnose kopieren"/>
    </section>
  );
}

export function ReceiptOcrBenchmarkReport({ strategy, report }) {
  const title = strategy === 'fast' ? 'Schneller Benchmark' : 'Erweiterter Benchmark';
  return (
    <section aria-label={title}>
      <h4>{title}</h4>
      <p>{report.successCount}/3 erfolgreiche Läufe</p>
      <p>Median: {duration(report.timing.medianMs)} · Min: {duration(report.timing.minMs)} · Max: {duration(report.timing.maxMs)}</p>
      <ul style={{ paddingInlineStart: 20 }}>
        {report.runs.map(run => (
          <li key={run.number}>
            <strong>Lauf {run.number}: {duration(run.totalMs)}</strong>
            {run.status === 'success' ? (
              <>
                <div>OCR-Konfidenz: {confidence(run.confidence)} · Positionen: {run.itemCount}</div>
                <div>Summe: {totalLabel(run.totalCents, run.suggestedTotalCents)}</div>
                <div>{run.number === report.referenceRun ? 'Referenz' :
                  `Text: ${run.rawMatchesBaseline ? 'gleich' : 'abweichend'} · Entwurf: ${run.draftMatchesBaseline ? 'gleich' : 'abweichend'}`}</div>
              </>
            ) : <div>Fehlgeschlagen: {run.errorCode ?? 'OCR_UNKNOWN'}</div>}
          </li>
        ))}
      </ul>
      <p>Gleiche Ergebnisse sind kein Nachweis für korrekte Erkennung. Bitte mit dem Original vergleichen.</p>
      <ReportJson report={report} copyLabel="Benchmark kopieren"/>
    </section>
  );
}
