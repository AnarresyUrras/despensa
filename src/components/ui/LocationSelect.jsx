import { useAppLocale } from '../../i18n/appLocale.js';

// Options carry stable IDs; labels can be translated or renamed independently.
export function LocationSelect({ locations, value, onChange, required = true, t: translator, ...props }) {
  const { t } = useAppLocale(translator);
  const selected = locations.some(location => location.id === value) ? value : '';
  return (
    <select {...props} required={required} value={selected} onChange={onChange}>
      <option value="">{t('shared.location.placeholder')}</option>
      {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
    </select>
  );
}
