// A denied or unavailable clipboard must leave the report available for manual copying.
export async function copyReceiptReport(json, clipboard) {
  try {
    const target = clipboard === undefined ? globalThis.navigator?.clipboard : clipboard;
    if (typeof target?.writeText !== 'function') return false;
    await target.writeText(json);
    return true;
  } catch {
    return false;
  }
}
