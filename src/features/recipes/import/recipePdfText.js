// Keep resource limits independent of the attachment upload policy.
export const PDF_LIMITS = Object.freeze({ bytes: 20 * 1024 * 1024, pages: 50, characters: 500_000 });

function pdfError(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}

function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('Recipe PDF extraction cancelled', 'AbortError');
}

// Keep the source order; multi-column layouts may require manual review.
function pageText(items, remaining) {
  const chunks = [];
  let length = 0;
  let previous;
  const append = value => {
    length += value.length;
    if (length > remaining) throw pdfError('PDF_TOO_MUCH_TEXT', 'PDF text exceeds the extraction limit');
    chunks.push(value);
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const text = item.str;
    const x = item.transform?.[4];
    const y = item.transform?.[5];
    if (previous && text) {
      const tolerance = Math.max(2, Math.min(8, (previous.height || item.height || 10) * 0.4));
      const newLine = Number.isFinite(y) && Number.isFinite(previous.y) && Math.abs(y - previous.y) > tolerance;
      if (newLine) append('\n');
      else if (!/\s$/u.test(previous.text) && !/^\s/u.test(text)) {
        const gap = x - previous.x - previous.width;
        if (!Number.isFinite(gap) || Math.abs(gap) > 0.5) append(' ');
      }
    }
    append(text);
    if (item.hasEOL) {
      append('\n');
      previous = undefined;
    } else if (text) {
      previous = { text, x, y, width: item.width, height: item.height };
    }
  }
  return { text: chunks.join('').replace(/[\t ]+\n/g, '\n').trim(), length };
}

// No PDF bytes are uploaded. The lazy engine keeps PDF.js out of initial app loading.
export async function extractRecipePdfText(file, { signal, loadEngine = () => import('./recipePdfEngine.js') } = {}) {
  checkAbort(signal);
  if (!file || typeof file.arrayBuffer !== 'function' || !Number.isSafeInteger(file.size) || file.size <= 0) {
    throw pdfError('INVALID_PDF', 'Select a non-empty PDF');
  }
  if (file.size > PDF_LIMITS.bytes) throw pdfError('PDF_TOO_LARGE', 'PDF exceeds the extraction size limit');
  let task;
  let destruction;
  const destroy = () => {
    if (task && !destruction) destruction = Promise.resolve().then(() => task.destroy()).catch(() => undefined);
    return destruction;
  };
  const abort = () => { void destroy(); };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    checkAbort(signal);
    if (bytes.length > PDF_LIMITS.bytes) throw pdfError('PDF_TOO_LARGE', 'PDF exceeds the extraction size limit');
    // PDF readers allow a header within the first 1024 bytes.
    if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
      throw pdfError('INVALID_PDF', 'File does not contain a PDF header');
    }
    const engine = await loadEngine();
    checkAbort(signal);
    task = engine.getDocument({ data: bytes, isEvalSupported: false, stopAtErrors: true });
    signal?.addEventListener('abort', abort, { once: true });
    checkAbort(signal);
    const document = await task.promise;
    checkAbort(signal);
    if (!Number.isSafeInteger(document.numPages) || document.numPages < 1) throw pdfError('INVALID_PDF', 'PDF has no readable pages');
    if (document.numPages > PDF_LIMITS.pages) throw pdfError('PDF_TOO_MANY_PAGES', 'PDF exceeds the page limit');
    const pages = [];
    let total = 0;
    for (let number = 1; number <= document.numPages; number++) {
      checkAbort(signal);
      const page = await document.getPage(number);
      try {
        checkAbort(signal);
        const { items } = await page.getTextContent();
        checkAbort(signal);
        const result = pageText(items, PDF_LIMITS.characters - total);
        total += result.length;
        pages.push({ number, text: result.text, needsOcr: !result.text });
      } finally {
        page.cleanup();
      }
    }
    const text = pages.map(page => page.text).filter(Boolean).join('\n\n');
    return { pages, text, status: !text ? 'no-text' : pages.some(page => page.needsOcr) ? 'partial' : 'text' };
  } catch (error) {
    checkAbort(signal);
    if (error?.code && ['INVALID_PDF', 'PDF_TOO_LARGE', 'PDF_TOO_MANY_PAGES', 'PDF_TOO_MUCH_TEXT'].includes(error.code)) throw error;
    if (error?.name === 'PasswordException') throw pdfError('PDF_PASSWORD_REQUIRED', 'Password-protected PDF is not supported', error);
    throw pdfError('PDF_READ_FAILED', 'PDF text could not be read', error);
  } finally {
    signal?.removeEventListener('abort', abort);
    await destroy();
  }
}
