import { prepareReceiptOcrInput, preprocessReceiptImage } from './receiptImagePreprocessing.js';
import { reconstructReceiptText } from './spatialOcr.js';
import { findNumericTotalRegion, numericTotalCandidate } from './numericOcr.js';
import { needsReceiptOcrRetry, parseReceiptOcr, shouldPreferReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';

// Provisional OCR heuristics, not proof that any recognized amount is correct.
const RETRY_CONFIDENCE = 85;
const SEVERE_CONFIDENCE = 50;
const PSM = { SINGLE_BLOCK: '6', SINGLE_COLUMN: '4', AUTO: '3' };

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

async function withReceiptWorker(signal, read) {
  signal?.throwIfAborted();
  let worker;
  try {
    const { createWorker } = await import('tesseract.js');
    signal?.throwIfAborted();
    worker = await createWorker('deu');
  } catch (error) {
    signal?.throwIfAborted();
    throw ocrError('OCR_INIT', 'Receipt OCR initialization failed', error);
  }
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
    try { await worker.terminate(); } catch { /* Best effort cleanup. */ }
  }
}

async function recognizeAdvancedReceipt(photo, input, signal, preprocess) {
  return withReceiptWorker(signal, async (worker, aborted) => {
    async function read(image, mode) {
      signal?.throwIfAborted();
      await Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), aborted]);
      signal?.throwIfAborted();
      const { data } = await Promise.race([worker.recognize(image, {}, { text: true, blocks: true }), aborted]);
      signal?.throwIfAborted();
      const result = normalizeResult(data);
      return { result, image, receipt: parseReceiptOcr(result), region: findNumericTotalRegion(result.text, data.blocks) };
    }

    let selected = await read(input, PSM.SINGLE_BLOCK);
    let result = selected.result;
    async function tryRead(image, mode) {
      try {
        const candidate = await read(image, mode);
        if (shouldPreferReceiptOcr(selected, candidate)) {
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
        enhanced = await Promise.race([preprocess(photo, { signal }), aborted]);
      } catch {
        signal?.throwIfAborted();
      }
      signal?.throwIfAborted();
      // A receipt usually has a single column of variable-height text.
      // Segmentation is useful even if image preprocessing was unavailable.
      await tryRead(enhanced ?? input, PSM.SINGLE_COLUMN);
      if (!result.text || result.confidence < SEVERE_CONFIDENCE || needsReceiptOcrRetry(selected.receipt, Boolean(selected.region))) {
        // Use the full original for the final alternative, avoiding reliance
        // on a potentially incomplete crop. At most three local OCR passes.
        await tryRead(input, PSM.AUTO);
      }
    }
    signal?.throwIfAborted();
    if (!result.text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
    if (selected.region) {
      try {
        // Last operation on this worker: restrict only the localized amount.
        await Promise.race([worker.setParameters({ tessedit_pageseg_mode: '7',
          tessedit_char_whitelist: '0123456789,.' }), aborted]);
        signal?.throwIfAborted();
        const { data } = await Promise.race([worker.recognize(selected.image,
          { rectangle: selected.region.rectangle }, { text: true }), aborted]);
        signal?.throwIfAborted();
        const candidate = numericTotalCandidate(result.text, selected.region, data);
        if (candidate) result = { ...result, numericTotalText: candidate };
      } catch {
        signal?.throwIfAborted();
      }
    }
    return result;
  });
}

async function recognizeBasicReceipt(input, signal) {
  return withReceiptWorker(signal, async (worker, aborted) => {
    const { data } = await Promise.race([worker.recognize(input), aborted]);
    signal?.throwIfAborted();
    const text = data.text.trim();
    if (!text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
    return { text, confidence: data.confidence };
  });
}

export async function recognizeReceipt(photo, {
  signal, preprocess = preprocessReceiptImage, prepare = prepareReceiptOcrInput
} = {}) {
  signal?.throwIfAborted();
  let input;
  try {
    input = await prepare(photo, { signal });
  } catch (error) {
    signal?.throwIfAborted();
    throw ocrError('OCR_IMAGE', 'Receipt image preparation failed', error);
  }
  signal?.throwIfAborted();
  try {
    return await recognizeAdvancedReceipt(photo, input, signal, preprocess);
  } catch (error) {
    signal?.throwIfAborted();
    // A worker initialization failure is not repaired by changing OCR output.
    if (error?.code === 'OCR_INIT') throw error;
  }
  // The advanced worker has been released. Recover with the original plain
  // text workflow, without block output, geometry, or numeric recognition.
  try {
    return await recognizeBasicReceipt(input, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.code === 'OCR_INIT' || error?.code === 'OCR_EMPTY') throw error;
    throw ocrError('OCR_READ', 'Receipt OCR recognition failed', error);
  }
}
