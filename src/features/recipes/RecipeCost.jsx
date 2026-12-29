import { useAppLocale } from '../../i18n/appLocale.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { estimateRecipeCost } from './recipeCost.js';
import './recipeCost.css';

// Display estimates only. Never book a purchase or imply an historical cost.
export function RecipeCost({ meal, context, servings, showBatch = false, compact = false, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  if (!meal || isFreezerIngredient(meal) || context === undefined) return null;
  const result = estimateRecipeCost(meal, context, servings);
  if (!result) return <small className="recipe-cost muted">{t('recipeCost.unconfirmed')}</small>;
  const money = cents => cents === 0 ? t('recipeCost.lessThanCent', { amount: formats.formatEur(0.01) }) : formats.formatEur(cents / 100);
  if (result.complete && result.perServingCents !== null) return <span className="recipe-cost" title={t('recipeCost.estimateHint')}>
    <strong>{t('recipeCost.perServing', { amount: money(result.perServingCents) })}</strong>
    {showBatch && <small>{t('recipeCost.batch', {
      count: formats.formatNumber(result.servings), amount: money(result.amountCents)
    })}</small>}
  </span>;
  const missing = [...new Set(result.lines.filter(line => line.status === 'missing').map(line => line.name).filter(Boolean))];
  const stale = [...new Set(result.lines.filter(line => line.status === 'stale').map(line => line.name).filter(Boolean))];
  if (compact) return <small className="recipe-cost muted">{t(result.servings === null ? 'recipeCost.missingServings' :
    result.count === 0 ? 'recipeCost.missingIngredients' : 'recipeCost.coverage', { priced: result.priced, total: result.count })}</small>;
  return <span className="recipe-cost muted">
    <small>{t('recipeCost.unavailable')}</small>
    {result.servings === null ? <small>{t('recipeCost.missingServings')}</small>
      : result.count === 0 ? <small>{t('recipeCost.missingIngredients')}</small>
      : <>
        {missing.length > 0 && <small>{t('recipeCost.missingPrices', { ingredients: missing.join(', ') })}</small>}
        {stale.length > 0 && <small>{t('recipeCost.stalePrices', { ingredients: stale.join(', ') })}</small>}
      </>}
  </span>;
}
