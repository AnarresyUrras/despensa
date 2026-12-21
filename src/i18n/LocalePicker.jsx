import { useAppLocale } from './appLocale.js';

function languageName(locale) {
  return new Intl.DisplayNames(locale, { type: 'language' }).of(locale);
}

export function LocalePicker() {
  const { t, locale, locales, updateLocale } = useAppLocale();
  if (locales.length < 2 || !updateLocale) return null;
  return <label>
    {t('locale.label')}
    <select value={locale} onChange={event => updateLocale(event.target.value)}>
      {locales.map(option => <option key={option} value={option} lang={option}>{languageName(option)}</option>)}
    </select>
  </label>;
}
