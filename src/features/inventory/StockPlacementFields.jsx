import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { STOCK_FREEZER_OPTION, stockPlacementOptions } from '../../domain/stockFreezerPlacement.js';
import { FreezerLocationPicker } from '../freezer/FreezerLocationPicker.jsx';

export function StockPlacementFields({ locations, layouts, selected, boxId, onSelect, onBox }) {
  return <>
    <label>Lagerort
      <LocationSelect locations={stockPlacementOptions(locations, layouts)} value={selected}
        onChange={event => onSelect(event.target.value)}/>
    </label>
    {selected === STOCK_FREEZER_OPTION && <FreezerLocationPicker layouts={layouts} box={boxId} visualOnly
      onChange={({ box }) => onBox(box)}/>}
  </>;
}
