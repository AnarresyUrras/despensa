import { createContext, useContext } from 'react';
import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';

export const freezerLocaleDefaults = { t: defaultTranslator.t, formats: defaultFormatters };
export const FreezerLocale = createContext(freezerLocaleDefaults);

export function useFreezerLocale() {
  return useContext(FreezerLocale);
}

const quantityOptions = { useGrouping: false, maximumSignificantDigits: 17 };
export function freezerQuantity(formats, value) {
  return Number.isFinite(value) ? formats.formatNumber(value, quantityOptions) : String(value ?? '');
}
