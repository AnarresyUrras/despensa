import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import App from '../../src/App.jsx';
import { AppLocale, useLocalePreference } from '../../src/i18n/appLocale.js';
import { createI18n, i18n } from '../../src/i18n/index.js';
import { LocalePicker } from '../../src/i18n/LocalePicker.jsx';
import { localePreference, localePreferenceKey } from '../../src/i18n/localePreference.js';
import { de } from '../../src/i18n/locales/de.js';

const es = { locale: { label: 'Idioma' }, household: { 'settings.heading': 'Ajustes' },
  dashboard: { 'header.title': 'Resumen' } };
const catalogs = createI18n({ de, es }, { strict: true });

function Probe({ account }) {
  const locale = useLocalePreference(account, catalogs);
  return <AppLocale.Provider value={locale}><LocalePicker/><p>{locale.locale}</p></AppLocale.Provider>;
}

test('isolate saved account choices from guests and other accounts; restore them on switching or reload', () => {
  const guest = localePreferenceKey(null);
  const a = localePreferenceKey('fictional-178-a');
  const b = localePreferenceKey('fictional-178-b');
  for (const key of [guest, a, b]) localStorage.setItem(key, 'de');
  try {
    const { rerender, unmount } = render(<Probe account="fictional-178-a"/>);
    fireEvent.change(screen.getByLabelText('Sprache'), { target: { value: 'es' } });
    expect(document.documentElement.lang).toBe('es');
    expect(screen.getByLabelText('Idioma').value).toBe('es');
    rerender(<Probe account="fictional-178-b"/>);
    expect(screen.getByLabelText('Sprache').value).toBe('de');
    rerender(<Probe account={null}/>);
    expect(document.documentElement.lang).toBe('de');
    unmount();
    render(<Probe account="fictional-178-a"/>);
    expect(screen.getByLabelText('Idioma').value).toBe('es');
    expect(localStorage.getItem(b)).toBe('de');
    expect(localStorage.getItem(guest)).toBe('de');
  } finally {
    for (const key of [guest, a, b]) localStorage.removeItem(key);
  }
});

test('saved preference wins over browser languages; unsupported locales and storage errors fall back', () => {
  const scope = localePreferenceKey(null);
  expect(localePreference(scope, catalogs, ['es-MX'], { getItem: () => 'de' })).toBe('de');
  expect(localePreference(scope, catalogs, ['es-MX'], { getItem: () => 'en-US' })).toBe('es');
  expect(localePreference(scope, i18n, ['es-MX'], { getItem() { throw new Error('denied'); } })).toBe('es');
  expect(localePreference(scope, i18n, ['zz-ZZ'], { getItem() { throw new Error('denied'); } })).toBe('de');
});

test('switches settings and overview with test resources, then restores Spanish with the real catalog', () => {
  const key = localePreferenceKey(null);
  localStorage.setItem(key, 'de');
  try {
    const { unmount } = render(<App localeCatalogs={catalogs}/>);
    const nav = () => within(screen.getByRole('navigation', { name: 'Hauptnavigation' }));
    fireEvent.click(nav().getByRole('button', { name: 'Einstellungen' }));
    fireEvent.change(screen.getByLabelText('Sprache'), { target: { value: 'es' } });
    expect(screen.getByRole('heading', { name: 'Ajustes' })).toBeTruthy();
    fireEvent.click(nav().getByRole('button', { name: 'Übersicht' }));
    expect(screen.getByRole('heading', { name: 'Resumen' })).toBeTruthy();
    unmount();
    render(<App/>);
    const spanishNav = within(screen.getByRole('navigation', { name: 'Navegación principal' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Hoy', exact: true })).toBeTruthy();
    fireEvent.click(spanishNav.getByRole('button', { name: 'Ajustes' }));
    expect(screen.getByRole('combobox', { name: 'Idioma' }).value).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  } finally {
    localStorage.removeItem(key);
  }
});
