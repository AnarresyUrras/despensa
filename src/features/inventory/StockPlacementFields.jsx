import { useInventoryLocale } from './inventoryLocale.js';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { STOCK_FREEZER_OPTION, stockPlacementOptions } from '../../domain/stockFreezerPlacement.js';
import { FreezerLocationPicker } from '../freezer/FreezerLocationPicker.jsx';

export function StockPlacementFields({ locations, layouts, selected, boxId, onSelect, onBox }) {
  const { t, formats } = useInventoryLocale();
  const choices = stockPlacementOptions(locations, layouts).map(option => {
    if (option.id === STOCK_FREEZER_OPTION) return { ...option, name: t('inventory.location.freezerCompartment') };
    // Only the synthetic display alias is translated, never a stored name.
    const original = locations.find(location => location.id === option.id);
    return original && option !== original
      ? { ...option, name: t('inventory.location.freezerWithoutBox') } : option;
  });
  return <>
    <label>{t('inventory.form.location')}
      <LocationSelect locations={choices} t={t} value={selected}
        onChange={event => onSelect(event.target.value)}/>
    </label>
    {selected === STOCK_FREEZER_OPTION && <FreezerLocationPicker t={t} formats={formats} layouts={layouts} box={boxId} visualOnly
      onChange={({ box }) => onBox(box)}/>}
  </>;
}
