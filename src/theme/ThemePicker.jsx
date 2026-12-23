import { useSyncExternalStore } from 'react';
import { useAppLocale } from '../i18n/appLocale.js';
import { getThemeController } from './themePreference.js';

export function ThemePicker() {
  const { t } = useAppLocale();
  const controller = getThemeController();
  const preference = useSyncExternalStore(controller.subscribe, controller.getPreference);

  return <label className="theme-picker">
    {t('theme.label')}
    <select value={preference} onChange={event => controller.select(event.target.value)}>
      <option value="light">{t('theme.light')}</option>
      <option value="dark">{t('theme.dark')}</option>
      <option value="system">{t('theme.system')}</option>
    </select>
  </label>;
}
