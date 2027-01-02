import { useInventoryLocale } from './inventoryLocale.js';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { STOCK_FREEZER_OPTION } from '../../domain/stockFreezerPlacement.js';
import { useId } from 'react';
import { pantryLocationOptions } from './pantryLocationOptions.js';
import { FreezerLocationPicker } from '../freezer/FreezerLocationPicker.jsx';

export function StockPlacementFields({ locations, layouts, kitchenLayout, selected, boxId, onSelect, onBox }) {
  const { t, formats } = useInventoryLocale();
  const groups = pantryLocationOptions(locations, layouts, kitchenLayout, t, formats.locale);
  const choices = groups.flatMap(group => group.options);
  const selectedLabel = groups.filter(group => group.id.startsWith('wall:')).flatMap(group => group.options).find(option => option.id === selected)?.name;
  const descriptionId = useId();
  return <>
    <div className="inventory-placement-field">
      <label>{t('inventory.form.location')}
        <LocationSelect locations={choices} groups={groups} t={t} value={selected}
          aria-describedby={selectedLabel ? descriptionId : undefined}
          onChange={event => onSelect(event.target.value)}/>
      </label>
      {selectedLabel && <small className="muted inventory-placement-description" id={descriptionId}>{selectedLabel}</small>}
    </div>
    {selected === STOCK_FREEZER_OPTION && <FreezerLocationPicker t={t} formats={formats} layouts={layouts} box={boxId} visualOnly
      onChange={({ box }) => onBox(box)}/>}
  </>;
}
