// A local, per-attempt report. Never include receipt text, file names, images,
// exception messages, identifiers or other household data in this report.
const errorCodes = ['OCR_INIT', 'OCR_IMAGE', 'OCR_READ', 'OCR_EMPTY'];
const imageFailures = ['decode', 'dimensions', 'canvas', 'draw', 'read-pixels', 'enhance', 'write-pixels', 'encode'];
// Export only fixed categories; browser error messages may contain URLs or data.
function initFailureCategory(error) {
  switch (error?.name) {
    case 'NetworkError': return 'network';
    case 'SecurityError': return 'security';
    case 'NotSupportedError': return 'unsupported';
    case 'TypeError': return 'type';
    case 'AbortError': return 'abort';
    default: return 'unknown';
  }
}
const elapsed = (start, end) => Math.max(0, Math.round(end - start));
const size = (width, height) => ({ width, height });

export function createReceiptOcrDiagnostics(clock, onDiagnostics, strategy) {
  const start = clock();
  const stages = [];
  let originalSize = null;
  let inputSize = null;
  let inputReused = null;
  let enhancedSize = null;
  let selectedMode = null;
  let selectedSource = null;
  let confidence = null;

  function begin(stage, details = {}) {
    const started = clock();
    return (status, extra = {}) => {
      stages.push({ stage, ...details, ms: elapsed(started, clock()), status, ...extra });
    };
  }

  async function measure(stage, action, details, summarize = () => ({})) {
    const end = begin(stage, details);
    try {
      const value = await action();
      end('ok', summarize(value));
      return value;
    } catch (error) {
      const imageFailure = (stage === 'prepare' || stage === 'preprocess') && imageFailures.includes(error?.imageFailure)
        ? { imageFailure: error.imageFailure } : {};
      const initFailure = stage === 'worker-import' || stage === 'worker-init'
        ? { initFailure: initFailureCategory(error) } : {};
      end('error', { ...imageFailure, ...initFailure });
      throw error;
    }
  }

  return {
    measure,
    dimensions(original, input, reused = false) {
      originalSize = size(original.width, original.height);
      inputSize = size(input.width, input.height);
      inputReused = reused === true;
    },
    enhancedDimensions(width, height) { enhancedSize = size(width, height); },
    select(mode, source, value) {
      selectedMode = mode;
      selectedSource = source;
      confidence = Number.isFinite(value) ? value : null;
    },
    finish(status, error) {
      if (typeof onDiagnostics !== 'function') return;
      const report = {
        schemaVersion: 1, strategy, status, totalMs: elapsed(start, clock()),
        passCount: stages.filter(entry => entry.stage === 'recognition').length,
        originalSize, inputSize, inputReused, enhancedSize, selectedMode, selectedSource, confidence,
        ...(status === 'error' ? { errorCode: errorCodes.includes(error?.code) ? error.code : 'OCR_UNKNOWN' } : {}),
        stages
      };
      try { onDiagnostics(report); } catch { /* Reporting cannot break recognition. */ }
    }
  };
}

export function summarizeOcrPass({ data }) {
  return {
    confidence: Number.isFinite(data?.confidence) ? data.confidence : null,
    hasText: typeof data?.text === 'string' && data.text.trim().length > 0
  };
}
