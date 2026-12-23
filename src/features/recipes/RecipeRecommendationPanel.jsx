import { useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { recommendationIntentPlan } from '../shopping/linkedRecipeShopping.js';
import { recommendationShoppingEntries } from '../shopping/recommendationShopping.js';
import './recipeRecommendations.css';

export function RecommendationFilters({ settings, onChange }) {
  const { t } = useAppLocale();
  const change = key => event => onChange({ ...settings, [key]: event.target.value });
  return <section id="recipe-recommendation-filters" className="card recipe-recommendation-filters" aria-label={t('recipes.recommendations.filters')}>
    <p>{t('recipes.recommendations.intro')}</p>
    <div>
      <label>{t('recipes.recommendations.servings')}
        <input type="number" min="1" step="1" value={settings.servings} placeholder={t('recipes.recommendations.savedServings')} onChange={change('servings')}/>
      </label>
      <label>{t('recipes.recommendations.rank')}
        <select value={settings.sort} onChange={change('sort')}>
          <option value="availability">{t('recipes.recommendations.byAvailability')}</option>
          <option value="missing">{t('recipes.recommendations.byMissing')}</option>
          <option value="time">{t('recipes.recommendations.byTime')}</option>
          <option value="cost">{t('recipes.recommendations.byCost')}</option>
        </select>
      </label>
      <label>{t('recipes.recommendations.status')}
        <select value={settings.status} onChange={change('status')}>
          <option value="">{t('recipes.recommendations.all')}</option>
          <option value="ready">{t('recipes.recommendations.ready')}</option>
          <option value="partial">{t('recipes.recommendations.partial')}</option>
          <option value="review">{t('recipes.recommendations.review')}</option>
        </select>
      </label>
      <label>{t('recipes.recommendations.maxMissing')}
        <input type="number" min="0" step="1" value={settings.maxMissing} onChange={change('maxMissing')}/>
      </label>
      <label>{t('recipes.recommendations.maxMinutes')}
        <input type="number" min="1" step="1" value={settings.maxMinutes} onChange={change('maxMinutes')}/>
      </label>
    </div>
  </section>;
}

export function RecommendationSummary({ recommendation, live = false }) {
  const { t, formats } = useAppLocale();
  return <span className="recipe-recommendation-summary" data-status={recommendation.status} aria-live={live ? "polite" : undefined}>
    <strong>{t('recipes.recommendations.' + recommendation.status)}</strong>
    <span>{t('recipes.recommendations.coverage', { ready: formats.formatNumber(recommendation.ready), total: formats.formatNumber(recommendation.rows.length) })}</span>
  </span>;
}

export function RecommendationDetail({ recommendation, data, onAdd, disabled, selectedServings = null }) {
  const { t, formats } = useAppLocale();
  const [busy, setBusy] = useState(false);
  const number = value => formats.formatNumber(value, { maximumSignificantDigits: 12 });
  const units = unit => unit === 'Stk' ? t('recipes.recommendations.pieces') : unit;
  const quantity = (amount, unit) => amount === null ? t('recipes.recommendations.unknown') : number(amount) + ' ' + units(unit);
  const { meal, target, rows, reasonCounts, cost, prepMinutes, score } = recommendation;
  const normalized = data.storageVersion === 2;
  const linked = normalized ? recommendationIntentPlan(data, meal.id, selectedServings) : null;
  const savedIntent = meal.shoppingIntents?.find(source => source.id === 'recommendation');
  const entries = normalized ? linked?.shopping || [] : recommendationShoppingEntries(data, recommendation);
  const targetChanged = normalized && (!savedIntent || savedIntent.targetServings !== selectedServings);
  const displayEntries = normalized ? entries.map(change => change.next || { ...change.expected, qty: 0 }) : entries;
  const add = async () => {
    if (busy || disabled || !entries.length && !targetChanged) return;
    if (!window.confirm(t('recipes.recommendations.confirm', {
      entries: (normalized ? t('recipes.recommendations.savedTarget', { target: selectedServings ?? meal.recipeServings ?? t('recipes.recommendations.unknown') }) + ': ' : '') + (displayEntries.map(entry => entry.name + ': ' + quantity(entry.qty, entry.unit)).join(', ') || t('recipes.recommendations.noShortageTarget'))
    }))) return;
    setBusy(true);
    try { await onAdd({ mealId: meal.id, servings: normalized ? selectedServings : target, entries }); }
    finally { setBusy(false); }
  };
  return <section className="recipe-library-section recipe-recommendation-detail" aria-label={t('recipes.recommendations.heading')}>
    <h3>{t('recipes.recommendations.heading')}</h3>
    <RecommendationSummary recommendation={recommendation} live/>
    <p>{t('recipes.recommendations.metrics', {
      servings: target > 0 ? number(target) : t('recipes.recommendations.unknown'),
      points: formats.formatNumber(score, { maximumFractionDigits: 1 }),
      minutes: prepMinutes === null ? t('recipes.recommendations.unknown') : number(prepMinutes),
      cost: cost === null ? t('recipes.recommendations.unknown') : formats.formatEur(cost)
    })}</p>
    {(!Number.isSafeInteger(meal.recipeServings) || meal.recipeServings < 1) && <p className="muted">{t('recipes.recommendations.unknownYield')}</p>}
    {target !== meal.recipeServings && Number.isSafeInteger(meal.recipeServings) && <p className="muted">{t('recipes.recommendations.scaledPlan')}</p>}
    <details>
      <summary>{t('recipes.recommendations.explanation')}</summary>
      <p>{t('recipes.recommendations.scoreRule', { urgent: reasonCounts.urgent, soon: reasonCounts.soon, opened: reasonCounts.opened })}</p>
      <p className="muted">{t('recipes.recommendations.caveat')}</p>
    </details>
    {rows.length ? <ul className="recipe-recommendation-rows">{rows.map((row, index) => <li key={index}>
      <b>{row.name}</b>
      <span>{t('recipes.recommendations.required', { quantity: quantity(row.required, row.unit) })}</span>
      <span>{t('recipes.recommendations.available', { quantity: quantity(row.available, row.unit) })}</span>
      <span>{row.status === 'review' ? t('recipes.recommendations.reviewQuantity') : t('recipes.recommendations.missingQuantity', { quantity: quantity(row.missing, row.unit) })}</span>
      {row.reasons.includes('urgent') && <small>{t('recipes.recommendations.urgentReason')}</small>}
      {row.reasons.includes('soon') && <small>{t('recipes.recommendations.soonReason')}</small>}
      {row.reasons.includes('opened') && <small>{t('recipes.recommendations.openedReason')}</small>}
      {row.hasExcluded && <small>{t('recipes.recommendations.excluded')}</small>}
    </li>)}</ul> : <p>{t('recipes.recommendations.incomplete')}</p>}
    {savedIntent && <>
      <p className="muted">{t('recipes.recommendations.savedTarget', { target: savedIntent.targetServings ?? meal.recipeServings ?? t('recipes.recommendations.unknown') })}</p>
      <Button variant="outline" disabled={busy || disabled} onClick={async () => {
        if (!window.confirm(t('recipes.recommendations.stopShoppingConfirm'))) return;
        const stop = recommendationIntentPlan(data, meal.id, selectedServings, true);
        setBusy(true);
        try { await onAdd({ mealId: meal.id, servings: selectedServings, entries: stop.shopping, stop: true }); } finally { setBusy(false); }
      }}>{t('recipes.recommendations.stopShopping')}</Button>
    </>}
    {onAdd && (entries.length > 0 || targetChanged) && <div>
      <h4>{t('recipes.recommendations.shoppingHeading')}</h4>
      <ul>{displayEntries.map(entry => <li key={entry.id}>{entry.name}: {quantity(entry.qty, entry.unit)}</li>)}</ul>
      <p className="muted">{t('recipes.recommendations.shoppingNote')}</p>
      <Button disabled={busy || disabled} onClick={add}>{t(savedIntent ? 'recipes.recommendations.updateShopping' : 'recipes.recommendations.add')}</Button>
    </div>}
    {recommendation.short > 0 && !entries.length && <p className="muted">{t('recipes.recommendations.noNewShopping')}</p>}
  </section>;
}
