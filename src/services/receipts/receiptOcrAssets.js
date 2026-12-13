// Assets are generated from the locked npm packages before Vite starts/builds.
// Keep the directory layout intact for Tesseract's runtime core selection.
export function receiptOcrWorkerOptions(base = import.meta.env?.BASE_URL ?? '/') {
  const root = `${base}ocr/`;
  return {
    workerPath: `${root}worker.min.js`,
    corePath: `${root}core`,
    langPath: `${root}lang`,
    workerBlobURL: false
  };
}
