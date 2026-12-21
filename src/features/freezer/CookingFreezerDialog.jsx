import { freezerQuantity, useFreezerLocale } from './freezerLocale.js';
import { useEffect, useRef, useState } from 'react';
import { Snowflake } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { cookingFreezerChoices } from './cookingDestination.js';
import { FreezerLevelButtons } from './FreezerLevelButtons.jsx';
import { freezerLevelCells } from './freezerLayoutRules.js';
import './cookingFreezerDialog.css';

export function CookingFreezerDialog({ details, layouts, unifiedPortions = false, disabled, onClose, onConfirm, t: translator, formats: numberFormats }) {
  const local = useFreezerLocale();
  const t = translator ?? local.t;
  const formats = numberFormats ?? local.formats;
  const quantity = value => freezerQuantity(formats, value);
  const choices = cookingFreezerChoices(layouts);
  const [selectedId, setSelectedId] = useState(() =>
    choices.find(layout => layout.available && layout.initialFreezing)?.id ??
    choices.find(layout => layout.available && layout.preferred)?.id ??
    choices.find(layout => layout.available)?.id ?? null);
  const selected = choices.find(layout => layout.id === selectedId && layout.available);
  const [level, setLevel] = useState(0);
  const [boxId, setBoxId] = useState(null);
  const box = selected?.compartments.find(box => box.id === boxId);
  const visibleLevel = Math.min(level, (selected?.levels ?? 1) - 1);
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    cancelRef.current?.focus();
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return <dialog ref={dialogRef} className="card cooking-freezer-dialog" aria-labelledby="cooking-freezer-title"
    aria-modal="true" onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2 id="cooking-freezer-title">{t('freezer.cooking.choose')}</h2>
    <p>{details.mealName}</p>
    <p>{t(unifiedPortions ? 'freezer.cooking.totalSummary' : 'freezer.cooking.summary', { count: quantity(details.medium + details.small), medium: quantity(details.medium), small: quantity(details.small) })}</p>
    <div className="cooking-freezer-choices" role="group" aria-label={t('freezer.cooking.freezers')}>
      {choices.map(layout => <Button key={layout.id} variant={layout.id === selectedId ? 'primary' : 'secondary'}
        aria-label={layout.name} aria-pressed={layout.id === selectedId}
        disabled={disabled || !layout.available} onClick={() => { setSelectedId(layout.id); setLevel(0); setBoxId(null); }}>
        <Snowflake size={20} aria-hidden="true"/>
        <span>{layout.name}{layout.initialFreezing && <small>{t('freezer.cooking.standard')}</small>}</span>
      </Button>)}
    </div>
    {!selected && <p className="notice" role="status">{t('freezer.cooking.unavailable')}</p>}
    {selected && <>
      <h3>{t('freezer.cooking.chooseBox')}</h3>
      <FreezerLevelButtons count={selected.levels} level={visibleLevel} onChange={setLevel} t={t} formats={formats} label={t('freezer.layout.level')}/>
      <div className="cooking-freezer-grid" style={{ gridTemplateColumns: `repeat(${selected.columns}, minmax(0, 1fr))` }}>
        {freezerLevelCells(selected, visibleLevel).map(({ position, compartment }) =>
          compartment ? <Button key={compartment.id} variant={compartment.id === boxId ? 'primary' : 'secondary'}
            aria-label={t('freezer.cooking.chooseNamedBox', { name: compartment.name })} aria-pressed={compartment.id === boxId}
            disabled={disabled} onClick={() => setBoxId(compartment.id)}>{compartment.name}</Button>
          : <span key={`${position.row}:${position.column}`} aria-hidden="true"/>)}
      </div>
      {box && <p>{t('freezer.cooking.selected', { name: box.name, level: quantity(box.level + 1) })}</p>}
    </>}
    <div className="cooking-freezer-actions">
      <Button ref={cancelRef} variant="secondary" onClick={onClose}>{t('common.actions.cancel')}</Button>
      <Button disabled={disabled || !box} onClick={() => onConfirm({ layoutId: selected.id, boxId: box.id })}>{t('freezer.cooking.confirm')}</Button>
    </div>
  </dialog>;
}
