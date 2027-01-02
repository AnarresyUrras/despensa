import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { estimateRecipeCost, recipeProductPricePlan } from './recipeCost.js';
import { ContextualProductPriceEditor } from '../catalog/ContextualProductPriceEditor.jsx';
import { RecipeCostStockAssignment } from './RecipeCostStockAssignment.jsx';
import './recipeCost.css';

// Display estimates only. Never book a purchase or imply an historical cost.
export function RecipeCost({ meal, context, servings, showBatch = false, diagnostics = false, equivalences = [], assignmentDisabled = false, onAssignRecipeStock, onIgnoreRecipeCost, onSaveProductPrice, onEditRecipeQuantity, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  if (!meal || isFreezerIngredient(meal) || context === undefined) return null;
  const result = estimateRecipeCost(meal, context, servings);
  const available = result?.complete && result.perServingCents !== null;
  const money = cents => cents === 0 ? t('recipeCost.lessThanCent', { amount: formats.formatEur(0.01) }) : formats.formatEur(cents / 100);
  // Incomplete evidence is not a price. Keep list/plan cards clean; only
  // recipe detail offers an intentionally collapsed calculation disclosure.
  const price = available ? <span className="recipe-cost" title={t('recipeCost.estimateHint')}>
    <strong>{t('recipeCost.perServing', { amount: money(result.perServingCents) })}</strong>
    {result.ignoredCount > 0 && <small>{t('recipeCost.excludedCount',{count:formats.formatNumber(result.ignoredCount)})}</small>}
    {result.usesRecipePackageMeasure && <small>{t(result.usesApproximateRecipePackageMeasure?'recipeCost.approximatePackageMeasure':'recipeCost.recipePackageMeasure')}</small>}
    {result.usesPreparedYield && <small>{t('recipeCost.preparedYield')}</small>}
    {result.usesAverageItemWeight && <small>{t('recipeCost.averageItemWeight')}</small>}
    {showBatch && <small>{t('recipeCost.batch', {
      count: formats.formatNumber(result.servings), amount: money(result.amountCents)
    })}</small>}
  </span> : null;
  if (available || !diagnostics) return price;
  const lines = result?.lines ?? [];
  const visible = lines.filter(line => line.status !== 'priced');
  return <details key={meal.id} className="recipe-cost-diagnostics">
    <summary>{t('recipeCost.calculate')}</summary>
    {!result ? <p>{t('recipeCost.unconfirmed')}</p> : !result.servings ? <p>{t('recipeCost.missingServings')}</p> :
      !lines.length ? <p>{t(result.ignoredCount ? 'recipeCost.allExcluded' : 'recipeCost.missingIngredients')}</p> : <>
        <p>{t('recipeCost.coverage', { priced: result.priced, total: result.count })}</p>
        <ul>{visible.map((line, index) => {
          const pricePlan=onSaveProductPrice && recipeProductPricePlan(meal.recipeIngredients?.[line.ingredientIndex],context,line);
          const canAssign = onAssignRecipeStock && Number.isInteger(line.ingredientIndex) && meal.recipeIngredients?.[line.ingredientIndex];
          return <li key={line.ingredientIndex ?? index}><span>{line.name}</span>
            {(!canAssign || line.reason !== 'product') && <small>{t('recipeCost.reason.' + (line.reason ?? 'price'))}</small>}
            {pricePlan && <ContextualProductPriceEditor key={'price:'+meal.id+':'+line.ingredientIndex+':'+pricePlan.product.id}
              {...pricePlan} disabled={assignmentDisabled} onSave={onSaveProductPrice} t={t} formats={formats}/>}
            {(!pricePlan || pricePlan.fields.resolveMismatch) && onEditRecipeQuantity && ['quantity','unit','price'].includes(line.reason) &&
              <Button variant="outline" disabled={assignmentDisabled} aria-label={t('recipeCost.editQuantityNamed',{name:line.name})}
                onClick={()=>onEditRecipeQuantity(line.ingredientIndex)}>{t('recipeCost.editQuantity')}</Button>}
            {canAssign && <RecipeCostStockAssignment key={`assign:${meal.id}:${line.ingredientIndex}`} meal={meal} index={line.ingredientIndex}
              products={context?.data?.products ?? []} stock={context?.data?.stock ?? []} equivalences={equivalences} disabled={assignmentDisabled} onAssign={onAssignRecipeStock} t={t} formats={formats}/>}
            {onIgnoreRecipeCost && Number.isInteger(line.ingredientIndex) && meal.recipeIngredients?.[line.ingredientIndex] &&
              <IgnoreCostAction key={`ignore:${meal.id}:${line.ingredientIndex}`} meal={meal} index={line.ingredientIndex}
                disabled={assignmentDisabled} onIgnore={onIgnoreRecipeCost} t={t} formats={formats}/>}
          </li>;
        })}</ul>
      </>}
    {result?.ignoredCount > 0 && <small>{t('recipeCost.excludedCount', { count: formats.formatNumber(result.ignoredCount) })}</small>}
  </details>;
}

function IgnoreCostAction({meal,index,disabled,onIgnore,t,formats}) {
  const [saving,setSaving]=useState(false);
  const [failed,setFailed]=useState(false);
  const busy=useRef(false);
  async function ignore() {
    if (disabled || busy.current) return;
    busy.current=true;setSaving(true);setFailed(false);
    try {
      if (!await onIgnore({mealId:meal.id,index,expectedIngredients:structuredClone(meal.recipeIngredients),ignoreCost:true})) setFailed(true);
    } catch {setFailed(true);}
    finally {busy.current=false;setSaving(false);}
  }
  return <div className="recipe-cost-ignore">
    <Button variant="outline" pending={saving} disabled={disabled || saving}
      aria-label={t('recipeCost.ignoreIngredientIndexed',{index:formats.formatNumber(index+1,{useGrouping:false}),name:meal.recipeIngredients[index].name})}
      onClick={ignore}>{t('recipeCost.ignoreIngredient')}</Button>
    {failed && <small role="alert">{t('recipes.library.saveFailed')}</small>}
  </div>;
}
