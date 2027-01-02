import { alphabetical } from '../../utils/alphabetical.js';
import { colorLabel, furnitureLabel } from './kitchenLocale.js';
import { useInventoryLocale } from './inventoryLocale.js';
import { Check, Plus } from 'lucide-react';
import { KitchenFurnitureDrawing } from './KitchenFurnitureDrawing.jsx';
import { KITCHEN_OBJECT_TYPES, KITCHEN_STORAGE_TYPES } from './kitchenLayoutRules.js';
import { KITCHEN_PALETTE, KITCHEN_PRESETS } from './kitchenFurniturePresets.js';

export function KitchenFurnitureCatalog({ disabled, onAdd }) {
  const { t, formats } = useInventoryLocale();
  return <section className="kitchen-catalog" aria-label={t('inventory.kitchen.addFurniture')}>
    {['storage', 'objects', 'elements'].map(group => {
      const storage = group === 'storage';
      const label = t(storage ? 'inventory.kitchen.storage' : group === 'objects' ? 'inventory.kitchen.objects' : 'inventory.kitchen.elements');
      return (
        <div key={group}>
          <h3>{label}</h3>
          <div className="kitchen-preset-grid" role="group" aria-label={label}>
            {alphabetical(KITCHEN_PRESETS.filter(item => group === 'objects' ? KITCHEN_OBJECT_TYPES.includes(item.type) : !KITCHEN_OBJECT_TYPES.includes(item.type) && KITCHEN_STORAGE_TYPES.includes(item.type) === storage), formats.locale, item => furnitureLabel(t, item.type), item => item.type).map(item => {
              const name = furnitureLabel(t, item.type);
              return (
                <button key={item.type} type="button" className="secondary kitchen-preset" disabled={disabled}
                  aria-label={t('inventory.kitchen.addNamed', { name })} onClick={() => onAdd(item.type)}>
                  <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
                    <KitchenFurnitureDrawing item={{ ...item, x: (12 - item.width) / 2, y: (12 - item.height) / 2 }} showLabel={false}/>
                  </svg>
                  <span>{name}</span><Plus size={14} aria-hidden="true"/>
                </button>
              );
            })}
          </div>
        </div>
      );
    })}
  </section>;
}

export function KitchenColorPalette({ color, onChange }) {
  const { t } = useInventoryLocale();
  const colors = KITCHEN_PALETTE.some(item => item.color.toLowerCase() === color.toLowerCase())
    ? KITCHEN_PALETTE : [...KITCHEN_PALETTE, { color }];
  return <div className="kitchen-color-palette" role="group" aria-label={t('inventory.kitchen.colorLabel')}>
    <span>{t('inventory.kitchen.colorLabel')}</span>
    <div className="kitchen-color-grid">
      {colors.map(item => {
        const selected = item.color.toLowerCase() === color.toLowerCase();
        return <button key={item.color} type="button" className="secondary kitchen-color-option"
          aria-pressed={selected} onClick={() => onChange(item.color)}>
          <span className="kitchen-color-swatch" style={{ backgroundColor: item.color }} aria-hidden="true">
            {selected && <Check size={16}/>}
          </span>
          <span>{colorLabel(t, item.color)}</span>
        </button>;
      })}
    </div>
  </div>;
}
