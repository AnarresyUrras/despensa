import { freezerQuantity, useFreezerLocale } from './freezerLocale.js';

export function FreezerLevelButtons({ count, level, onChange, label, suffix = () => '', t, formats }) {
  const local = useFreezerLocale();
  const translate = t ?? local.t;
  const numberFormats = formats ?? local.formats;
  const levelName = index => count === 2
    ? translate(index === 0 ? 'freezer.layout.upper' : 'freezer.layout.lower')
    : translate('freezer.layout.levelNumber', { index: freezerQuantity(numberFormats, index + 1) });

  return <div className="freezer-level-selector" role="group" aria-label={label} style={{ margin: '8px 0' }}>
    <span>{label}</span>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {Array.from({ length: count }, (_, index) => <button key={index} type="button"
        className={index === level ? 'primary' : 'secondary'} aria-pressed={index === level}
        onClick={() => onChange(index)}>{levelName(index)}{suffix(index)}</button>)}
    </div>
  </div>;
}
