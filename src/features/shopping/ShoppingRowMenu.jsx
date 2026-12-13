import { useEffect, useId, useRef, useState } from 'react';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';

// A disclosure with ordinary buttons, not an ARIA application menu.
export function ShoppingRowMenu({ item, canEdit, disabled, onEdit, onRemove }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelId = useId();
  const expanded = open && !disabled;

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!expanded) return undefined;
    function closeOutside(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [expanded]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function run(action) {
    if (disabled) return;
    close();
    action();
  }

  return (
    <div
      className="shopping-row-menu" ref={rootRef}
      onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          close();
        }
      }}
      onBlur={event => {
        if (expanded && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef} type="button" className="shopping-row-menu-trigger"
        aria-label={item.name + ' Aktionen'} aria-expanded={expanded}
        aria-controls={panelId} disabled={disabled}
        onClick={() => setOpen(previous => !previous)}
      >
        <Ellipsis size={20} aria-hidden="true"/>
      </button>
      <div id={panelId} className="shopping-row-menu-panel" hidden={!expanded}>
        {expanded && <>
          {canEdit && (
            <button type="button" title="Bearbeiten" aria-label={item.name + ' bearbeiten'}
              disabled={disabled} onClick={() => run(onEdit)}>
              <Pencil size={16} aria-hidden="true"/> Bearbeiten
            </button>
          )}
          <button type="button" title="Löschen" aria-label={item.name + ' entfernen'}
            className="shopping-row-remove-action" disabled={disabled} onClick={() => run(onRemove)}>
            <Trash2 size={16} aria-hidden="true"/> {item.auto && !item.done ? 'Ausblenden' : 'Entfernen'}
          </button>
        </>}
      </div>
    </div>
  );
}
