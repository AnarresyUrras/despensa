import { useAppLocale } from '../../i18n/appLocale.js';
import { useRef, useState } from 'react';
import { copyReceiptReport } from './receiptReportClipboard.js';

function reportPresentation(t, formats) {
  const number = value => Number.isFinite(value)
    ? formats.formatNumber(value, { maximumSignificantDigits: 17, useGrouping: false })
    : '–';
  return {
    number,
    duration: value => Number.isFinite(value) ? t('receipts.diagnostics.duration', { amount: number(value) }) : '–',
    confidence: value => Number.isFinite(value) ? t('receipts.diagnostics.percent', { amount: number(value) }) : '–',
    total: (totalCents, suggestedTotalCents) => {
      if (Number.isSafeInteger(totalCents)) return formats.formatEur(totalCents / 100);
      if (Number.isSafeInteger(suggestedTotalCents)) {
        return t('receipts.diagnostics.suggested', { amount: formats.formatEur(suggestedTotalCents / 100) });
      }
      return t('receipts.review.notDetected');
    }
  };
}

function ReportJson({ report, copyLabel, t }) {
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
      {status === 'copied' && <p role="status">{t('receipts.diagnostics.copied')}</p>}
      {status === 'manual' && (
        <div>
          <p role="status">{t('receipts.diagnostics.manualCopy')}</p>
          <textarea aria-label={t('receipts.diagnostics.copyArea')} readOnly value={json} rows={5}
            onFocus={event => event.currentTarget.select()} style={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}/>
        </div>
      )}
      <details>
        <summary>{t('receipts.diagnostics.showJson')}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{json}</pre>
      </details>
    </>
  );
}

export function ReceiptOcrDiagnostics({ report, receipt, result, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const display = reportPresentation(t, formats);
  const suggestion = receipt?.taxTotalSuggestionCents ?? receipt?.paymentTotalSuggestionCents ?? receipt?.numericTotalSuggestionCents;
  return (
    <section className="notice" aria-label={t('receipts.diagnostics.heading')}>
      <h3>{t('receipts.diagnostics.heading')}</h3>
      <p>{t('receipts.diagnostics.passCount', { duration: display.duration(report.totalMs), count: display.number(report.passCount) })}</p>
      <p>{t('receipts.diagnostics.confidence', { value: display.confidence(report.confidence ?? result?.confidence) })}</p>
      {report.errorCode && <p>{t('receipts.diagnostics.errorCode', { code: report.errorCode })}</p>}
      {receipt && <p>{t('receipts.diagnostics.receiptSummary', { count: display.number(receipt.items.length), amount: display.total(receipt.totalCents, suggestion) })}</p>}
      <ReportJson t={t} report={report} copyLabel={t('receipts.diagnostics.copy')}/>
    </section>
  );
}

export function ReceiptOcrBenchmarkReport({ strategy, report, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const display = reportPresentation(t, formats);
  const title = strategy === 'fast' ? t('receipts.diagnostics.fastBenchmark') : t('receipts.diagnostics.advancedBenchmark');
  return (
    <section aria-label={title}>
      <h4>{title}</h4>
      <p>{t('receipts.diagnostics.successCount', { count: display.number(report.successCount) })}</p>
      <p>{t('receipts.diagnostics.timing', { median: display.duration(report.timing.medianMs), min: display.duration(report.timing.minMs), max: display.duration(report.timing.maxMs) })}</p>
      <ul style={{ paddingInlineStart: 20 }}>
        {report.runs.map(run => (
          <li key={run.number}>
            <strong>{t('receipts.diagnostics.run', { count: display.number(run.number), duration: display.duration(run.totalMs) })}</strong>
            {run.status === 'success' ? (
              <>
                <div>{t('receipts.diagnostics.runSummary', { confidence: display.confidence(run.confidence), count: display.number(run.itemCount) })}</div>
                <div>{t('receipts.diagnostics.runTotal', { total: display.total(run.totalCents, run.suggestedTotalCents) })}</div>
                <div>{run.number === report.referenceRun ? t('receipts.diagnostics.reference') :
                  t('receipts.diagnostics.comparison', { text: run.rawMatchesBaseline ? t('receipts.diagnostics.same') : t('receipts.diagnostics.different'), draft: run.draftMatchesBaseline ? t('receipts.diagnostics.same') : t('receipts.diagnostics.different') })}</div>
              </>
            ) : <div>{t('receipts.diagnostics.runFailed', { code: run.errorCode ?? 'OCR_UNKNOWN' })}</div>}
          </li>
        ))}
      </ul>
      <p>{t('receipts.diagnostics.benchmarkHint')}</p>
      <ReportJson t={t} report={report} copyLabel={t('receipts.diagnostics.copyBenchmark')}/>
    </section>
  );
}
