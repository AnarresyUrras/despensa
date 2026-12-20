import { describe, expect, test } from 'vitest';
import { DEFAULT_LOCALE, createI18n, i18n } from '../../src/i18n/index.js';

const fixture = {
  de: {
    common: {
      greeting: 'Hallo, {name}!',
      path: '{source} → {destination} ({source})',
      count: { one: '{count} Eintrag', other: '{count} Einträge' }
    },
    extra: { ready: 'Bereit' }
  },
  en: {
    common: {
      greeting: 'Hello, {name}!',
      count: { one: '{count} entry', other: '{count} entries' }
    }
  },
  'en-GB': {
    common: { greeting: 'Hi, {name}!' }
  },
  fr: {
    common: { greeting: 'Salut, {name} !' }
  },
  ar: {
    common: { count: { one: 'one', two: 'two', few: 'few', many: 'many', zero: 'zero', other: 'other' } }
  }
};

describe('I18N-01A translation infrastructure', () => {
  test('ships only German, without opting into the browser or document locale', () => {
    expect(DEFAULT_LOCALE).toBe('de');
    expect(i18n.locales).toEqual(['de']);
    const german = i18n.forLocale('es-ES');
    expect(german.locale).toBe('de');
    expect(german.t('common.actions.cancel')).toBe('Abbrechen');
    expect(german.t('sync.status.ready')).toBe('Synchronisiert');
    expect(german.t('sync.pendingOperations', { count: 2 })).toBe('2 ausstehende Vorgänge');
  });

  test('looks up namespaced keys and resolves canonical, parent and fallback locales', () => {
    const engine = createI18n(fixture);
    const regional = engine.forLocale('en-gb-u-nu-latn');
    expect(regional.locale).toBe('en-GB');
    expect(regional.t('common.greeting', { name: 'Byte' })).toBe('Hi, Byte!');
    expect(regional.t('common.count', { count: 2 })).toBe('2 entries');
    expect(regional.t('extra.ready')).toBe('Bereit');
    expect(engine.forLocale('en-NZ').locale).toBe('en');
    expect(engine.forLocale('xx-XX').locale).toBe('de');
    expect(engine.forLocale('de_DE').locale).toBe('de');
    expect(engine.forLocale().locale).toBe('de');
  });

  test('falls back to German for individual missing Spanish messages', () => {
    const engine = createI18n({ ...fixture, es: { common: { greeting: '¡Hola, {name}!' } } });
    const spanish = engine.forLocale('es-ES');
    expect(spanish.t('common.greeting', { name: 'Byte' })).toBe('¡Hola, Byte!');
    expect(spanish.t('extra.ready')).toBe('Bereit');
    expect(spanish.t('common.unknown')).toBe('Text nicht verfügbar');
  });

  test('uses safe display text for unknown and prototype keys in non-strict mode', () => {
    const german = createI18n(fixture).forLocale('de');
    for (const key of ['common.unknown', 'common.constructor', 'constructor.toString', 'toString']) {
      expect(german.t(key)).toBe('Text nicht verfügbar');
    }
  });

  test('diagnoses unresolved keys and invalid plural counts in strict mode', () => {
    const german = createI18n(fixture, { strict: true }).forLocale();
    expect(() => german.t('common.unknown')).toThrow(/Missing translation: common\.unknown/);
    expect(() => german.t('common.count')).toThrow(/Invalid plural count: common\.count/);
    expect(german.t('common.count', { count: 1 })).toBe('1 Eintrag');
  });

  test('interpolates own finite scalar values once without rewriting literal text', () => {
    const german = createI18n(fixture).forLocale('de');
    const raw = 'Frank $& {destination} <b>';
    expect(german.t('common.path', { source: raw, destination: 'TK' }))
      .toBe(raw + ' → TK (' + raw + ')');
    expect(german.t('common.greeting', { name: 0 })).toBe('Hallo, 0!');
    expect(german.t('common.greeting', {})).toBe('Hallo, {name}!');
    expect(german.t('common.greeting', Object.create({ name: 'inherited' })))
      .toBe('Hallo, {name}!');
    expect(german.t('common.greeting', { name: Infinity })).toBe('Hallo, {name}!');
  });

  test('selects plural rules for the language supplying the message', () => {
    const engine = createI18n(fixture);
    const german = engine.forLocale();
    expect(german.t('common.count', { count: 1 })).toBe('1 Eintrag');
    expect(german.t('common.count', { count: 1.5 })).toBe('1.5 Einträge');
    expect(german.t('common.count', { count: 0 })).toBe('0 Einträge');
    expect(engine.forLocale('en').t('common.count', { count: 1 })).toBe('1 entry');
    // French treats zero differently; a missing French message still follows German.
    expect(engine.forLocale('fr').t('common.count', { count: 0 })).toBe('0 Einträge');
    const arabic = engine.forLocale('ar');
    expect([0, 1, 2, 4, 17, 100].map(count => arabic.t('common.count', { count })))
      .toEqual(['zero', 'one', 'two', 'few', 'many', 'other']);
    expect(german.t('common.count', { count: '1' })).toBe('Text nicht verfügbar');
    expect(german.t('common.count')).toBe('Text nicht verfügbar');
    expect(german.t('common.count', Object.create({ count: 1 }))).toBe('Text nicht verfügbar');
  });

  test('uses the message other form when the selected category is not present', () => {
    const engine = createI18n({ ...fixture, en: { common: { count: { other: '{count} record(s)' } } } });
    expect(engine.forLocale('en').t('common.count', { count: 1 })).toBe('1 record(s)');
  });

  test('validates keys, message shape and interpolation variables against German', () => {
    const make = en => createI18n({ ...fixture, en });
    expect(() => make({ common: { typo: 'unknown key' } })).toThrow(/Unknown translation key/);
    expect(() => make({ common: { count: 'not a plural' } })).toThrow(/message type/);
    expect(() => make({ common: { count: { one: 'a record' } } })).toThrow(/other/);
    expect(() => make({ common: { count: { odd: 'wrong', other: 'records' } } })).toThrow(/plural category/);
    expect(() => make({ common: { greeting: 'Hello, {wrong}!' } })).toThrow(/placeholder/);
    expect(() => make({ common: { greeting: 'not {valid_name}' } })).toThrow(/placeholder/);
    expect(() => createI18n({ en: fixture.en })).toThrow(/German/);
    expect(() => createI18n({ de: { common: { 'Actions.Bad': 'wrong key form' } } }))
      .toThrow(/translation key/);
  });

  test('does not modify caller-owned resources or share a mutable active locale', () => {
    const resources = structuredClone(fixture);
    const engine = createI18n(resources);
    expect(resources).toEqual(fixture);
    const german = engine.forLocale('de');
    const english = engine.forLocale('en');
    resources.de.common.count.other = 'caller changed it';
    expect(english.t('common.greeting', { name: 'Pixel' })).toBe('Hello, Pixel!');
    expect(german.t('common.count', { count: 3 })).toBe('3 Einträge');
    expect(german.locale).toBe('de');
    expect(english.locale).toBe('en');
    expect(Object.isFrozen(engine.locales)).toBe(true);
    expect(Object.isFrozen(german)).toBe(true);
  });
});
