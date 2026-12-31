import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// Vite serves a version-matched worker from the same origin; no CDN is needed.
GlobalWorkerOptions.workerSrc = workerUrl;

export { getDocument };
