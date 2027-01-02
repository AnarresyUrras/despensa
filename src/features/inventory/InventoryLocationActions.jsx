import { useInventoryLocale } from './inventoryLocale.js';
import { useEffect, useId, useRef, useState } from 'react';
import { Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react';

// On desktop actions are visible; narrow screens use a disclosure.
export function InventoryLocationActions({ name, onScan, onAdd, onDelete, onRename, renameDisabled }) {
  const { t } = useInventoryLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    function closeOutside(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function run(action) {
    setOpen(false);
    if (open) triggerRef.current?.focus();
    action();
  }

  return (
    <div className="inventory-location-menu" ref={rootRef} onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }} onBlur={event => {
      if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button ref={triggerRef} type="button" className="secondary inventory-location-action inventory-location-menu-trigger"
        aria-label={t('inventory.location.actions', { name })} aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(previous => !previous)}>
        <Ellipsis size={20} aria-hidden="true"/>
      </button>
      {onAdd && <button type="button" className="secondary inventory-location-action inventory-location-add"
        title={t('inventory.entry.addAt', { name })} aria-label={t('inventory.entry.addAt', { name })}
        onClick={() => run(onAdd)}><Plus size={18} aria-hidden="true"/></button>}
      <div id={panelId} className="inventory-location-menu-panel" data-open={open}>
        {!onAdd && <button type="button" className="secondary inventory-location-action"
          title={t('inventory.location.scanTitle')} aria-label={t('inventory.location.scanNamed', { name })}
          onClick={() => run(onScan)}>
          <Plus size={18} aria-hidden="true"/><span className="inventory-mobile-label">{t('inventory.location.scan')}</span>
        </button>}
        {onRename && <button type="button" className="secondary inventory-location-action"
          disabled={renameDisabled} title={t('inventory.location.rename')} aria-label={t('inventory.location.renameNamed', { name })}
          onClick={() => run(onRename)}>
          <Pencil size={18} aria-hidden="true"/><span className="inventory-mobile-label">{t('inventory.location.rename')}</span>
        </button>}
        <button type="button" className="danger-icon inventory-location-action"
          title={t('inventory.location.deleteTitle')} aria-label={t('inventory.location.deleteNamed', { name })}
          onClick={() => run(onDelete)}>
          <Trash2 size={18} aria-hidden="true"/><span className="inventory-mobile-label">{t('inventory.stock.delete')}</span>
        </button>
      </div>
    </div>
  );
}
