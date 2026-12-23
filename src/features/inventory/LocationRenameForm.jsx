import { useEffect, useRef, useState } from 'react';
import { useInventoryLocale } from './inventoryLocale.js';
import { locationRenameError } from '../../domain/pantryLocationRename.js';

export function LocationRenameForm({ draft, locations, legacy, onSave, onClose }) {
  const { t } = useInventoryLocale();
  const initialName = draft.displayName ?? draft.name;
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    if (name.trim() === initialName) {
      onClose();
      return;
    }
    const request = { locationId: draft.id, expectedName: draft.name, name: name.trim() };
    const validation = locationRenameError(locations, request, { legacy });
    if (validation) {
      setError(t(validation));
      return;
    }
    if (request.name === draft.name) {
      onClose();
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await onSave(request, onClose);
      if (!saved) setError(t('inventory.location.renameFailed'));
    } catch {
      setError(t('inventory.location.renameFailed'));
    } finally {
      setSaving(false);
    }
  }

  return <form className="card inventory-location-rename" aria-label={t('inventory.location.rename')} onSubmit={submit}>
    <h3>{t('inventory.location.renameNamed', { name: draft.qualifiedName ?? initialName })}</h3>
    <label>{t('inventory.location.renameName')}
      <input ref={inputRef} value={name} onChange={event => { setName(event.target.value); setError(''); }} disabled={saving}/>
    </label>
    {error && <p role="alert" className="inventory-consumption-error">{error}</p>}
    <div className="inventory-manual-actions">
      <button type="submit" className="primary" disabled={saving}>{t(saving ? 'common.actions.saving' : 'common.actions.save')}</button>
      <button type="button" className="secondary" disabled={saving} onClick={onClose}>{t('common.actions.cancel')}</button>
    </div>
  </form>;
}
