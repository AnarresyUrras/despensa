import { afterEach, beforeEach, vi } from 'vitest';

// Keep the same dialog and network safeguards as the browser setup.
// This project does not import React Testing Library or browser storage.
beforeEach(() => {
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('prompt', vi.fn(() => null));
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Netzwerk in Tests gesperrt'))));
});

afterEach(() => {
  vi.unstubAllGlobals();
});
