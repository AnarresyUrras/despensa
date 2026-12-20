import { unavailableTranslation } from './locales/de.js';

export const DEFAULT_LOCALE = 'de';

const namespacePattern = /^[a-z][A-Za-z0-9]*$/u;
const localKeyPattern = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/u;
const tokenPattern = /\{([a-z][A-Za-z0-9]*)\}/gu;
const pluralCategories = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function localeName(value) {
  if (typeof value !== 'string' || value === '') return null;
  try {
    return new Intl.Locale(value).baseName;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function inspectTemplate(template, key) {
  if (typeof template !== 'string' || template.trim() === '') {
    throw new TypeError('Expected a non-empty translation for ' + key);
  }
  if (/[{}]/u.test(template.replace(tokenPattern, ''))) {
    throw new TypeError('Invalid placeholder in ' + key);
  }
  return [...template.matchAll(tokenPattern)].map(match => match[1]);
}

function compileMessage(message, key) {
  if (typeof message === 'string') {
    return { template: message, placeholders: new Set(inspectTemplate(message, key)) };
  }

  if (!isPlainObject(message) || !Object.hasOwn(message, 'other')) {
    throw new TypeError('Expected a translation or plural form with other for ' + key);
  }
  const forms = new Map();
  const placeholders = new Set();
  for (const [category, template] of Object.entries(message)) {
    if (!pluralCategories.has(category)) {
      throw new TypeError('Invalid plural category for ' + key);
    }
    for (const token of inspectTemplate(template, key)) placeholders.add(token);
    forms.set(category, template);
  }
  return { forms, placeholders };
}

function compileNamespaces(namespaces, locale) {
  if (!isPlainObject(namespaces)) throw new TypeError('Invalid namespaces for ' + locale);
  const compiled = new Map();
  for (const [namespace, messages] of Object.entries(namespaces)) {
    if (!namespacePattern.test(namespace) || !isPlainObject(messages)) {
      throw new TypeError('Invalid translation namespace for ' + locale);
    }
    for (const [localKey, message] of Object.entries(messages)) {
      const key = namespace + '.' + localKey;
      if (!localKeyPattern.test(localKey)) throw new TypeError('Invalid translation key ' + key);
      compiled.set(key, compileMessage(message, key));
    }
  }
  return compiled;
}

function ownValue(params, key) {
  if (!params || !Object.hasOwn(params, key)) return undefined;
  return params[key];
}

function interpolate(template, params) {
  return template.replace(tokenPattern, (token, key) => {
    const value = ownValue(params, key);
    return typeof value === 'string' || Number.isFinite(value) ? String(value) : token;
  });
}

// Copies the translation tables into private lookup maps. Neither loading a
// catalog nor binding a translator sets a global, browser or household locale.
export function createI18n(resources, { strict = false } = {}) {
  if (!isPlainObject(resources) || !Object.hasOwn(resources, DEFAULT_LOCALE)) {
    throw new TypeError('A German fallback catalog is required');
  }

  const catalogs = new Map();
  for (const [locale, namespaces] of Object.entries(resources)) {
    if (localeName(locale) !== locale || !Intl.PluralRules.supportedLocalesOf(locale).length) {
      throw new TypeError('Invalid or unsupported translation locale: ' + locale);
    }
    catalogs.set(locale, compileNamespaces(namespaces, locale));
  }

  const defaults = catalogs.get(DEFAULT_LOCALE);
  if (!defaults.size) throw new TypeError('The German fallback catalog must contain messages');

  for (const [locale, messages] of catalogs) {
    if (locale === DEFAULT_LOCALE) continue;
    for (const [key, message] of messages) {
      const fallback = defaults.get(key);
      if (!fallback) throw new TypeError('Unknown translation key ' + key + ' in ' + locale);
      if (Boolean(fallback.forms) !== Boolean(message.forms)) {
        throw new TypeError('Wrong message type for ' + key + ' in ' + locale);
      }
      if ([...message.placeholders].some(token => !fallback.placeholders.has(token))) {
        throw new TypeError('Unknown placeholder for ' + key + ' in ' + locale);
      }
    }
  }

  function translationFailure(reason, key) {
    if (strict) throw new TypeError(reason + ': ' + String(key));
    return unavailableTranslation;
  }

  const pluralRules = new Map();
  const locales = Object.freeze([...catalogs.keys()]);
  function forLocale(requested) {
    const chain = [];
    let candidate = localeName(requested);
    while (candidate) {
      if (catalogs.has(candidate)) chain.push(candidate);
      const separator = candidate.lastIndexOf('-');
      candidate = separator === -1 ? null : candidate.slice(0, separator);
    }
    if (!chain.includes(DEFAULT_LOCALE)) chain.push(DEFAULT_LOCALE);

    function t(key, params) {
      for (const messageLocale of chain) {
        const message = catalogs.get(messageLocale).get(key);
        if (!message) continue;
        if (!message.forms) return interpolate(message.template, params);

        const count = ownValue(params, 'count');
        if (!Number.isFinite(count)) return translationFailure('Invalid plural count', key);

        if (!pluralRules.has(messageLocale)) {
          pluralRules.set(messageLocale, new Intl.PluralRules(messageLocale, { maximumFractionDigits: 20 }));
        }
        const category = pluralRules.get(messageLocale).select(count);
        return interpolate(message.forms.get(category) ?? message.forms.get('other'), params);
      }
      return translationFailure('Missing translation', key);
    }

    return Object.freeze({ locale: chain[0], t });
  }

  return Object.freeze({ locales, forLocale });
}
