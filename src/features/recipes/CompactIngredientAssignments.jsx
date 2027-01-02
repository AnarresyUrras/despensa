import { useEffect, useRef, useState } from 'react';
import { FormField } from '../../components/ui/FormField.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { IngredientStockSelection } from './IngredientStockSelection.jsx';
import { hasIngredientReference, matchesProductReference } from './recipeEquivalences.js';
import { matchRecipeIngredient } from './ingredientMatching.js';
import { excludesRecipeCost } from './recipeCostExclusions.js';
import { IngredientCostExclusion } from './IngredientCostExclusion.jsx';

export function CompactIngredientAssignments({ ingredients, stock, equivalences, onAssign, onReuse, onIgnoreCost, onQuantity, onRename, onRemove, openIndex, setOpenIndex, focusRequest, focusIngredientIndex, saveFocusedIngredient, t, formats }) {
  const [pendingOnly, setPendingOnly] = useState(false);
  const focusedRow=useRef(null);
  useEffect(()=>{
    const input=focusedRow.current?.querySelector(focusRequest?.field==='name'?'[data-recipe-name]':'[data-recipe-quantity]');
    if(input){
      input.scrollIntoView?.({block:'center'});
      input.focus({preventScroll:true});
    }
  },[focusRequest]);
  const count = index => formats.formatNumber(index + 1, { useGrouping: false });
  const rows = ingredients.map((ingredient, index) => {
    const linked = stock.find(item => item.id === ingredient.stockId && matchesProductReference(ingredient, item)) ??
      stock.find(item => matchesProductReference(ingredient, item));
    const match = !hasIngredientReference(ingredient) ? matchRecipeIngredient(ingredient, stock, equivalences) : null;
    return { ingredient, index, linked, suggestion: match?.candidates.length === 1 ? match.candidates[0] : null };
  });
  const pending = rows.filter(row => !row.linked).length;
  return <section className="structured-recipe-compact" aria-label={t('recipes.match.compactHeading')}>
    <div className="structured-recipe-compact-toolbar">
      <p role="status">{t('recipes.match.pendingCount', { pending: formats.formatNumber(pending), total: formats.formatNumber(rows.length) })}</p>
      <label className="structured-recipe-reuse"><input type="checkbox" checked={pendingOnly}
        onChange={event => setPendingOnly(event.target.checked)}/>{t('recipes.match.pendingOnly')}</label>
    </div>
    {rows.filter(row => !pendingOnly || !row.linked || openIndex === row.index).map(({ingredient,index,linked,suggestion}) => {
      const open = openIndex === index;
      const name = ingredient.name || t('recipes.cook.ingredient');
      const amount = [ingredient.qty, ingredient.unit].filter(Boolean).join(' ');
      return <div key={index} ref={index===focusRequest?.index ? focusedRow : undefined} className="structured-recipe-compact-row" data-linked={Boolean(linked)}>
        <div className="structured-recipe-compact-summary">
          <div className="structured-recipe-compact-name">
            <strong>{name}</strong>{amount && <small>{amount}</small>}
            <small>{linked ? t('recipes.match.linkedTo', { name: linked.name }) :
              hasIngredientReference(ingredient) ? t('recipes.match.notAvailable') : t('recipes.match.noneSelected')}</small>
            {excludesRecipeCost(ingredient) && <small>{t('recipeCost.ingredientExcluded')}</small>}
          </div>
          <Button variant="secondary" aria-expanded={open} aria-label={t('recipes.match.openAssignment', { index: count(index), name })}
            onClick={() => setOpenIndex(open ? null : index)}>{t(open ? 'recipes.match.closeAssignment' : linked ? 'recipes.match.changeAssignment' : 'recipes.match.assign')}</Button>
        </div>
        {!open && suggestion && <label className="structured-recipe-reuse structured-recipe-compact-suggestion">
          <input type="checkbox" checked={false}
            aria-label={t('recipes.match.acceptSuggestionIndexed', { index: count(index), name: suggestion.name })}
            onChange={event => {
              if (event.target.checked) {
                event.currentTarget.closest('.structured-recipe-compact-row')?.querySelector('button')?.focus();
                onAssign(index, suggestion.id);
                // Open the accepted row so the reuse preference can be changed;
                // do not lose the row if the pending-only filter is active.
                setOpenIndex(index);
              }
            }}/>
          <span>{t('recipes.match.suggested', { name: suggestion.name })}</span>
        </label>}
        {open && <div className="structured-recipe-compact-picker">
          {onRename && <FormField data-recipe-name label={t('recipes.editor.ingredient',{index:count(index)})} required value={ingredient.name} onChange={event=>onRename(index,event.target.value)}/>}
          {onQuantity && <div className="structured-recipe-quantity">
            <FormField data-recipe-quantity label={t('recipes.editor.qty',{index:count(index)})} value={ingredient.qty}
              placeholder={t('recipes.editor.qtyPlaceholder')} onChange={event=>onQuantity(index,{qty:event.target.value})}/>
            <FormField label={t('recipes.editor.unit',{index:count(index)})} value={ingredient.unit}
              placeholder={t('recipes.editor.unitPlaceholder')} onChange={event=>onQuantity(index,{unit:event.target.value})}/>
          </div>}
          <IngredientStockSelection ingredient={ingredient} index={index} stock={stock} equivalences={equivalences} searchable
            t={t} formats={formats} onChange={stockId => onAssign(index, stockId)} onReuse={reuseMapping => onReuse(index, reuseMapping)}/>
          <IngredientCostExclusion ingredient={ingredient} index={index} t={t} formats={formats}
            onChange={ignoreCost => onIgnoreCost(index,ignoreCost)}/>
          {onRemove && <Button variant="secondary" onClick={()=>onRemove(index)}>{t('recipes.editor.removeIngredient',{index:count(index)})}</Button>}
          {index===focusIngredientIndex && saveFocusedIngredient && <Button type="submit">{t('recipes.match.saveFocusedRecipe')}</Button>}
        </div>}
      </div>;
    })}
    {pendingOnly && !pending && openIndex === null && <p className="muted">{t('recipes.match.noPending')}</p>}
  </section>;
}
