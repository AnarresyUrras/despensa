import { useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';
import { RecipeStockAssignment } from './RecipeStockAssignment.jsx';

export const cookingShortageKey = row => JSON.stringify([normalizeIngredientName(row.name), row.unit]);

const filters = [
  ['short', 'Fehlt'],
  ['review', 'Prüfen'],
  ['available', 'Da']
];

export function CookingIngredientReview({ id, open, rows, meal, stock, freezerLocations, shortages, onAdd, onAssign }) {
  const [filter, setFilter] = useState(null);
  const [excluded, setExcluded] = useState([]);
  const counts = { short: 0, review: 0, available: 0 };
  rows.forEach(row => counts[row.status]++);
  const active = filter && counts[filter] ? filter : filters.find(([status]) => counts[status])?.[0];
  const visible = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.status === active);
  const eligible = new Set((shortages || []).map(cookingShortageKey));
  const selected = [...eligible].filter(key => !excluded.includes(key));
  const accountedFor = new Set();

  return (
    <div id={id} className="dashboard-cook-ingredients cooking-ingredient-review" hidden={!open}>
      <div className="cooking-ingredient-filters" role="group" aria-label="Zutaten filtern">
        {filters.map(([status, label]) => (
          <Button key={status} variant="ghost" aria-pressed={active === status}
            disabled={!counts[status]} onClick={() => setFilter(status)}>
            {label} ({counts[status]})
          </Button>
        ))}
      </div>
      {active === 'short' && eligible.size > 0 && (
        <div className="cooking-ingredient-shopping">
          <Button disabled={!selected.length} onClick={() => onAdd(selected)}>
            <ShoppingCart size={16} aria-hidden="true"/> Zur Einkaufsliste ({selected.length})
          </Button>
        </div>
      )}
      {onAssign && stock.length > 0 && active !== 'available' && (
        <small className="cooking-ingredient-assignment-hint muted">Über die Lupe in Vorrat und TK suchen.</small>
      )}
      <ul className="cook-ings cooking-ingredient-list" aria-label="Zutaten und Vorrat">
        {visible.map(({ row, index }) => {
          const key = cookingShortageKey(row);
          const shoppingOption = row.status === 'short' && eligible.has(key) && !accountedFor.has(key);
          if (shoppingOption) accountedFor.add(key);
          return (
            <li key={index} className="cooking-ingredient-row" data-shopping-option={shoppingOption}>
              {shoppingOption && (
                <input type="checkbox" className="cooking-ingredient-checkbox"
                  aria-label={`Für die Einkaufsliste auswählen: ${row.name}`}
                  checked={!excluded.includes(key)} onChange={event => {
                    const checked = event.target.checked;
                    setExcluded(previous => checked ? previous.filter(item => item !== key) : [...previous, key]);
                  }}/>
              )}
              <div className="cooking-ingredient-content">
                <div className="cooking-ingredient-title">
                  <strong>{row.name}</strong>
                  {row.status === 'short' && <span className="cooking-ingredient-amount">{row.missing} {row.unit} fehlen</span>}
                </div>
                {row.required !== null && (
                  <div className="cooking-ingredient-quantities">
                    <small>Rezept: {row.required} {row.unit}</small>
                    <small>Vorrat: {row.available} {row.unit}{row.estimated ? ' (geschätzt)' : ''}</small>
                  </div>
                )}
                {row.status === 'review' && <small className="cooking-ingredient-review-note">Menge prüfen</small>}
                {row.status === 'available' && <small className="cooking-ingredient-available-note">Ausreichend</small>}
              </div>
              {onAssign && row.status !== 'available' && (
                <RecipeStockAssignment key={JSON.stringify([meal.id, meal.recipeIngredients[index].name])}
                  meal={meal} index={index} stock={stock} freezerLocations={freezerLocations} onAssign={onAssign} compact/>
              )}
            </li>
          );
        })}
      </ul>
      <small className="muted">Beim Kochen werden passende ganze Packungen abgebucht.</small>
    </div>
  );
}
