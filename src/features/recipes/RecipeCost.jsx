import { useAppLocale } from '../../i18n/appLocale.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { estimateRecipeCost } from './recipeCost.js';
import './recipeCost.css';

// Display estimates only. Never book a purchase or imply an historical cost.
export function RecipeCost({ meal, context, servings, showBatch = false, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  if (!meal || isFreezerIngredient(meal) || context === undefined) return null;
  const result = estimateRecipeCost(meal, context, servings);
  // Incomplete or unconfirmed evidence is not a price: omit the entire element.
  if (!result?.complete || result.perServingCents === null) return null;
  const money = cents => cents === 0 ? t('recipeCost.lessThanCent', { amount: formats.formatEur(0.01) }) : formats.formatEur(cents / 100);
  return <span className="recipe-cost" title={t('recipeCost.estimateHint')}>
    <strong>{t('recipeCost.perServing', { amount: money(result.perServingCents) })}</strong>
    {result.ignoredCount > 0 && <small>{t('recipeCost.excludedCount',{count:formats.formatNumber(result.ignoredCount)})}</small>}
    {showBatch && <small>{t('recipeCost.batch', {
      count: formats.formatNumber(result.servings), amount: money(result.amountCents)
    })}</small>}
  </span>;
}
