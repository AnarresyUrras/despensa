import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { estimateRecipeCost, recipeProductPricePlan } from './recipeCost.js';
import { ContextualProductPriceEditor } from '../catalog/ContextualProductPriceEditor.jsx';
import { RecipeCostStockAssignment } from './RecipeCostStockAssignment.jsx';
import { excludesRecipeCost } from './recipeCostExclusions.js';
import './recipeCost.css';

// Display estimates only. Never book a purchase or imply an historical cost.
export function RecipeCost({ meal, context, servings, showBatch = false, diagnostics = false, equivalences = [], assignmentDisabled = false, onAssignRecipeStock, onIgnoreRecipeCost, onSaveProductPrice, onEditRecipeQuantity, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const [openedExclusions, setOpenedExclusions] = useState(null);
  if (!meal || isFreezerIngredient(meal) || context === undefined) return null;
  const result = estimateRecipeCost(meal, context, servings);
  const available = result?.complete && result.perServingCents !== null;
  const exclusions = (Array.isArray(meal.recipeIngredients) ? meal.recipeIngredients : []).map((ingredient,index)=>({ingredient,index})).filter(({ingredient})=>excludesRecipeCost(ingredient));
  const canRestore = diagnostics && Boolean(onIgnoreRecipeCost) && exclusions.length > 0;
  const openExclusions = () => setOpenedExclusions(meal.id);
  const excludedActions = canRestore ? <details className="recipe-cost-exclusions" key={'excluded:'+meal.id} open={openedExclusions===meal.id}
    onToggle={event=>setOpenedExclusions(event.currentTarget.open ? meal.id : null)}>
    <summary>{t('recipeCost.excludedCount',{count:formats.formatNumber(exclusions.length)})}</summary>
    <ul>{exclusions.map(({ingredient,index})=><li key={index}><span>{ingredient.name}</span>
      <IgnoreCostAction meal={meal} index={index} ignoreCost={false} disabled={assignmentDisabled} onIgnore={onIgnoreRecipeCost} t={t} formats={formats}/>
    </li>)}</ul>
  </details> : null;
  const money = cents => cents === 0 ? t('recipeCost.lessThanCent', { amount: formats.formatEur(0.01) }) : formats.formatEur(cents / 100);
  // Incomplete evidence is not a price. Keep list/plan cards clean; only
  // recipe detail offers an intentionally collapsed calculation disclosure.
  const price = available ? <span className="recipe-cost" title={t('recipeCost.estimateHint')}>
    <strong>{t('recipeCost.perServing', { amount: money(result.perServingCents) })}</strong>
    {result.ignoredCount > 0 && !canRestore && <small>{t('recipeCost.excludedCount',{count:formats.formatNumber(result.ignoredCount)})}</small>}
    {result.usesRecipePackageMeasure && <small>{t(result.usesApproximateRecipePackageMeasure?'recipeCost.approximatePackageMeasure':'recipeCost.recipePackageMeasure')}</small>}
    {result.usesPreparedYield && <small>{t('recipeCost.preparedYield')}</small>}
    {result.usesSpoonWeight && <small>{t('recipeCost.spoonWeight')}</small>}
    {result.usesAverageItemWeight && <small>{t('recipeCost.averageItemWeight')}</small>}
    {showBatch && <small>{t('recipeCost.batch', {
      count: formats.formatNumber(result.servings), amount: money(result.amountCents)
    })}</small>}
  </span> : null;
  if (!diagnostics) return price;
  if (available) return <>{price}{excludedActions}</>;
  const lines = result?.lines ?? [];
  const visible = lines.filter(line => line.status !== 'priced');
  return <><details key={meal.id} className="recipe-cost-diagnostics">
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
            {(!pricePlan || pricePlan.fields.resolveMismatch || pricePlan.fields.spoonWeight) && onEditRecipeQuantity && ['quantity','unit','price'].includes(line.reason) &&
              <Button variant="outline" disabled={assignmentDisabled} aria-label={t('recipeCost.editQuantityNamed',{name:line.name})}
                onClick={()=>onEditRecipeQuantity(line.ingredientIndex)}>{t('recipeCost.editQuantity')}</Button>}
            {canAssign && <RecipeCostStockAssignment key={`assign:${meal.id}:${line.ingredientIndex}`} meal={meal} index={line.ingredientIndex}
              products={context?.data?.products ?? []} stock={context?.data?.stock ?? []} equivalences={equivalences} disabled={assignmentDisabled} onAssign={onAssignRecipeStock} t={t} formats={formats}/>}
            {onIgnoreRecipeCost && Number.isInteger(line.ingredientIndex) && meal.recipeIngredients?.[line.ingredientIndex] &&
              <IgnoreCostAction key={`ignore:${meal.id}:${line.ingredientIndex}`} meal={meal} index={line.ingredientIndex}
                disabled={assignmentDisabled} onIgnore={onIgnoreRecipeCost} onChanged={openExclusions} t={t} formats={formats}/>}
          </li>;
        })}</ul>
      </>}
    {result?.ignoredCount > 0 && !canRestore && <small>{t('recipeCost.excludedCount', { count: formats.formatNumber(result.ignoredCount) })}</small>}
  </details>{excludedActions}</>;
}

function IgnoreCostAction({meal,index,ignoreCost=true,disabled,onIgnore,onChanged,t,formats}) {
  const [saving,setSaving]=useState(false);
  const [failed,setFailed]=useState(false);
  const busy=useRef(false);
  async function ignore() {
    if (disabled || busy.current) return;
    busy.current=true;setSaving(true);setFailed(false);
    try {
      if (!await onIgnore({mealId:meal.id,index,expectedIngredients:structuredClone(meal.recipeIngredients),ignoreCost})) setFailed(true);
      else onChanged?.();
    } catch {setFailed(true);}
    finally {busy.current=false;setSaving(false);}
  }
  return <div className="recipe-cost-ignore">
    <Button variant="outline" pending={saving} disabled={disabled || saving}
      aria-label={t(ignoreCost?'recipeCost.ignoreIngredientIndexed':'recipeCost.includeIngredientIndexed',{index:formats.formatNumber(index+1,{useGrouping:false}),name:meal.recipeIngredients[index].name})}
      onClick={ignore}>{t(ignoreCost?'recipeCost.ignoreIngredient':'recipeCost.includeIngredient')}</Button>
    {failed && <small role="alert">{t('recipes.library.saveFailed')}</small>}
  </div>;
}
