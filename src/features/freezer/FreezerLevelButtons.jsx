const levelName = (index, count) => count === 2
  ? (index === 0 ? 'Obere Ebene' : 'Untere Ebene')
  : `Ebene ${index + 1}`;

export function FreezerLevelButtons({ count, level, onChange, label, suffix = () => '' }) {
  return <div className="freezer-level-selector" role="group" aria-label={label} style={{ margin: '8px 0' }}>
    <span>{label}</span>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {Array.from({ length: count }, (_, index) => <button key={index} type="button"
        className={index === level ? 'primary' : 'secondary'} aria-pressed={index === level}
        onClick={() => onChange(index)}>{levelName(index, count)}{suffix(index)}</button>)}
    </div>
  </div>;
}
