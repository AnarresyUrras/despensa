import { extractRecipePdfText } from './recipePdfText.js';
import { parseRecipeText } from './recipeTextImport.js';

const knownErrors = new Set(['INVALID_PDF', 'PDF_TOO_LARGE', 'PDF_TOO_MANY_PAGES', 'PDF_TOO_MUCH_TEXT', 'PDF_PASSWORD_REQUIRED', 'PDF_READ_FAILED']);

// Own the latest request independently of React. Even engines that ignore an
// abort signal cannot publish stale results. No storage or inventory writes.
export function createRecipePdfImport({ extract = extractRecipePdfText, onChange }) {
  let current = null;
  let state = { status: 'idle' };
  function publish(next) {
    state = next;
    onChange(next);
  }
  function invalidate() {
    const previous = current;
    current = null;
    previous?.abort();
  }
  async function select(file) {
    invalidate();
    if (!file) { publish({ status: 'idle' }); return; }
    const request = new AbortController();
    current = request;
    publish({ status: 'reading' });
    try {
      const extracted = await extract(file, { signal: request.signal });
      if (current !== request) return;
      if (extracted.status === 'no-text' || !extracted.text?.trim()) {
        publish({ status: 'error', errorCode: 'PDF_NO_TEXT' });
        return;
      }
      const result = parseRecipeText(extracted.text);
      if (extracted.status === 'partial') result.warnings.push('partial-pdf');
      publish({ status: 'review', result });
    } catch (error) {
      if (current !== request) return;
      publish({ status: 'error', errorCode: knownErrors.has(error?.code) ? error.code : 'PDF_READ_FAILED' });
    } finally {
      if (current === request) current = null;
    }
  }
  function accept() {
    if (state.status !== 'review') return null;
    const result = state.result;
    publish({ status: 'accepted' });
    return result;
  }
  function skip() {
    invalidate();
    publish({ status: 'skipped' });
  }
  function dispose() {
    invalidate();
    state = { status: 'idle' };
  }
  return { select, accept, skip, dispose };
}
