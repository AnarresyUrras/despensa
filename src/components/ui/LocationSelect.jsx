import { alphabetical } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';

// Options carry stable IDs; labels can be translated or renamed independently.
export function LocationSelect({ locations, groups, value, onChange, required = true, t: translator, ...props }) {
  const { t, formats } = useAppLocale(translator);
  const selected = locations.some(location => location.id === value) ? value : '';
  return (
    <select {...props} required={required} value={selected} onChange={onChange}>
      <option value="">{t('shared.location.placeholder')}</option>
      {groups ? groups.map(group => <optgroup key={group.id} label={group.label}>
        {group.options.map(location => <option key={location.id} value={location.id}>{location.displayName ?? location.name}</option>)}
      </optgroup>) : alphabetical(locations, formats.locale, location => location.displayName ?? location.name).map(location => <option key={location.id} value={location.id}>{location.displayName ?? location.name}</option>)}
    </select>
  );
}
