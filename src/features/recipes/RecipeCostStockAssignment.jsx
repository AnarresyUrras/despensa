import { useId, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { IngredientStockSelection } from './IngredientStockSelection.jsx';

// Pricing association is not a cooking allocation: linking a product must
// not require available stock or a measured ingredient, nor change quantities.
export function RecipeCostStockAssignment({ meal, index, stock, equivalences, onAssign, disabled, t, formats }) {
  const panelId = useId();
  const [expected, setExpected] = useState(null);
  const [stockId, setStockId] = useState('');
  const [reuseMapping, setReuseMapping] = useState(true);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const ingredient = expected?.[index] ?? meal.recipeIngredients[index];
  const selected = stock.find(item => item.id === stockId);
  const stale = expected !== null && JSON.stringify(expected) !== JSON.stringify(meal.recipeIngredients);
  function open() {
    setExpected(structuredClone(meal.recipeIngredients));
    const linked = stock.find(item => item.id === ingredient.stockId || (ingredient.productId && item.productId === ingredient.productId));
    setStockId(linked?.id ?? '');
    setReuseMapping(linked ? ingredient.reuseMapping !== false : true);
    setFailed(false);
  }
  function close() { setExpected(null); setFailed(false); }
  async function save() {
    if (disabled || busy.current || !selected || stale || !expected) return;
    busy.current = true; setSaving(true); setFailed(false);
    try {
      if (await onAssign({ mealId: meal.id, index, expectedIngredients: expected, stockId, reuseMapping })) close();
      else setFailed(true);
    } catch { setFailed(true); }
    finally { busy.current = false; setSaving(false); }
  }
  return <div className="recipe-cost-assignment">
    <Button variant="secondary" aria-expanded={Boolean(expected)} aria-controls={panelId} disabled={saving || disabled}
      aria-label={t('recipeCost.associateNamed',{name:ingredient.name})}
      onClick={expected ? close : open}>{t('recipeCost.associate')}</Button>
    {expected && <fieldset id={panelId} disabled={saving || stale || disabled}>
      <IngredientStockSelection ingredient={{ ...ingredient, stockId, reuseMapping }} index={index} stock={stock}
        equivalences={equivalences} searchable t={t} formats={formats} onReuse={setReuseMapping}
        onChange={id => { setStockId(id); setReuseMapping(true); setFailed(false); }}/>
      <Button onClick={save} disabled={!selected || stale} pending={saving}>{t('common.actions.save')}</Button>
    </fieldset>}
    {expected && <Button variant="ghost" disabled={saving} onClick={close}>{t('common.actions.cancel')}</Button>}
    {stale && <small role="alert">{t('recipes.library.changed')}</small>}
    {failed && <small role="alert">{t('recipes.library.saveFailed')}</small>}
  </div>;
}
