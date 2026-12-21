import { describe, expect, test } from 'vitest';
import { createI18n, i18n } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { es } from '../../src/i18n/locales/es.js';

function placeholders(text) {
  return [...text.matchAll(/\{[a-z][A-Za-z0-9]*\}/gu)].map(match => match[0]).sort();
}

describe('reviewed Spanish catalog', () => {
  test('matches the German keys and interpolation tokens in every translated namespace', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(de).sort());
    for (const [section, entries] of Object.entries(es)) {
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

  test('preserves interpolated household names and handles Spanish singular, zero and plural', () => {
    const { t } = createI18n({ de, es }, { strict: true }).forLocale('es-ES');
    expect(t('shell.footer.household', { name: 'Unsere Küche' })).toBe('Hogar: Unsere Küche');
    expect(t('mealPlan.portions', { count: 1, amount: '1' })).toBe('1 ración');
    expect(t('mealPlan.portions', { count: 0, amount: '0' })).toBe('0 raciones');
    expect(t('mealPlan.portions', { count: 1.5, amount: '1,5' })).toBe('1,5 raciones');
    expect(t('sync.pendingOperations', { count: 2 })).toBe('2 operaciones pendientes');
  });

  test('resolves regional Spanish to the complete Spanish catalog', () => {
    expect(i18n.forLocale('es-ES').t('common.actions.cancel')).toBe('Cancelar');
  });
});
