import { describe, expect, it, vi } from 'vitest';
import { createThemeController, normalizeTheme, resolveTheme, THEME_KEY } from '../../src/theme/themePreference.js';

function fixture({ initial, systemDark = false, denied = false } = {}) {
  const values = new Map(initial === undefined ? [] : [[THEME_KEY, initial]]);
  const mediaListeners = new Set();
  const storageListeners = new Set();
  const media = {
    matches: systemDark,
    addEventListener: (_event, listener) => mediaListeners.add(listener),
    removeEventListener: (_event, listener) => mediaListeners.delete(listener)
  };
  const storage = {
    getItem: vi.fn(key => {
      if (denied) throw Error('denied');
      return values.get(key) ?? null;
    }),
    setItem: vi.fn((key, value) => {
      if (denied) throw Error('denied');
      values.set(key, value);
    })
  };
  const browser = {
    localStorage: storage,
    matchMedia: vi.fn(() => media),
    addEventListener: (_event, listener) => storageListeners.add(listener),
    removeEventListener: (_event, listener) => storageListeners.delete(listener)
  };
  const meta = {};
  const root = { dataset: {} };
  const document = { documentElement: root, querySelector: vi.fn(() => meta) };
  const controller = createThemeController(browser, document);
  return {
    controller, browser, document, storage, root, meta, mediaListeners, storageListeners,
    system(value) {
      media.matches = value;
      mediaListeners.forEach(listener => listener());
    },
    otherTab(value) {
      values.set(THEME_KEY, value);
      storageListeners.forEach(listener => listener({ key: THEME_KEY }));
    }
  };
}

describe('device-only theme preference', () => {
  it('keeps light as the default and rejects unknown saved values', () => {
    expect(normalizeTheme('dark')).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    for (const initial of [undefined, 'solarized', '__proto__']) {
      const { controller, root } = fixture({ initial, systemDark: true });
      expect(controller.getPreference()).toBe('light');
      expect(root.dataset.theme).toBe('light');
      controller.dispose();
    }
  });

  it('updates device storage and theme chrome immediately; ignores system changes when explicitly selected', () => {
    const { controller, root, meta, storage, system } = fixture({ initial: 'dark' });
    const subscriber = vi.fn();
    const unsubscribe = controller.subscribe(subscriber);
    expect(root.dataset.theme).toBe('dark');
    expect(meta.content).toBe('#141c18');
    controller.select('light');
    expect(storage.setItem).toHaveBeenLastCalledWith(THEME_KEY, 'light');
    expect(root.dataset.theme).toBe('light');
    expect(meta.content).toBe('#103E2C');
    system(true);
    expect(root.dataset.theme).toBe('light');
    expect(subscriber).toHaveBeenCalledTimes(1);
    controller.select('invalid');
    expect(controller.getPreference()).toBe('light');
    unsubscribe();
    controller.select('dark');
    expect(subscriber).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('tracks system changes on every view, reacts to other tabs, and detaches listeners on disposal', () => {
    const { controller, root, system, otherTab, mediaListeners, storageListeners } = fixture({ initial: 'system' });
    expect(root.dataset.theme).toBe('light');
    system(true);
    expect(root.dataset.theme).toBe('dark');
    expect(controller.getPreference()).toBe('system');
    system(false);
    expect(root.dataset.theme).toBe('light');
    otherTab('dark');
    expect(root.dataset.theme).toBe('dark');
    expect(controller.getPreference()).toBe('dark');
    system(false);
    expect(root.dataset.theme).toBe('dark');
    controller.dispose();
    expect(mediaListeners.size).toBe(0);
    expect(storageListeners.size).toBe(0);
  });

  it('supports denied storage without changing any account or household record', () => {
    const { controller, root, storage } = fixture({ initial: 'dark', denied: true });
    expect(root.dataset.theme).toBe('light');
    controller.select('dark');
    expect(root.dataset.theme).toBe('dark');
    expect(controller.getPreference()).toBe('dark');
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(THEME_KEY, 'dark');
    controller.dispose();
  });
});
