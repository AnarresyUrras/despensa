import { DEFAULT_LOCALE } from './index.js';

const prefix = 'squiroo:locale:v1:';

export function localePreferenceKey(accountId) {
  return typeof accountId === 'string' && accountId !== ''
    ? prefix + 'account:' + accountId
    : prefix + 'guest';
}

function releasedLocale(tag, catalogs) {
  if (typeof tag !== 'string' || tag === '') return null;
  try {
    let candidate = new Intl.Locale(tag).baseName;
    while (candidate) {
      if (catalogs.locales.includes(candidate)) return candidate;
      const separator = candidate.lastIndexOf('-');
      candidate = separator < 0 ? '' : candidate.slice(0, separator);
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return null;
}

export function localePreference(scope, catalogs, languages, storage) {
  let saved;
  try {
    saved = (storage ?? globalThis.localStorage)?.getItem(scope);
  } catch {
    // Storage can be denied or unavailable in private browsing.
  }
  return releasedLocale(saved, catalogs) ??
    Array.from(languages ?? [], language => releasedLocale(language, catalogs)).find(Boolean) ??
    DEFAULT_LOCALE;
}

export function saveLocalePreference(scope, locale, catalogs, storage) {
  if (!catalogs.locales.includes(locale)) return false;
  try {
    (storage ?? globalThis.localStorage)?.setItem(scope, locale);
  } catch {
    // The selected language can still be used until this page is reloaded.
  }
  return true;
}
