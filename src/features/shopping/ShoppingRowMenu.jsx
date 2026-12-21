import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useId, useRef, useState } from 'react';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';

// A disclosure with ordinary buttons, not an ARIA application menu.
export function ShoppingRowMenu({ item, canEdit, canRemove = true, labelAsHide = false, disabled, onEdit, onRemove, t: translator }) {
  const { t } = useAppLocale(translator);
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

  if (!canEdit && !canRemove) return null;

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
        aria-label={t('shopping.menu.actions', { name: item.name })} aria-expanded={expanded}
        aria-controls={panelId} disabled={disabled}
        onClick={() => setOpen(previous => !previous)}
      >
        <Ellipsis size={20} aria-hidden="true"/>
      </button>
      <div id={panelId} className="shopping-row-menu-panel" hidden={!expanded}>
        {expanded && <>
          {canEdit && (
            <button type="button" title={t('shopping.menu.edit')} aria-label={t('shopping.menu.editItem', { name: item.name })}
              disabled={disabled} onClick={() => run(onEdit)}>
              <Pencil size={16} aria-hidden="true"/> {t('shopping.menu.edit')}
            </button>
          )}
          {canRemove && <button type="button" title={t(labelAsHide ? 'shopping.menu.hide' : 'shopping.menu.delete')} aria-label={t(labelAsHide ? 'shopping.menu.hideItem' : 'shopping.menu.removeItem', { name: item.name })}
            className="shopping-row-remove-action" disabled={disabled} onClick={() => run(onRemove)}>
            <Trash2 size={16} aria-hidden="true"/> {item.auto && !item.done ? t('shopping.menu.hide') : t('shopping.menu.remove')}
          </button>}
        </>}
      </div>
    </div>
  );
}
