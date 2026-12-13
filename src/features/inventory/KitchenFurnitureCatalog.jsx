import { Check, Plus } from 'lucide-react';
import { KitchenFurnitureDrawing } from './KitchenFurnitureDrawing.jsx';
import { KITCHEN_STORAGE_TYPES } from './kitchenLayoutRules.js';
import { KITCHEN_PALETTE, KITCHEN_PRESETS } from './kitchenFurniturePresets.js';

export function KitchenFurnitureCatalog({ disabled, onAdd }) {
  return <section className="kitchen-catalog" aria-label="Möbel hinzufügen">
    {['Stauraum', 'Küchenelemente'].map((label, index) => <div key={label}>
      <h3>{label}</h3>
      <div className="kitchen-preset-grid" role="group" aria-label={label}>
        {KITCHEN_PRESETS.filter(item => KITCHEN_STORAGE_TYPES.includes(item.type) === (index === 0)).map(item => (
          <button key={item.type} type="button" className="secondary kitchen-preset" disabled={disabled}
            aria-label={`${item.name} hinzufügen`} onClick={() => onAdd(item.type)}>
            <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
              <KitchenFurnitureDrawing item={{ ...item, x: (12 - item.width) / 2, y: (12 - item.height) / 2 }} showLabel={false}/>
            </svg>
            <span>{item.name}</span><Plus size={14} aria-hidden="true"/>
          </button>
        ))}
      </div>
    </div>)}
  </section>;
}

export function KitchenColorPalette({ color, onChange }) {
  const colors = KITCHEN_PALETTE.some(item => item.color.toLowerCase() === color.toLowerCase())
    ? KITCHEN_PALETTE : [...KITCHEN_PALETTE, { name: 'Bisherige Farbe', color }];
  return <div className="kitchen-color-palette" role="group" aria-label="Farbe">
    <span>Farbe</span>
    <div className="kitchen-color-grid">
      {colors.map(item => {
        const selected = item.color.toLowerCase() === color.toLowerCase();
        return <button key={item.color} type="button" className="secondary kitchen-color-option"
          aria-pressed={selected} onClick={() => onChange(item.color)}>
          <span className="kitchen-color-swatch" style={{ backgroundColor: item.color }} aria-hidden="true">
            {selected && <Check size={16}/>}
          </span>
          <span>{item.name}</span>
        </button>;
      })}
    </div>
  </div>;
}
