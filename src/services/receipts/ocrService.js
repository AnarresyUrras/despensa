import * as receiptOcrEngine from 'tesseract.js';
import { receiptOcrWorkerOptions } from './receiptOcrAssets.js';
import { prepareReceiptOcrInput, preprocessReceiptImage } from './receiptImagePreprocessing.js';
import { createReceiptOcrDiagnostics, summarizeOcrPass } from './ocrDiagnostics.js';
import { reconstructReceiptText } from './spatialOcr.js';
import { planReceiptRegions } from './receiptOcrRegions.js';
import { findNumericTotalRegion, numericTotalCandidate } from './numericOcr.js';
import { planReceiptColumnRepair, repairReceiptColumn } from './receiptColumnRepair.js';
import { planLongReceiptColumns, makeLongReceiptColumns, planLongReceiptRows, planLongReceiptPriceRepairs, recoverLongReceiptNamesFromBaseline, recoverLongReceiptMeasuresFromBaseline, makeLongReceiptNameCell, assembleLongReceiptDraft, usableLongReceiptDescription } from './longReceiptColumns.js';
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

// Read each band on the same bounded input. All three must be readable;
// do not splice missing text or conflicting fields from the full-page draft.
async function readRegionalCandidate(worker, aborted, signal, diagnostics, input, regions) {
  if (!regions) return null;
  const parts = [];
  try {
    for (const { name, rectangle } of regions) {
      signal?.throwIfAborted();
      const { data } = await diagnostics.measure('recognition', () => Promise.race([
        worker.recognize(input, { rectangle }, { text: true }), aborted
      ]), { mode: PSM.SINGLE_BLOCK, source: 'regions', region: name }, summarizeOcrPass);
      signal?.throwIfAborted();
      const text = data.text.trim();
      if (!text) return null;
      parts.push({ text, confidence: data.confidence });
    }
    const text = parts.map(part => part.text).join('\n');
    // A length-weighted descriptive score, not a comparable full-page confidence.
    const confidence = parts.every(part => Number.isFinite(part.confidence))
      ? Math.round(parts.reduce((sum, part) => sum + part.confidence * part.text.length, 0) /
        parts.reduce((sum, part) => sum + part.text.length, 0)) : null;
    return { mode: 'regions', source: 'regions', result: { text, confidence } };
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

async function recognizeStructuredReceipt(photo, input, signal, preprocess, diagnostics, strategy, loadEngine, collectCandidates, compareRegions, inputSize) {
  return withReceiptWorker(signal, diagnostics, strategy, loadEngine, async (worker, aborted) => {
    async function read(image, mode, source) {
      signal?.throwIfAborted();
      await diagnostics.measure('configure', () => Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), aborted]), { mode });
      signal?.throwIfAborted();
      const { data } = await diagnostics.measure('recognition', () => Promise.race([worker.recognize(image, {}, { text: true, blocks: true }), aborted]), { mode, source }, summarizeOcrPass);
      signal?.throwIfAborted();
      const regions = compareRegions ? await diagnostics.measure('region-plan', () => planReceiptRegions(data.blocks, inputSize), {}, value => ({ regionCount: value?.length ?? 0 })) : null;
      return diagnostics.measure('parse', () => {
        const result = normalizeResult(data);
        if (strategy === 'fast') return { result, image, mode, source };
        return { result, image, mode, source, ...(strategy === 'adaptive' ? { data } : {}), receipt: parseReceiptOcr(result), region: findNumericTotalRegion(result.text, data.blocks),
          ...(compareRegions ? { regions } : {}) };
      }, { mode, source }, summarizeCandidate);
    }

    const candidates = [];
    function remember({ mode, source, result }) {
      if (collectCandidates && result.text) candidates.push({ mode, source, result });
    }
    let selected = await read(input, PSM.SINGLE_BLOCK, 'full-frame');
    remember(selected);
    let result = selected.result;
    if (strategy === 'fast') {
      // A readable draft is useful even if incomplete or low-confidence.
      // Only a failed or empty first pass can trigger automatic recovery.
      if (!result.text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
      diagnostics.select(selected.mode, selected.source, result.confidence);
      return result;
    }
    if (compareRegions) {
      if (!result.text) throw ocrError('OCR_EMPTY', 'No receipt text recognized');
      const candidate = await readRegionalCandidate(worker, aborted, signal, diagnostics, input, selected.regions);
      signal?.throwIfAborted();
      diagnostics.select(selected.mode, selected.source, result.confidence);
      return { ...result, candidates: candidate ? [candidate] : [] };
    }
    async function repair(candidate) {
      if (strategy !== 'adaptive' || candidate.source !== 'full-frame' || !candidate.data) return candidate;
      const plan = planReceiptColumnRepair(candidate.data, candidate.receipt, inputSize);
      if (!plan) return candidate;
      try {
        signal?.throwIfAborted();
        await diagnostics.measure('configure', () => Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK }), aborted]), { mode: PSM.SINGLE_BLOCK });
        const { data } = await diagnostics.measure('recognition', () => Promise.race([
          worker.recognize(candidate.image, { rectangle: plan.rectangle }, { text: true, blocks: true }), aborted
        ]), { mode: PSM.SINGLE_BLOCK, source: 'description-column' }, summarizeOcrPass);
        signal?.throwIfAborted();
        const result = repairReceiptColumn(candidate.data, candidate.receipt, plan, data);
        if (!result) return candidate;
        return { ...candidate, result, receipt: parseReceiptOcr(result), region: null, source: 'description-column' };
      } catch {
        signal?.throwIfAborted();
        return candidate;
      }
    }

    if (strategy === 'adaptive') {
      // A clearly separated long receipt can be read as two independent
      // columns. Accept only unique spatial matches with an exact printed
      // total; never allocate a missing difference.
      const columnPlan = planLongReceiptColumns(selected.data, selected.receipt, inputSize);
      if (columnPlan) {
        try {
          const columns = await diagnostics.measure('preprocess', () => makeLongReceiptColumns(input, columnPlan, signal),
            { source: 'long-receipt-columns' }, value => ({ hasImage: Boolean(value) }));
          if (columns) {
            const readColumn = async (image, source) => {
              signal?.throwIfAborted();
              const { data } = await diagnostics.measure('recognition', () => Promise.race([
                worker.recognize(image, {}, { text: true, blocks: true }), aborted
              ]), { mode: PSM.SINGLE_BLOCK, source }, summarizeOcrPass);
              return data;
            };
            const right = await readColumn(columns.right, 'long-receipt-price-column');
            const left = await readColumn(columns.left, 'long-receipt-description-column');
            let rows = planLongReceiptRows(left, right, selected.receipt, columns);
            if (!rows) {
              const pricePlans = planLongReceiptPriceRepairs(right, columns);
              if (pricePlans.length) {
                await diagnostics.measure('configure', () => Promise.race([worker.setParameters({ tessedit_pageseg_mode: '7',
                  tessedit_char_whitelist: '0123456789,.' }), aborted]), { mode: '7' });
                const priceRepairs = [];
                try {
                  for (const plan of pricePlans) {
                    signal?.throwIfAborted();
                    const { data } = await diagnostics.measure('recognition', () => Promise.race([
                      worker.recognize(columns.right, { rectangle: plan.rectangle }, { text: true }), aborted
                    ]), { mode: '7', source: 'long-receipt-price-cell' }, summarizeOcrPass);
                    const text = data.text.trim();
                    if (/^\d{1,4}[,.]\s*\d{2}$/u.test(text)) priceRepairs.push({ y: plan.y, text });
                  }
                } finally {
                  if (!signal?.aborted) await diagnostics.measure('configure', () => Promise.race([
                    worker.setParameters({ tessedit_char_whitelist: '' }), aborted
                  ]), { mode: '7' });
                }
                rows = planLongReceiptRows(left, right, selected.receipt, { ...columns, priceRepairs });
              }
            }
            if (rows) {
              recoverLongReceiptNamesFromBaseline(rows, selected.data, columnPlan, columns);
              if (rows.some(row => !row.name)) {
                await diagnostics.measure('configure', () => Promise.race([worker.setParameters({ tessedit_pageseg_mode: '7' }), aborted]), { mode: '7' });
                for (const row of rows.filter(row => !row.name).slice(0,4)) {
                  signal?.throwIfAborted();
                  const next=rows[rows.indexOf(row)+1];
                  const shifts=next&&next.expected-row.expected>row.h*1.4?[0,.45]:[0];
                  for (const shift of shifts) {
                    const cell=await makeLongReceiptNameCell(input,columnPlan,columns,row,shift,signal);
                    if (!cell) continue;
                    const { data }=await diagnostics.measure('recognition', () => Promise.race([
                      worker.recognize(cell, {}, { text: true }), aborted
                    ]), { mode: '7', source: 'long-receipt-description-line' }, summarizeOcrPass);
                    if (Number.isFinite(data.confidence)&&data.confidence>=(shift===0?55:65)) {
                      const name=usableLongReceiptDescription(data.text);
                      if (name) { row.name=name; break; }
                    }
                  }
                }
              }
              recoverLongReceiptMeasuresFromBaseline(rows, selected.data, columnPlan, columns);
              const draft = assembleLongReceiptDraft(rows, selected.receipt);
              if (draft) {
                const confidence = Math.min(left.confidence, right.confidence);
                const result = { ...draft, confidence };
                const verified = parseReceiptOcr(result);
                if (verified.items.length===rows.length&&verified.subtotalCents===selected.receipt.totalCents&&
                    verified.totalCents===selected.receipt.totalCents&&verified.unresolvedDescriptionCount>=0) {
                  diagnostics.select(PSM.SINGLE_BLOCK, 'long-receipt-columns', confidence);
                  return result;
                }
              }
            }
          }
        } catch { signal?.throwIfAborted(); }
      }
      selected = await repair(selected);
      result = selected.result;
      if (selected.receipt.reconciled && selected.receipt.retailer != null && selected.source === 'description-column') {
        diagnostics.select(selected.mode, selected.source, result.confidence);
        return result;
      }
    }
    const needsRetry = candidate => needsReceiptOcrRetry(candidate.receipt, Boolean(candidate.region)) ||
      (strategy === 'adaptive' && (!candidate.receipt.reconciled || candidate.receipt.retailer == null));
    async function tryRead(image, mode, source) {
      try {
        const candidate = await repair(await read(image, mode, source));
        remember(candidate);
        if (await diagnostics.measure('selection', () => shouldPreferReceiptOcr(selected, candidate), { mode, source }, preferred => ({ preferred }))) {
          selected = candidate;
          result = candidate.result;
        }
      } catch {
        // Optional passes must not discard a readable baseline.
        signal?.throwIfAborted();
      }
    }

    if (collectCandidates || !result.text || result.confidence < RETRY_CONFIDENCE || needsRetry(selected)) {
      async function tryEnhance(image, source, fullFrameOnly) {
        try {
          return await diagnostics.measure('preprocess', () => Promise.race([
            preprocess(image, { signal, fullFrameOnly, onDimensions: diagnostics.enhancedDimensions }), aborted
          ]), { source }, output => ({ hasImage: Boolean(output) }));
        } catch {
          signal?.throwIfAborted();
          return null;
        }
      }
      let enhanced = await tryEnhance(photo, 'original', false);
      signal?.throwIfAborted();
      // A prepared image may still be decodable when the original fails.
      // Use only bounded full-frame enhancement, without perspective correction.
      if (!enhanced && input !== photo) enhanced = await tryEnhance(input, 'prepared', true);
      signal?.throwIfAborted();
      // A receipt usually has a single column of variable-height text.
      // Segmentation is useful even if image preprocessing was unavailable.
      await tryRead(enhanced ?? input, PSM.SINGLE_COLUMN, enhanced ? 'enhanced' : 'full-frame');
      if (collectCandidates || !result.text || result.confidence < SEVERE_CONFIDENCE || needsRetry(selected)) {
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
    return collectCandidates ? { ...result, candidates } : result;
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

async function recognizeReceiptAttempt(photo, { signal, preprocess, prepare, diagnostics, strategy, loadEngine, collectCandidates, compareRegions }) {
  signal?.throwIfAborted();
  let input;
  let inputSize = null;
  try {
    input = await diagnostics.measure('prepare', () => prepare(photo, { signal, onDimensions: (original, size, reused) => {
      inputSize = size;
      diagnostics.dimensions(original, size, reused);
    } }));
  } catch (error) {
    signal?.throwIfAborted();
    throw ocrError('OCR_IMAGE', 'Receipt image preparation failed', error);
  }
  signal?.throwIfAborted();
  try {
    return await recognizeStructuredReceipt(photo, input, signal, preprocess, diagnostics, strategy, loadEngine, collectCandidates, compareRegions, inputSize);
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
  strategy = 'fast', collectCandidates = false, compareRegions = false, onDiagnostics, clock = () => performance.now(),
  // Load the small engine facade together with the app shell. A long-lived PWA
  // otherwise tried to fetch an old hashed chunk after a deploy removed it.
  // Worker, WASM and language data still load only when recognition is requested.
  loadEngine = async () => receiptOcrEngine
} = {}) {
  if (strategy !== 'fast' && strategy !== 'advanced' && strategy !== 'adaptive') throw new TypeError('Unsupported receipt OCR strategy');
  const diagnostics = createReceiptOcrDiagnostics(clock, onDiagnostics, strategy);
  try {
    const result = await recognizeReceiptAttempt(photo, { signal, preprocess, prepare, diagnostics, strategy, loadEngine, collectCandidates: strategy === 'advanced' && collectCandidates,
      compareRegions: strategy === 'advanced' && collectCandidates && compareRegions });
    diagnostics.finish('success');
    return result;
  } catch (error) {
    diagnostics.finish(signal?.aborted ? 'aborted' : 'error', error);
    throw error;
  }
}
