import { useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { FormField } from '../../components/ui/FormField.jsx';

export function RecipeStockAssignment({ meal, index, stock, onAssign, showRecipe = false, compact = false }) {
  const [expected, setExpected] = useState(null);
  const [stockId, setStockId] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const trigger = useRef(null);
  const panelId = useId();
  const ingredient = meal.recipeIngredients[index];
  const options = stock.filter(item => item.id);
  if (!options.length && !expected) return null;

  function close(restoreFocus) {
    setExpected(null);
    if (restoreFocus) trigger.current?.focus();
  }

  async function save() {
    if (busy.current || !expected || !options.some(item => item.id === stockId)) return;
    busy.current = true;
    setSaving(true);
    try {
      if (await onAssign({ mealId: meal.id, index, expectedIngredients: expected, stockId })) close(false);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <div className="dashboard-recipe-stock-assignment">
    <Button ref={trigger} variant="ghost" className="recipe-stock-trigger" title={compact ? 'Vorrat zuordnen' : undefined} aria-expanded={Boolean(expected)} aria-controls={panelId}
      aria-label={`Aus Vorrat auswählen: ${ingredient.name} – ${meal.name}`} disabled={saving}
      onClick={() => {
        if (expected) return close(true);
        setStockId(ingredient.stockId || '');
        setExpected(structuredClone(meal.recipeIngredients));
      }}>
      <Search size={compact ? 19 : 15} aria-hidden="true"/>
      {!compact && `Vorrat zuordnen${showRecipe ? ` · ${meal.name}` : ''}`}
    </Button>
    <div id={panelId} hidden={!expected}>
      {expected && <>
        <FormField as="select" label="Vorratsprodukt" value={stockId} disabled={saving}
          hint="Ändert nur diese Rezeptzutat, nicht die Vorratsmenge."
          onChange={event => setStockId(event.target.value)}>
          <option value="">Produkt auswählen</option>
          {options.map(item => <option key={item.id} value={item.id}>
            {[item.name, item.location, item.packSize && item.packUnit ? `${item.packSize} ${item.packUnit}` : ''].filter(Boolean).join(' · ')}
          </option>)}
        </FormField>
        <div className="dashboard-recipe-stock-actions">
          <Button onClick={save} pending={saving} disabled={!options.some(item => item.id === stockId)}>Zuordnung speichern</Button>
          <Button variant="secondary" disabled={saving} onClick={() => close(true)}>Abbrechen</Button>
        </div>
      </>}
    </div>
  </div>;
}
