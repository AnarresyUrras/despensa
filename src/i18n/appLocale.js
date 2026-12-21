import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createLocaleFormatters, defaultFormatters, defaultTranslator, i18n } from './index.js';
import { localePreference, localePreferenceKey, saveLocalePreference } from './localePreference.js';

const defaults = { ...defaultTranslator, formats: defaultFormatters, locales: i18n.locales };
export const AppLocale = createContext(defaults);

export function useAppLocale(t, formats) {
  const active = useContext(AppLocale);
  return { ...active, t: t ?? active.t, formats: formats ?? active.formats };
}

export function useLocalePreference(accountId, catalogs = i18n) {
  const scope = localePreferenceKey(accountId);
  const [selected, setSelected] = useState(() => new Map());
  const locale = useMemo(() => {
    const current = selected.get(scope);
    return catalogs.locales.includes(current)
      ? current
      : localePreference(scope, catalogs, globalThis.navigator?.languages);
  }, [scope, catalogs, selected]);
  const updateLocale = useCallback(next => {
    if (saveLocalePreference(scope, next, catalogs)) {
      setSelected(previous => new Map(previous).set(scope, next));
    }
  }, [scope, catalogs]);

  useEffect(() => {
    if (!globalThis.document) return;
    const element = document.documentElement;
    const previous = element.lang;
    element.lang = locale;
    return () => { element.lang = previous; };
  }, [locale]);

  return useMemo(() => ({
    ...catalogs.forLocale(locale),
    formats: createLocaleFormatters(locale),
    locales: catalogs.locales,
    updateLocale
  }), [catalogs, locale, updateLocale]);
}
