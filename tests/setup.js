import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// Kamera-Scanner: in Tests nie echte Kamera/Bibliothek verwenden
vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    decodeFromConstraints() {
      return new Promise(() => {}); // wartet ewig – es wird nie ein Code „gelesen“
    }
  }
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('prompt', vi.fn(() => null));
  // Kein Test darf je das Netzwerk erreichen
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Netzwerk in Tests gesperrt'))));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
