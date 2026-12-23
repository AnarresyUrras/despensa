import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';
import { RecipeStockAssignment } from './RecipeStockAssignment.jsx';

export const cookingShortageKey = row => JSON.stringify([normalizeIngredientName(row.name), row.unit]);

const filters = [
  ['short', 'recipes.availability.short'],
  ['review', 'recipes.availability.review'],
  ['available', 'recipes.availability.available']
];

export function CookingIngredientReview({ id, open, rows, meal, stock, freezerLocations, shortages, onAdd, onAssign, tracking, onTrack, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const number = value => formats.formatNumber(value, { maximumSignificantDigits: 17, useGrouping: false });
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
      <div className="cooking-ingredient-filters" role="group" aria-label={t('recipes.availability.filters')}>
        {filters.map(([status, label]) => (
          <Button key={status} variant="ghost" aria-pressed={active === status}
            disabled={!counts[status]} onClick={() => setFilter(status)}>
            {t(label, { count: number(counts[status]) })}
          </Button>
        ))}
      </div>
      {onTrack && <div className="cooking-ingredient-shopping">
        <Button variant="secondary" disabled={tracking} onClick={() => { if (window.confirm(t('recipes.availability.trackConfirm'))) onTrack(); }}>
          {t(tracking ? 'recipes.availability.tracked' : 'recipes.availability.track')}
        </Button>
      </div>}
      {active === 'short' && eligible.size > 0 && (
        <div className="cooking-ingredient-shopping">
          <Button disabled={!selected.length} onClick={() => onAdd(selected)}>
            <ShoppingCart size={16} aria-hidden="true"/> {t('recipes.availability.add', { count: number(selected.length) })}
          </Button>
        </div>
      )}
      {onAssign && stock.length > 0 && active !== 'available' && (
        <small className="cooking-ingredient-assignment-hint muted">{t('recipes.availability.searchHint')}</small>
      )}
      <ul className="cook-ings cooking-ingredient-list" aria-label={t('recipes.availability.list')}>
        {visible.map(({ row, index }) => {
          const key = cookingShortageKey(row);
          const shoppingOption = row.status === 'short' && eligible.has(key) && !accountedFor.has(key);
          if (shoppingOption) accountedFor.add(key);
          return (
            <li key={index} className="cooking-ingredient-row" data-shopping-option={shoppingOption}>
              {shoppingOption && (
                <input type="checkbox" className="cooking-ingredient-checkbox"
                  aria-label={t('recipes.availability.select', { name: row.name })}
                  checked={!excluded.includes(key)} onChange={event => {
                    const checked = event.target.checked;
                    setExcluded(previous => checked ? previous.filter(item => item !== key) : [...previous, key]);
                  }}/>
              )}
              <div className="cooking-ingredient-content">
                <div className="cooking-ingredient-title">
                  <strong>{row.name}</strong>
                  {row.status === 'short' && <span className="cooking-ingredient-amount">{t('recipes.availability.missing', { amount: number(row.missing), unit: row.unit })}</span>}
                </div>
                {row.required !== null && (
                  <div className="cooking-ingredient-quantities">
                    <small>{t('recipes.availability.required', { amount: number(row.required), unit: row.unit })}</small>{' '}
                    <small>{t(row.estimated ? 'recipes.availability.estimated' : 'recipes.availability.stock', { amount: number(row.available), unit: row.unit })}</small>
                  </div>
                )}
                {row.status === 'review' && <small className="cooking-ingredient-review-note">{t('recipes.availability.checkQty')}</small>}
                {row.status === 'available' && <small className="cooking-ingredient-available-note">{t('recipes.availability.sufficient')}</small>}
              </div>
              {onAssign && (row.status !== 'available' || meal.recipeIngredients[index].stockId) && (
                <RecipeStockAssignment key={JSON.stringify([meal.id, meal.recipeIngredients[index].name])}
                  meal={meal} index={index} stock={stock} t={t} formats={formats} freezerLocations={freezerLocations} onAssign={onAssign} compact/>
              )}
            </li>
          );
        })}
      </ul>
      <small className="muted">{t('recipes.availability.packagesHint')}</small>
    </div>
  );
}
