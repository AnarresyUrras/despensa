import { ThemePicker } from '../theme/ThemePicker.jsx';
import { useAppLocale } from './appLocale.js';

function languageName(locale) {
  return new Intl.DisplayNames(locale, { type: 'language' }).of(locale);
}

export function LocalePicker() {
  const { t, locale, locales, updateLocale } = useAppLocale();
  return <div className="device-preferences">
    {locales.length >= 2 && updateLocale && <label>
      {t('locale.label')}
      <select value={locale} onChange={event => updateLocale(event.target.value)}>
        {locales.map(option => <option key={option} value={option} lang={option}>{languageName(option)}</option>)}
      </select>
    </label>}
    <ThemePicker/>
  </div>;
}
