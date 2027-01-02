import { useAppLocale } from '../../i18n/appLocale.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { estimateRecipeCost } from './recipeCost.js';
import { RecipeCostStockAssignment } from './RecipeCostStockAssignment.jsx';
import './recipeCost.css';

// Display estimates only. Never book a purchase or imply an historical cost.
export function RecipeCost({ meal, context, servings, showBatch = false, diagnostics = false, assignmentStock = [], equivalences = [], assignmentDisabled = false, onAssignRecipeStock, t: translator, formats: formatters }) {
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
          const canAssign = onAssignRecipeStock && Number.isInteger(line.ingredientIndex) && meal.recipeIngredients?.[line.ingredientIndex];
          return <li key={line.ingredientIndex ?? index}><span>{line.name}</span>
            {(!canAssign || line.reason !== 'product') && <small>{t('recipeCost.reason.' + (line.reason ?? 'price'))}</small>}
            {canAssign && <RecipeCostStockAssignment key={`${meal.id}:${line.ingredientIndex}`} meal={meal} index={line.ingredientIndex}
              stock={assignmentStock} equivalences={equivalences} disabled={assignmentDisabled} onAssign={onAssignRecipeStock} t={t} formats={formats}/>}
          </li>;
        })}</ul>
      </>}
    {result?.ignoredCount > 0 && <small>{t('recipeCost.excludedCount', { count: formats.formatNumber(result.ignoredCount) })}</small>}
  </details>;
}
