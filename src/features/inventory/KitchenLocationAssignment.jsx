import { alphabetical } from '../../utils/alphabetical.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { inventoryQuantity, useInventoryLocale } from './inventoryLocale.js';
import { kitchenFurnitureName } from './kitchenPresentation.js';

// Existing mapping rules allow several cabinets to reference one Lagerort.
// Present shared assignments explicitly and change only the selected binding.
export function KitchenLocationAssignment({ session, layout, groups, onConfirm, onCancel, onCreateLocation, autoLocations = false, saving, error }) {
  const { t, formats } = useInventoryLocale();
  const [locationId, setLocationId] = useState('');
  const inputRef = useRef(null);
  const titleRef = useRef(null);
  useLayoutEffect(() => { (session.unlink ? titleRef : inputRef).current?.focus(); }, [session]);
  const currentWall = layout.walls.find(wall => wall.id === session.wallId);
  const currentFurniture = currentWall?.furniture.find(item => item.id === session.furnitureId);
  const displayName = currentFurniture ? kitchenFurnitureName(currentWall.name, currentFurniture.name) : session.name;
  const references = new Map();
  for (const wall of layout.walls) {
    for (const item of wall.furniture) {
      if (!item.locationId) continue;
      const names = references.get(item.locationId) ?? [];
      names.push(kitchenFurnitureName(wall.name, item.name));
      references.set(item.locationId, names);
    }
  }
  const options = groups.filter(group => !group.virtual && group.cat.id !== session.originalId);
  const unmapped = options.filter(group => !references.has(group.cat.id));
  const mapped = options.filter(group => references.has(group.cat.id));
  const option = group => {
    const count = group.items.length;
    const label = t('inventory.kitchen.locationSummary', {
      name: group.cat.canonicalName ?? group.cat.name,
      products: t('inventory.stock.productCount', { count, formattedCount: inventoryQuantity(formats, count) })
    });
    const assigned = references.get(group.cat.id);
    return <option key={group.cat.id} value={group.cat.id}>{assigned
      ? t('inventory.kitchen.assignmentShared', { location: label, furniture: assigned.join('; ') })
      : label}</option>;
  };
  return <form className="kitchen-assignment-form" aria-label={t('inventory.kitchen.assignmentFor', { name: displayName })}
    onSubmit={event => {
      event.preventDefault();
      if (!saving && (session.unlink || options.some(group => group.cat.id === locationId))) {
        onConfirm(session.unlink ? null : locationId);
      }
    }}>
    <fieldset disabled={saving} aria-busy={saving}>
      <h3 ref={titleRef} tabIndex={-1}>{t('inventory.kitchen.assignmentFor', { name: displayName })}</h3>
      {session.unlink ? <p>{t('inventory.kitchen.unlinkConfirm')}</p> : <>
        <label>{t('inventory.kitchen.assignLocation')}
          <select ref={inputRef} required value={locationId} onChange={event => setLocationId(event.target.value)}>
            <option value="">{t('inventory.kitchen.chooseLocation')}</option>
            {!!unmapped.length && <optgroup label={t('inventory.location.unmapped')}>{alphabetical(unmapped, formats.locale, group => group.cat.name, group => group.cat.id).map(option)}</optgroup>}
            {!!mapped.length && <optgroup label={t('inventory.location.mapped')}>{alphabetical(mapped, formats.locale, group => group.cat.name, group => group.cat.id).map(option)}</optgroup>}
          </select>
        </label>
        {session.isObject && onCreateLocation && <div>
          <button type="button" className="secondary" onClick={() => onCreateLocation()}>{t('inventory.kitchen.createObjectLocation')}</button>
          <p className="muted">{t('inventory.kitchen.createObjectLocationHint')}</p>
        </div>}
        {!options.length && <p>{t('inventory.kitchen.noAssignableLocations')}</p>}
        {references.has(locationId) && <p>{t('inventory.kitchen.sharedAssignmentHint')}</p>}
      </>}
      <p className="muted">{t(autoLocations && session.originalId && !session.unlink ? 'inventory.kitchen.autoLocationReplacement' : 'inventory.kitchen.mappingOnly')}</p>
      {error && <p role="alert" className="kitchen-editor-error">{error}</p>}
      <div className="kitchen-editor-actions">
        <button type="submit" className="primary" disabled={!session.unlink && !options.some(group => group.cat.id === locationId)}>
          {t(session.unlink ? 'inventory.kitchen.unlinkLocation' : 'inventory.kitchen.confirmAssignment')}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>{t('common.actions.cancel')}</button>
      </div>
    </fieldset>
  </form>;
}
