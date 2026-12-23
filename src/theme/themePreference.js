// Device-only presentation state. No account, household, or server identifiers.
export const THEME_KEY = 'squiroo:theme:v1';
export const DEFAULT_THEME = 'light';
export const THEMES = Object.freeze(['light', 'dark', 'system']);
const MEDIA_QUERY = '(prefers-color-scheme: dark)';

export function normalizeTheme(value) {
  return THEMES.includes(value) ? value : DEFAULT_THEME;
}

export function resolveTheme(preference, systemDark) {
  return normalizeTheme(preference) === 'system'
    ? (systemDark ? 'dark' : 'light')
    : normalizeTheme(preference);
}

export function createThemeController(browser, document) {
  const media = browser?.matchMedia?.(MEDIA_QUERY);
  const subscribers = new Set();

  function savedTheme() {
    try {
      return normalizeTheme(browser?.localStorage?.getItem(THEME_KEY));
    } catch {
      return DEFAULT_THEME;
    }
  }

  let preference = savedTheme();

  function apply() {
    const resolved = resolveTheme(preference, media?.matches);
    if (!document) return;
    document.documentElement.dataset.theme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = resolved === 'dark' ? '#141c18' : '#103E2C';
  }

  function update(next) {
    preference = normalizeTheme(next);
    apply();
    subscribers.forEach(listener => listener());
  }

  function select(next) {
    if (!THEMES.includes(next)) return;
    try {
      browser?.localStorage?.setItem(THEME_KEY, next);
    } catch {
      // The selected theme remains usable in this tab when storage is denied.
    }
    update(next);
  }

  function storageChanged(event) {
    if (event.key === THEME_KEY || event.key === null) update(savedTheme());
  }

  if (media?.addEventListener) media.addEventListener('change', apply);
  else media?.addListener?.(apply);
  browser?.addEventListener?.('storage', storageChanged);
  apply();

  return {
    select,
    getPreference: () => preference,
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    dispose() {
      if (media?.removeEventListener) media.removeEventListener('change', apply);
      else media?.removeListener?.(apply);
      browser?.removeEventListener?.('storage', storageChanged);
      subscribers.clear();
    }
  };
}

let controller;
export function getThemeController() {
  controller ??= createThemeController(globalThis.window, globalThis.document);
  return controller;
}
