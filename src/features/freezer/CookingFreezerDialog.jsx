import { useEffect, useRef, useState } from 'react';
import { Snowflake } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { cookingFreezerChoices } from './cookingDestination.js';
import { FreezerLevelButtons } from './FreezerLevelButtons.jsx';
import { freezerLevelCells } from './freezerLayoutRules.js';
import './cookingFreezerDialog.css';

export function CookingFreezerDialog({ details, layouts, disabled, onClose, onConfirm }) {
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
    <h2 id="cooking-freezer-title">Gefrierschrank auswählen</h2>
    <p>{details.mealName}</p>
    <p>{details.medium + details.small} Portionen einfrieren ({details.medium}× M · {details.small}× S)</p>
    <div className="cooking-freezer-choices" role="group" aria-label="Gefrierschränke">
      {choices.map(layout => <Button key={layout.id} variant={layout.id === selectedId ? 'primary' : 'secondary'}
        aria-label={layout.name} aria-pressed={layout.id === selectedId}
        disabled={disabled || !layout.available} onClick={() => { setSelectedId(layout.id); setLevel(0); setBoxId(null); }}>
        <Snowflake size={20} aria-hidden="true"/>
        <span>{layout.name}{layout.initialFreezing && <small>Standard zum Einfrieren</small>}</span>
      </Button>)}
    </div>
    {!selected && <p className="notice" role="status">Bitte einen Gefrierschrank mit verfügbaren Fächern auswählen.</p>}
    {selected && <>
      <h3>Fach auswählen</h3>
      <FreezerLevelButtons count={selected.levels} level={visibleLevel} onChange={setLevel} label="Ebene"/>
      <div className="cooking-freezer-grid" style={{ gridTemplateColumns: `repeat(${selected.columns}, minmax(0, 1fr))` }}>
        {freezerLevelCells(selected, visibleLevel).map(({ position, compartment }) =>
          compartment ? <Button key={compartment.id} variant={compartment.id === boxId ? 'primary' : 'secondary'}
            aria-label={`Fach auswählen: ${compartment.name}`} aria-pressed={compartment.id === boxId}
            disabled={disabled} onClick={() => setBoxId(compartment.id)}>{compartment.name}</Button>
          : <span key={`${position.row}:${position.column}`} aria-hidden="true"/>)}
      </div>
      {box && <p>Ausgewählt: {box.name} · Ebene {box.level + 1}</p>}
    </>}
    <div className="cooking-freezer-actions">
      <Button ref={cancelRef} variant="secondary" onClick={onClose}>Abbrechen</Button>
      <Button disabled={disabled || !box} onClick={() => onConfirm({ layoutId: selected.id, boxId: box.id })}>Einfrieren bestätigen</Button>
    </div>
  </dialog>;
}
