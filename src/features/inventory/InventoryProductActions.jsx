import { useEffect, useId, useRef, useState } from 'react';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';

// Native disclosure buttons keep secondary actions accessible without a floating menu.
export function InventoryProductActions({ name, onEdit, onDelete }) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!expanded) return undefined;
    function closeOutside(event) {
      if (!rootRef.current?.contains(event.target)) setExpanded(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [expanded]);

  function close() {
    setExpanded(false);
    triggerRef.current?.focus();
  }

  function run(action) {
    close();
    action();
  }

  return (
    <div
      className="inventory-product-actions" ref={rootRef}
      onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          close();
        }
      }}
      onBlur={event => {
        if (expanded && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setExpanded(false);
        }
      }}
    >
      <button
        ref={triggerRef} type="button" className="inventory-product-actions-trigger"
        aria-label={`${name} Aktionen`} aria-expanded={expanded} aria-controls={panelId}
        onClick={() => setExpanded(previous => !previous)}
      >
        <Ellipsis size={20} aria-hidden="true"/>
      </button>
      <div id={panelId} className="inventory-product-actions-panel" hidden={!expanded}>
        {expanded && (
          <>
            <button type="button" title="Bearbeiten" aria-label={`${name} bearbeiten`} onClick={() => run(onEdit)}>
              <Pencil size={16} aria-hidden="true"/> Bearbeiten
            </button>
            <button type="button" title="Löschen" aria-label={`${name} löschen`} className="inventory-product-delete" onClick={() => run(onDelete)}>
              <Trash2 size={16} aria-hidden="true"/> Löschen
            </button>
          </>
        )}
      </div>
    </div>
  );
}
