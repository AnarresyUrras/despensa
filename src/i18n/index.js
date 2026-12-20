import { de } from './locales/de.js';
import { createI18n } from './translator.js';

export { DEFAULT_LOCALE, createI18n } from './translator.js';
export const i18n = createI18n({ de }, { strict: import.meta.env?.DEV === true });
export const defaultTranslator = i18n.forLocale();
export { createLocaleFormatters } from './formatters.js';
