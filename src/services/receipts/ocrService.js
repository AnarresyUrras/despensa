import { receiptOcrWorkerOptions } from './receiptOcrAssets.js';
import { prepareReceiptOcrInput, preprocessReceiptImage } from './receiptImagePreprocessing.js';
import { createReceiptOcrDiagnostics, summarizeOcrPass } from './ocrDiagnostics.js';
import { reconstructReceiptText } from './spatialOcr.js';
import { findNumericTotalRegion, numericTotalCandidate } from './numericOcr.js';
import { needsReceiptOcrRetry, parseReceiptOcr, shouldPreferReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';

// Provisional OCR heuristics, not proof that any recognized amount is correct.
const RETRY_CONFIDENCE = 85;
const SEVERE_CONFIDENCE = 50;
const PSM = { SINGLE_BLOCK: '6', SINGLE_COLUMN: '4', AUTO: '3' };

function summarizeCandidate({ receipt }) {
  return receipt ? { receiptEvidence: {
    itemCount: receipt.items.length,
    hasRetailer: receipt.retailer != null,
    hasDate: receipt.date != null,
    hasTotal: receipt.totalCents != null,
    reconciled: receipt.reconciled
  } } : {};
}

function normalizeResult(data) {
  const text = data.text.trim();
  const spatialText = reconstructReceiptText(text, data.blocks);
  return { text, confidence: data.confidence, ...(spatialText ? { spatialText } : {}) };
}

function ocrError(code, message, cause) {
  const error = new Error(message, { cause });
  error.code = code;
  return error;
}

// Keep module loading separate from worker startup. Retry only an explicit
// network rejection, never an ambiguous failure or an in-flight worker.
async function initializeReceiptWorker(signal, diagnostics, mode, loadEngine) {
  signal?.throwIfAborted();
  try {
    const createWorker = await diagnostics.measure('worker-import', async () => {
      const engine = await loadEngine();
      if (typeof engine?.createWorker !== 'function') throw new TypeError('OCR worker factory unavailable');
      return engine.createWorker;
    }, { mode });
    for (let initAttempt = 1; initAttempt <= 2; initAttempt++) {
      signal?.throwIfAborted();
      try {
        return await diagnostics.measure('worker-init', () => createWorker('deu', 1, receiptOcrWorkerOptions()), { mode, initAttempt });
      } catch (error) {
        signal?.throwIfAborted();
        if (error?.name !== 'NetworkError' || initAttempt === 2) throw error;
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw ocrError('OCR_INIT', 'Receipt OCR initialization failed', error);
  }
}

async function withReceiptWorker(signal, diagnostics, mode, loadEngine, read) {
  const worker = await initializeReceiptWorker(signal, diagnostics, mode, loadEngine);
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const cancel = () => rejectAbort(signal.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    return await read(worker, aborted);
  } finally {
    signal?.removeEventListener('abort', cancel);
    // Cleanup failure must not mask a readable result or an abort.
    try { await diagnostics.measure('worker-cleanup', () => worker.terminate(), { mode }); } catch { /* Best effort cleanup. */ }
  }
}

async function recognizeStructuredReceipt(photo, input, signal, preprocess, diagnostics, strategy, loadEngine) {
  return withReceiptWorker(signal, diagnostics, strategy, loadEngine, async (worker, aborted) => {
    async function read(image, mode, source) {
      signal?.throwIfAborted();
      await diagnostics.measure('configure', () => Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), aborted]), { mode });
      signal?.throwIfAborted();
      const { data } = await diagnostics.measure('recognition', () => Promise.race([worker.recognize(image, {}, { text: true, blocks: true }), aborted]), { mode, source }, summarizeOcrPass);
      signal?.throwIfAborted();
      return diagnostics.measure('parse', () => {
        const result = normalizeResult(data);
        if (strategy === 'fast') return { result, image, mode, source };
        return { result, image, mode, source, receipt: parseReceiptOcr(result), region: findNumericTotalRegion(result.text, data.blocks) };
      }, { mode, source }, summarizeCandidate);
    }

    let selected = await read(input, PSM.SINGLE_BLOCK, 'full-frame');
    let result = selected.result;
    if (strategy === 'fast') {
      // A readable draft is useful even if incomplete or low-confidence.
      // Only a failed or empty first pass can trigger automatic recovery.
      if (!result.text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
      diagnostics.select(selected.mode, selected.source, result.confidence);
      return result;
    }
    async function tryRead(image, mode, source) {
      try {
        const candidate = await read(image, mode, source);
        if (await diagnostics.measure('selection', () => shouldPreferReceiptOcr(selected, candidate), { mode, source }, preferred => ({ preferred }))) {
          selected = candidate;
          result = candidate.result;
        }
      } catch {
        // Optional passes must not discard a readable baseline.
        signal?.throwIfAborted();
      }
    }

    if (!result.text || result.confidence < RETRY_CONFIDENCE || needsReceiptOcrRetry(selected.receipt, Boolean(selected.region))) {
      let enhanced = null;
      try {
        enhanced = await diagnostics.measure('preprocess', () => Promise.race([preprocess(photo, { signal, onDimensions: diagnostics.enhancedDimensions }), aborted]));
      } catch {
        signal?.throwIfAborted();
      }
      signal?.throwIfAborted();
      // A receipt usually has a single column of variable-height text.
      // Segmentation is useful even if image preprocessing was unavailable.
      await tryRead(enhanced ?? input, PSM.SINGLE_COLUMN, enhanced ? 'enhanced' : 'full-frame');
      if (!result.text || result.confidence < SEVERE_CONFIDENCE || needsReceiptOcrRetry(selected.receipt, Boolean(selected.region))) {
        // Use the full original for the final alternative, avoiding reliance
        // on a potentially incomplete crop. At most three local OCR passes.
        await tryRead(input, PSM.AUTO, 'full-frame');
      }
    }
    signal?.throwIfAborted();
    if (!result.text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
    if (selected.region) {
      try {
        // Last operation on this worker: restrict only the localized amount.
        await diagnostics.measure('configure', () => Promise.race([worker.setParameters({ tessedit_pageseg_mode: '7',
          tessedit_char_whitelist: '0123456789,.' }), aborted]), { mode: '7' });
        signal?.throwIfAborted();
        const { data } = await diagnostics.measure('recognition', () => Promise.race([worker.recognize(selected.image,
          { rectangle: selected.region.rectangle }, { text: true }), aborted]), { mode: '7', source: selected.source }, summarizeOcrPass);
        signal?.throwIfAborted();
        const candidate = await diagnostics.measure('parse', () => numericTotalCandidate(result.text, selected.region, data), { mode: '7' });
        if (candidate) result = { ...result, numericTotalText: candidate };
      } catch {
        signal?.throwIfAborted();
      }
    }
    diagnostics.select(selected.mode, selected.source, result.confidence);
    return result;
  });
}

async function recognizeBasicReceipt(input, signal, diagnostics, loadEngine) {
  return withReceiptWorker(signal, diagnostics, 'basic', loadEngine, async (worker, aborted) => {
    const { data } = await diagnostics.measure('recognition', () => Promise.race([worker.recognize(input), aborted]), { mode: 'basic', source: 'full-frame' }, summarizeOcrPass);
    signal?.throwIfAborted();
    const text = data.text.trim();
    if (!text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
    diagnostics.select('basic', 'full-frame', data.confidence);
    return { text, confidence: data.confidence };
  });
}

async function recognizeReceiptAttempt(photo, { signal, preprocess, prepare, diagnostics, strategy, loadEngine }) {
  signal?.throwIfAborted();
  let input;
  try {
    input = await diagnostics.measure('prepare', () => prepare(photo, { signal, onDimensions: diagnostics.dimensions }));
  } catch (error) {
    signal?.throwIfAborted();
    throw ocrError('OCR_IMAGE', 'Receipt image preparation failed', error);
  }
  signal?.throwIfAborted();
  try {
    return await recognizeStructuredReceipt(photo, input, signal, preprocess, diagnostics, strategy, loadEngine);
  } catch (error) {
    signal?.throwIfAborted();
    // A worker initialization failure is not repaired by changing OCR output.
    if (error?.code === 'OCR_INIT') throw error;
  }
  // The structured worker has been released. Recover with the original plain
  // text workflow, without block output, geometry, or numeric recognition.
  try {
    return await recognizeBasicReceipt(input, signal, diagnostics, loadEngine);
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.code === 'OCR_INIT' || error?.code === 'OCR_EMPTY') throw error;
    throw ocrError('OCR_READ', 'Receipt OCR recognition failed', error);
  }
}

export async function recognizeReceipt(photo, {
  signal, preprocess = preprocessReceiptImage, prepare = prepareReceiptOcrInput,
  strategy = 'fast', onDiagnostics, clock = () => performance.now(),
  loadEngine = () => import('tesseract.js')
} = {}) {
  if (strategy !== 'fast' && strategy !== 'advanced') throw new TypeError('Unsupported receipt OCR strategy');
  const diagnostics = createReceiptOcrDiagnostics(clock, onDiagnostics, strategy);
  try {
    const result = await recognizeReceiptAttempt(photo, { signal, preprocess, prepare, diagnostics, strategy, loadEngine });
    diagnostics.finish('success');
    return result;
  } catch (error) {
    diagnostics.finish(signal?.aborted ? 'aborted' : 'error', error);
    throw error;
  }
}
