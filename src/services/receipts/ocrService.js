export async function recognizeReceipt(photo, { signal } = {}) {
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
    const { data } = await Promise.race([worker.recognize(photo), aborted]);
    const text = data.text.trim();
    if (!text) throw new Error('No receipt text recognized');
    return { text, confidence: data.confidence };
  } finally {
    signal?.removeEventListener('abort', cancel);
    await worker.terminate();
  }
}
