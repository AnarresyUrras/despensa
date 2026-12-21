import { describe, expect, test } from 'vitest';
import { createI18n, i18n } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { en } from '../../src/i18n/locales/en.js';

function placeholders(text) {
  return [...text.matchAll(/\{[a-z][A-Za-z0-9]*\}/gu)].map(match => match[0]).sort();
}

describe('reviewed English catalog', () => {
  test('matches the German keys and interpolation tokens in every translated namespace', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
    for (const [section, entries] of Object.entries(en)) {
      expect(Object.keys(entries).sort(), section).toEqual(Object.keys(de[section]).sort());
      for (const [key, message] of Object.entries(entries)) {
        const source = de[section][key];
        const fullKey = section + '.' + key;
        if (typeof source === 'string') {
          expect(typeof message, fullKey).toBe('string');
          expect(placeholders(message), fullKey).toEqual(placeholders(source));
        } else {
          for (const category of ['one', 'other']) {
            expect(placeholders(message[category]), fullKey).toEqual(placeholders(source[category]));
          }
        }
      }
    }
  });

  test('preserves interpolated household names and handles English singular, zero and plural', () => {
    const { t } = createI18n({ de, en }, { strict: true }).forLocale('en-GB');
    expect(t('shell.footer.household', { name: 'Unsere Küche' })).toBe('Household: Unsere Küche');
    expect(t('mealPlan.portions', { count: 1, amount: '1' })).toBe('1 portion');
    expect(t('mealPlan.portions', { count: 0, amount: '0' })).toBe('0 portions');
    expect(t('mealPlan.portions', { count: 1.5, amount: '1.5' })).toBe('1.5 portions');
    expect(t('sync.pendingOperations', { count: 2 })).toBe('2 pending actions');
  });

  test('resolves regional English to the complete English catalog', () => {
    expect(i18n.forLocale('en-GB').t('common.actions.cancel')).toBe('Cancel');
  });
});
