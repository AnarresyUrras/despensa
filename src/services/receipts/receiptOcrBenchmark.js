import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';

const RUN_COUNT = 3;
const errorCodes = ['OCR_INIT', 'OCR_IMAGE', 'OCR_READ', 'OCR_EMPTY'];
const duration = value => Number.isFinite(value) && value >= 0 ? value : null;

function draftSignature(receipt) {
  return JSON.stringify([receipt.retailer, receipt.date, receipt.totalCents,
    receipt.taxTotalSuggestionCents, receipt.paymentTotalSuggestionCents,
    receipt.numericTotalSuggestionCents, receipt.reconciled,
    receipt.items.map(item => [item.description, item.kind, item.amountCents,
      item.quantity, item.unit, item.unitPriceCents, item.unitPriceUnit ?? item.unit])]);
}

function metrics(report) {
  return {
    totalMs: duration(report?.totalMs),
    passCount: Number.isSafeInteger(report?.passCount) ? report.passCount : null,
    selectedMode: report?.selectedMode ?? null,
    // The OCR diagnostics service already omits receipt content and filenames.
    diagnostics: report ?? null
  };
}

function summarize(number, result, report, baseline, signature) {
  const receipt = parseReceiptOcr(result);
  return {
    number, status: 'success', ...metrics(report),
    confidence: Number.isFinite(result.confidence) ? result.confidence : null,
    textLength: result.text.length,
    lineCount: result.text.split(/\r?\n/).filter(line => line.trim()).length,
    itemCount: receipt.items.length,
    retailer: receipt.retailer,
    hasDate: receipt.date !== null,
    totalCents: receipt.totalCents,
    suggestedTotalCents: receipt.taxTotalSuggestionCents ?? receipt.paymentTotalSuggestionCents ?? receipt.numericTotalSuggestionCents ?? null,
    reconciled: receipt.reconciled,
    rawMatchesBaseline: result.text === baseline.text,
    draftMatchesBaseline: draftSignature(receipt) === signature
  };
}

function timingSummary(runs) {
  const values = runs.filter(run => run.status === 'success' && run.totalMs !== null)
    .map(run => run.totalMs).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return {
    measuredCount: values.length,
    medianMs: values.length === 0 ? null : values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2,
    minMs: values[0] ?? null,
    maxMs: values.at(-1) ?? null
  };
}

// Reuse a successful initial scan if supplied. Otherwise measure all three
// attempts, including failures, and use the first success as the reference.
// Always reuse the same File sequentially without changing the purchase draft.
export async function runReceiptBenchmark(photo, {
  baseline, baselineDiagnostics, recognize, signal, onProgress,
  strategy = baselineDiagnostics?.strategy ?? 'fast'
}) {
  signal?.throwIfAborted();
  let reference = baseline ?? null;
  let referenceRun = reference ? 1 : null;
  let signature = reference ? draftSignature(parseReceiptOcr(reference)) : null;
  const runs = [];
  if (reference) {
    runs.push(summarize(1, reference, baselineDiagnostics, reference, signature));
    onProgress?.(1);
  }
  for (let number = runs.length + 1; number <= RUN_COUNT; number++) {
    signal?.throwIfAborted();
    let diagnostics = null;
    try {
      const result = await recognize(photo, { signal, strategy, onDiagnostics: report => { diagnostics = report; } });
      signal?.throwIfAborted();
      if (!reference) {
        signature = draftSignature(parseReceiptOcr(result));
        reference = result;
        referenceRun = number;
      }
      runs.push(summarize(number, result, diagnostics, reference, signature));
    } catch (error) {
      signal?.throwIfAborted();
      runs.push({ number, status: 'error', ...metrics(diagnostics),
        errorCode: errorCodes.includes(error?.code) ? error.code : 'OCR_UNKNOWN' });
    }
    onProgress?.(number);
  }
  signal?.throwIfAborted();
  return { strategy, referenceRun, runs, successCount: runs.filter(run => run.status === 'success').length, timing: timingSummary(runs) };
}
