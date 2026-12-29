import { useEffect, useMemo, useState } from 'react';
import { consumptionCalendarDate } from '../../domain/inventory/consumptionRules.js';
import { useFoodBudgetSettings } from '../spending/useFoodBudgetSettings.js';
import { shoppingBudgetImpact, shoppingForecast } from './shoppingForecast.js';
import { Button } from '../../components/ui/Button.jsx';
import './shoppingForecast.css';

const label = (t, key, params) => t('shopping.forecast.' + key, params);
const eur = (formats, cents) => formats.formatEur(cents / 100);

function BasketComparison({ basket, kind, t, formats }) {
  return <div><span>{label(t, kind)}</span>
    <strong>{basket ? eur(formats, basket.subtotal) : '–'}</strong>
    {basket?.missing.length > 0 && <small>{label(t, 'missingCount', { count: basket.missing.length })}</small>}
  </div>;
}

export function ShoppingForecast({ data, items, context, purchases, budgetMonth, onNavigate, destination = 'spending', t, formats }) {
  const [preferred, setPreferred] = useState('best');
  const [day, setDay] = useState(consumptionCalendarDate);
  useEffect(() => {
    const refresh = () => setDay(consumptionCalendarDate());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  const ready = Boolean(context?.enabled && data?.storageVersion === 2 && data.householdId === context.householdId && context.pricingReady && context.voidsReady && context.promotionReady && context.pricing instanceof Map && context.voided instanceof Set);
  const { snapshot, problem } = useFoodBudgetSettings(ready ? context.client : null, context?.householdId);
  const forecast = useMemo(() => ready ? shoppingForecast({ data, items, pricing: context.pricing,
    voided: context.voided, promotions: context.promotions, today: day, preferred }) : null,
    [data, items, ready, context?.pricing, context?.voided, context?.promotions, day, preferred]);
  const impact = forecast && !problem && snapshot && Array.isArray(purchases)
    ? shoppingBudgetImpact({ data, purchases, forecast, settings: snapshot.settings,
      today: day, budgetMonth: budgetMonth ?? day.slice(0,7) }) : null;
  return <section className="card shopping-forecast" aria-label={label(t, 'heading')}>
    <h2>{label(t, 'heading')}</h2>
    {!forecast ? <p role="status">{label(t, 'unavailable')}</p> : <>
      {!forecast.count ? <p>{label(t,'empty')}</p> : <>
        <p className="shopping-forecast-total"><strong>{forecast.totalCents === null ? '–' : eur(formats, forecast.totalCents)}</strong>
          <span>{label(t, forecast.complete ? 'completeTotal' : 'partialTotal', { priced: forecast.priced, total: forecast.count })}</span></p>
        <p className="muted">{label(t,'estimateHint')}</p>
        {forecast.uncertain > 0 && <p className="muted">{label(t,'uncertain', { count: forecast.uncertain })}</p>}
        {forecast.tooManyStores && <p>{label(t,'storeLimit')}</p>}
        <div className="shopping-forecast-comparison">
          <BasketComparison kind="oneStore" basket={forecast.single} t={t} formats={formats}/>
          <BasketComparison kind="severalStores" basket={forecast.multi} t={t} formats={formats}/>
        </div>
        {forecast.single && forecast.multi && <label>{label(t, 'basketChoice')}
          <select value={preferred} onChange={event => setPreferred(event.target.value)}>
            <option value="best">{label(t,'best')}</option>
            <option value="single">{label(t,'oneStore')}</option>
            <option value="multi">{label(t,'severalStores')}</option>
          </select>
        </label>}
        <details className="shopping-forecast-details"><summary>{label(t,'breakdown')}</summary>
          {forecast.stores.map(store => <div key={store.key}>
            <p><b>{store.label}</b> · {eur(formats, store.total)}</p>
            <ul>{store.lines.map(line => <li key={line.item.id}>
              <b>{line.item.name}</b> · {eur(formats,line.total)}
              <small>{label(t,'packages', { count: line.packages, size: formats.formatNumber(line.observation.size), unit: line.unit === 'pieces' ? t('shopping.optimizer.pieces') : line.unit })}</small>
              <small>{line.observation.source === 'promotion'
                ? label(t,'promotion', { date: formats.formatDate(line.observation.validUntil) })
                : label(t,'historical', { date: formats.formatDate(line.observation.date) })}</small>
            </li>)}</ul>
          </div>)}
          {!!forecast.missing.length && <p>{label(t,'missing', { names: forecast.missing.map(row => row.item.name).join(', ') })}</p>}
        </details>
      </>}
      <div className="shopping-forecast-budget">
        <h3>{label(t,'budgetHeading')}</h3>
        {!impact ? <p>{label(t,'budgetUnavailable')}</p> : impact.status === 'complete' ? <>
          <p>{label(t,'plannedFood', { amount: eur(formats, impact.knownFoodCents) })}</p>
          <p><strong>{label(t,'balance',{amount:eur(formats,impact.remainingCents)})}</strong></p>
        </> : impact.status === 'partial' ? <>
          {impact.knownFoodCents !== null && <p>{label(t,'knownFood',{amount:eur(formats,impact.knownFoodCents)})}</p>}
          <p>{label(t,'partialBudget')}</p>
        </> : <p>{label(t,impact.status)}</p>}
      </div>
      {onNavigate && <Button variant="outline" onClick={onNavigate}>{label(t,destination === 'shopping' ? 'openShopping' : 'openSpending')}</Button>}
    </>}
  </section>;
}
