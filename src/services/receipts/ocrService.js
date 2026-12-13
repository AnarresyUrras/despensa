import { preprocessReceiptImage } from './receiptImagePreprocessing.js';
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

export async function recognizeReceipt(photo, { signal, preprocess = preprocessReceiptImage } = {}) {
  signal?.throwIfAborted();
  const { createWorker } = await import('tesseract.js');
  signal?.throwIfAborted();
  const worker = await createWorker('deu');
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const cancel = () => rejectAbort(signal.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    async function read(image, mode) {
      signal?.throwIfAborted();
      await Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), aborted]);
      signal?.throwIfAborted();
      const { data } = await Promise.race([worker.recognize(image, {}, { text: true, blocks: true }), aborted]);
      signal?.throwIfAborted();
      const result = normalizeResult(data);
      return { result, image, receipt: parseReceiptOcr(result), region: findNumericTotalRegion(result.text, data.blocks) };
    }

    let selected = await read(photo, PSM.SINGLE_BLOCK);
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
      await tryRead(enhanced ?? photo, PSM.SINGLE_COLUMN);
      if (!result.text || result.confidence < SEVERE_CONFIDENCE || needsReceiptOcrRetry(selected.receipt, Boolean(selected.region))) {
        // Use the full original for the final alternative, avoiding reliance
        // on a potentially incomplete crop. At most three local OCR passes.
        await tryRead(photo, PSM.AUTO);
      }
    }
    signal?.throwIfAborted();
    if (!result.text) throw new Error('No receipt text recognized');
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
  } finally {
    signal?.removeEventListener('abort', cancel);
    await worker.terminate();
  }
}
