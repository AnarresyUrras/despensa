import { describe, expect, test } from 'vitest';
import { createLocaleFormatters } from '../../src/i18n/index.js';
import { fmtDate } from '../../src/utils/dates.js';
import { euro } from '../../src/utils/prices.js';

describe('I18N-01B locale-aware display formatting', () => {
  test('matches the existing German date and EUR presentation', () => {
    const german = createLocaleFormatters('de-DE');
    expect(german.locale).toBe('de-DE');
    expect(german.formatDate('2026-01-03')).toBe('3.1.2026');
    expect(german.formatDate('2026-01-03')).toBe(fmtDate('2026-01-03'));
    expect(german.formatEur(12345.5)).toBe('12.345,50\u00a0€');
    expect(german.formatEur(12345.5)).toBe(euro(12345.5));
    expect(german.formatEur(0)).toBe(euro(0));
    expect(german.formatNumber(12345.6789)).toBe('12.345,679');
  });

  test('formats Spanish and English explicitly without changing the currency', () => {
    const spanish = createLocaleFormatters('es-ES');
    const usEnglish = createLocaleFormatters('en-US');
    const ukEnglish = createLocaleFormatters('en-GB');
    expect(spanish.formatDate('2024-02-29')).toBe('29/2/2024');
    expect(usEnglish.formatDate('2024-02-29')).toBe('2/29/2024');
    expect(ukEnglish.formatDate('2024-02-29')).toBe('29/02/2024');
    expect(spanish.formatNumber(12345.5)).toBe('12.345,5');
    expect(usEnglish.formatNumber(12345.5)).toBe('12,345.5');
    expect(spanish.formatEur(12345.5)).toBe('12.345,50\u00a0€');
    expect(usEnglish.formatEur(12345.5)).toBe('€12,345.50');
    expect(usEnglish.formatEur(-12345.5)).toBe('-€12,345.50');
    expect(spanish.formatEur(1.236)).toBe('1,24\u00a0€');
  });

  test('resolves a valid explicit locale and falls back to German instead of the host locale', () => {
    expect(createLocaleFormatters('eN-us').locale).toBe('en-US');
    for (const locale of [undefined, null, '', 'de_DE', 'zz-ZZ', ['en-US'], 123]) {
      const fallback = createLocaleFormatters(locale);
      expect(fallback.locale).toBe('de-DE');
      expect(fallback.formatNumber(1000.5)).toBe('1.000,5');
    }
  });

  test('formats canonical calendar days without interpreting them as local instants', () => {
    const german = createLocaleFormatters('de-DE');
    expect(german.formatDate('2024-02-29')).toBe('29.2.2024');
    expect(german.formatDate('2025-01-01')).toBe('1.1.2025');
    expect(german.formatDate('2011-12-30')).toBe('30.12.2011');
    expect(german.formatDate('0099-01-01')).toBe('1.1.99');
    expect(createLocaleFormatters('en-US-u-ca-buddhist').formatDate('2024-02-29'))
      .toBe('2/29/2024');
  });

  test('does not roll over impossible dates or interpret timestamps as calendar dates', () => {
    const { formatDate } = createLocaleFormatters('de-DE');
    for (const value of [
      undefined, null, '', '2023-02-29', '2024-02-30', '2024-04-31', '2024-13-01',
      '2024-04-00', '2024-02-1', '0000-01-01', '2024-02-29\n', '2024-02-29T23:59:59Z',
      new Date('2024-02-29'), 20240229
    ]) expect(formatDate(value)).toBe('');
  });

  test('localizes a compact weekday label without changing its canonical calendar day', () => {
    const german = createLocaleFormatters();
    expect(german.formatWeekdayDate('2026-01-03')).toBe('Sa, 03.01.');
    expect(createLocaleFormatters('es-ES').formatWeekdayDate('2026-01-03')).toBe('sáb, 03/01');
    expect(german.formatWeekdayDate('2024-02-30')).toBe('');
    expect(german.formatWeekdayDate('2026-01-03T23:30:00Z')).toBe('');
  });

  test('formats a timestamp in its display zone without shifting a date-only value', () => {
    const utc = createLocaleFormatters('de-DE', { timeZone: 'UTC' });
    const berlin = createLocaleFormatters('de-DE', { timeZone: 'Europe/Berlin' });
    const instant = '2026-01-03T23:30:00Z';
    expect(utc.formatTimestamp(instant, { dateOnly: true })).toBe('3.1.2026');
    expect(berlin.formatTimestamp(instant, { dateOnly: true })).toBe('4.1.2026');
    expect(berlin.formatTimestamp(instant)).toBe('04.01.2026, 00:30');
    expect(berlin.formatDate('2026-01-03')).toBe('3.1.2026');
    expect(berlin.formatTimestamp('not a timestamp')).toBe('');
    expect(berlin.formatTimestamp(null)).toBe('');
  });

  test('supports display precision and grouping without changing values or units', () => {
    const { formatNumber, formatEur } = createLocaleFormatters('de-DE');
    const canonical = Object.freeze({ amount: 12345.567, unit: 'g' });
    expect(formatNumber(canonical.amount, { maximumFractionDigits: 2, useGrouping: false }))
      .toBe('12345,57');
    expect(formatNumber(12, { minimumFractionDigits: 2 })).toBe('12,00');
    expect(formatNumber(canonical.amount, { maximumSignificantDigits: 4 })).toBe('12.350');
    expect(formatNumber(0)).toBe('0');
    expect(formatEur(0)).toBe('0,00\u00a0€');
    expect(canonical).toEqual({ amount: 12345.567, unit: 'g' });
  });

  test('does not coerce absent, localized or non-finite numeric values into display amounts', () => {
    const { formatNumber, formatEur } = createLocaleFormatters('de-DE');
    for (const value of [undefined, null, '', '1,25', '1.25', false, 1n, NaN, Infinity, -Infinity]) {
      expect(formatNumber(value)).toBe('');
      expect(formatEur(value)).toBe('');
    }
  });

  test('the language of one formatter does not leak into another', () => {
    const spanish = createLocaleFormatters('es-ES');
    const english = createLocaleFormatters('en-US');
    expect(spanish.formatNumber(12345.5)).toBe('12.345,5');
    expect(english.formatNumber(12345.5)).toBe('12,345.5');
    expect(spanish.formatNumber(12345.5)).toBe('12.345,5');
    expect(createLocaleFormatters().formatDate('2024-02-29')).toBe('29.2.2024');
  });
});
