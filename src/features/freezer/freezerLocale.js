import { useAppLocale } from '../../i18n/appLocale.js';
import { createContext, useContext } from 'react';
import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';

export const freezerLocaleDefaults = { t: defaultTranslator.t, formats: defaultFormatters };
export const FreezerLocale = createContext(null);

export function useFreezerLocale() {
  const app = useAppLocale();
  return useContext(FreezerLocale) ?? app;
}

const quantityOptions = { useGrouping: false, maximumSignificantDigits: 17 };
export function freezerQuantity(formats, value) {
  return Number.isFinite(value) ? formats.formatNumber(value, quantityOptions) : String(value ?? '');
}
