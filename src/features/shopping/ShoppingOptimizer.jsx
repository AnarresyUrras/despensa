import { useState } from 'react';
import { planShoppingRecommendation, optimizeShopping, MAX_STORES } from '../../domain/shoppingOptimizer.js';
import { consumptionCalendarDate } from '../../domain/inventory/consumptionRules.js';
import { useHouseholdConsumptionRules } from '../inventory/useHouseholdConsumptionRules.js';
import { catalogCents } from '../catalog/normalizedOffers.js';

const key = (t, message, params) => t('shopping.optimizer.' + message, params);
const number = (formats, amount) => formats.formatNumber(amount, { maximumFractionDigits: 3 });
const money = (formats, cents) => formats.formatEur(cents / 100);
const unitLabel = (t, unit) => unit === 'pieces' ? key(t, 'pieces') : unit;
const physical = (t, formats, amount, unit) => number(formats, amount) + ' ' + unitLabel(t, unit);

function PriceDetail({ line, t, formats }) {
  const { observation } = line;
  return (
    <small className="optimizer-detail">
      {key(t, 'observation', { shop: observation.retailer.label, date: formats.formatDate(observation.date),
        source: key(t, observation.source === 'catalog' ? 'sourceCatalog' : 'sourcePurchase'),
        age: number(formats, observation.ageDays) })}
      {' · '}{key(t, 'unitPrice', {
        amount: money(formats, Math.round(observation.unitCents)),
        unit: observation.unit === 'pieces' ? key(t, 'onePiece') : observation.unit === 'g' ? 'kg' : 'l'
      })}
      {!observation.fresh && <> · <strong>{key(t, 'stale')}</strong></>}
    </small>
  );
}

function Basket({ basket, kind, t, formats, onReview, disabled, canApply }) {
  return (
    <section className="optimizer-basket" aria-label={key(t, kind)}>
      <h3>{key(t, kind)}</h3>
      {!basket ? <p>{key(t, 'noBasket')}</p> : <>
        <p><strong>{key(t, basket.missing.length ? 'partialTotal' : 'completeTotal', { amount: money(formats, basket.total) })}</strong>
          <small className="optimizer-detail">{key(t, 'tripTotal', {
            products: money(formats, basket.subtotal), trips: money(formats, basket.trips)
          })}</small>
        </p>
        <ul className="optimizer-lines">
          {basket.lines.map(line => (
            <li key={line.item.id}>
              <b>{line.item.name}</b>
              <span className="optimizer-detail">{key(t, 'packagePlan', {
                count: number(formats, line.packages), size: physical(t, formats, line.observation.size, line.unit),
                amount: money(formats, line.total)
              })}</span>
              <span className="optimizer-detail">{key(t, 'requirement', {
                amount: physical(t, formats, line.required, line.unit), excess: physical(t, formats, line.excess, line.unit)
              })}{line.assumedPackages && ' · ' + key(t, 'packageAssumption')}</span>
              <PriceDetail line={line} t={t} formats={formats}/>
              {line.targetMet !== null && <small className="optimizer-detail">{key(t, line.targetMet ? 'targetMet' : 'targetMissed')}</small>}
              {line.estimatedSavings !== null && <small className="optimizer-detail">
                {key(t, 'estimatedSavings', { amount: money(formats, line.estimatedSavings) })}
              </small>}
              {line.excess > 0 && <small className="optimizer-detail">{key(t, line.bulk === 'uncertain' ? 'excessUncertain' : 'rounded')}</small>}
              {!line.expected && <small className="optimizer-detail">{key(t, 'unpersisted')}</small>}
            </li>
          ))}
        </ul>
        {basket.missing.length > 0 && <p className="optimizer-detail">
          {key(t, 'missingItems', { names: basket.missing.map(line => line.item.name).join(', ') })}
        </p>}
        <button type="button" className="secondary" disabled={disabled || !canApply}
          onClick={onReview}>{key(t, 'review')}</button>
      </>}
    </section>
  );
}

export function ShoppingOptimizer({ data, items, context, recommendationRead, disabled, t, formats }) {
  const [expanded, setExpanded] = useState(false);
  const [storeExclusions, setStoreExclusions] = useState(new Set());
  const [maxStores, setMaxStores] = useState('2');
  const [extraCost, setExtraCost] = useState('0.00');
  const [limits, setLimits] = useState(new Map());
  const [review, setReview] = useState(null);
  const [status, setStatus] = useState('');
  const [selectedIds, setSelectedIds] = useState(new Set());
  const day = consumptionCalendarDate();
  const forecast = useHouseholdConsumptionRules({ client: context.client, householdId: data.householdId,
    enabled: expanded, available: context.enabled, inventoryVersion: data.stock });
  const priceReady = context.pricingReady;
  const voided = context.voidsReady ? context.voided : null;
  const args = { data, items, pricing: priceReady ? context.pricing : new Map(), voided, today: day,
    maxStores: Number(maxStores), extraTripCents: catalogCents(extraCost),
    limits, forecastRules: forecast.confirmed ? forecast.rules : null };
  const preliminary = expanded ? optimizeShopping({ ...args, allowedStores: new Set() }) : null;
  const allowed = new Set((preliminary?.stores ?? []).map(store => store.key).filter(store => !storeExclusions.has(store)));
  const result = expanded ? optimizeShopping({ ...args, allowedStores: allowed }) : null;
  const plans = recommendationRead.plans;
  const canWrite = Boolean(!disabled && priceReady && context.voidsReady && recommendationRead.ready && context.onApply);
  const reviewEntries = basket => (basket?.lines ?? []).map(line => planShoppingRecommendation(line,
    plans?.get(line.item.id) ?? null)).filter(Boolean);
  const singleEntries = reviewEntries(result?.single);
  const multiEntries = reviewEntries(result?.multi);
  const currentChoices = review?.kind === 'single' ? singleEntries : multiEntries;
  const unchanged = Boolean(review && JSON.stringify(currentChoices) === review.signature);
  const chosen = currentChoices.filter(entry => selectedIds.has(entry.id));
  const completeBaskets = [result?.single, result?.multi].filter(basket => basket && !basket.missing.length);
  const saving = completeBaskets.length === 2 ? Math.max(0, completeBaskets[0].total - completeBaskets[1].total) : null;

  function changeLimit(id, field, value) {
    setLimits(previous => new Map(previous).set(id, { ...previous.get(id), [field]: value }));
  }
  function beginReview(kind, entries) {
    setStatus('');
    setSelectedIds(new Set(entries.map(entry => entry.id)));
    setReview({ kind, signature: JSON.stringify(entries), entries });
  }
  function confirm() {
    if (!canWrite || !unchanged || !chosen.length) return;
    const entries = chosen;
    setStatus('saving');
    void Promise.resolve(context.onApply({ entries }, () => {
      recommendationRead.refresh();
      setReview(null);
      setStatus('saved');
    })).then(ok => { if (!ok) { recommendationRead.refresh(); setStatus('changed'); } }, () => {
      recommendationRead.refresh();
      setStatus('changed');
    });
  }
  return (
    <details className="card shopping-optimizer" onToggle={event => {
      setExpanded(event.currentTarget.open);
      if (!event.currentTarget.open) setReview(null);
    }}>
      <summary>{key(t, 'heading')}</summary>
      {expanded && <>
        <p>{key(t, 'description')}</p>
        {!priceReady || !context.voidsReady ? <p role="status">{key(t, 'pricesUnavailable')}</p> : <>
          <div className="optimizer-controls">
            <label>{key(t, 'maxStores')}
              <select value={maxStores} onChange={event => setMaxStores(event.target.value)}>
                {Array.from({ length: MAX_STORES }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
              </select>
            </label>
            <label>{key(t, 'tripCost')}
              <input type="number" min="0" max="100000" step="0.01" value={extraCost} onChange={event => setExtraCost(event.target.value)}/>
            </label>
          </div>
          {result.stores.length > 0 && <fieldset className="optimizer-stores"><legend>{key(t, 'stores')}</legend>
            {result.stores.map(store => <label key={store.key}>
              <input type="checkbox" checked={!storeExclusions.has(store.key)} onChange={event => {
                const checked = event.target.checked;
                setStoreExclusions(previous => { const next = new Set(previous);
                  if (checked) next.delete(store.key); else next.add(store.key); return next;
                });
              }}/>{store.label}
            </label>)}
          </fieldset>}
          {result.options.length > 0 && <details className="optimizer-constraints">
            <summary>{key(t, 'quantityConstraints')}</summary>
            <p>{key(t, 'constraintDescription')}</p>
            {result.options.filter(line => line.product && line.unit && !line.reason?.includes('overlap')).map(line => (
              <fieldset key={line.item.id} className="optimizer-constraint-row">
                <legend>{line.item.name}</legend>
                <label>{key(t, 'capacity', { unit: unitLabel(t, line.unit) })}
                  <input type="number" min="0" step="any" value={limits.get(line.item.id)?.space ?? ''}
                    onChange={event => changeLimit(line.item.id, 'space', event.target.value)}/>
                </label>
                <label>{key(t, 'expiry')}
                  <input type="date" min={day} value={limits.get(line.item.id)?.expiry ?? ''}
                    onChange={event => changeLimit(line.item.id, 'expiry', event.target.value)}/>
                </label>
                <small className="optimizer-detail">{key(t, 'knownStock', {
                  amount: line.constraints.current === null ? key(t, 'unknown') : physical(t, formats, line.constraints.current, line.unit)
                })}</small>
                <small className="optimizer-detail">{key(t, 'forecast', {
                  amount: line.constraints.forecast === null ? key(t, 'unknown') : physical(t, formats, line.constraints.forecast, line.unit)
                })}</small>
              </fieldset>
            ))}
          </details>}
          {!result.valid && <p role="status">{key(t, 'invalidCost')}</p>}
          {result.tooManyStores && <p role="status">{key(t, 'tooManyStores')}</p>}
          {!result.options.length && <p>{key(t, 'empty')}</p>}
          {result.options.length > 0 && result.valid && !result.tooManyStores && <>
            <Basket basket={result.single} kind="single" t={t} formats={formats} disabled={!canWrite}
              canApply={singleEntries.length > 0} onReview={() => beginReview('single', singleEntries)}/>
            {Number(maxStores) > 1 && <Basket basket={result.multi} kind="multi" t={t} formats={formats} disabled={!canWrite}
              canApply={multiEntries.length > 0} onReview={() => beginReview('multi', multiEntries)}/>}
            {saving !== null && <p>{key(t, 'tripSavings', { amount: money(formats, saving) })}</p>}
            {result.singles?.length > 1 && <details className="optimizer-constraints">
              <summary>{key(t, 'allSingleStores')}</summary>
              <ul className="optimizer-lines">{result.singles.map(basket => (
                <li key={basket.stores[0]}>
                  <b>{result.stores.find(store => store.key === basket.stores[0])?.label}</b>
                  <span className="optimizer-detail">{key(t, basket.missing.length ? 'partialTotal' : 'completeTotal',
                    { amount: money(formats, basket.total) })}</span>
                  {basket.missing.length > 0 && <span className="optimizer-detail">{key(t, 'missingItems',
                    { names: basket.missing.map(line => line.item.name).join(', ') })}</span>}
                </li>
              ))}</ul>
            </details>}
            {result.options.some(line => line.available.some(option => !option.observation.fresh || option.bulk === 'blocked')) &&
              <details className="optimizer-constraints">
                <summary>{key(t, 'excludedOptions')}</summary>
                <ul className="optimizer-lines">{result.options.flatMap(line =>
                  line.available.filter(option => !option.observation.fresh || option.bulk === 'blocked').map(option => (
                    <li key={line.item.id + ':' + option.observation.referenceId}>
                      <b>{line.item.name} · {physical(t, formats, option.observation.size, line.unit)}</b>
                      <PriceDetail line={option} t={t} formats={formats}/>
                      {option.bulk === 'blocked' && <small className="optimizer-detail">{key(t, 'quantityConstraint')}</small>}
                    </li>
                  )))}</ul>
              </details>}
          </>}
          {result.options.some(line => line.reason) && <section className="optimizer-basket">
            <h3>{key(t, 'unknownPrices')}</h3>
            <ul className="optimizer-lines">{result.options.filter(line => line.reason).map(line => (
              <li key={line.item.id}><b>{line.item.name}: </b>{key(t, line.reason)}
                {line.available.filter(option => !option.observation.fresh || option.bulk === 'blocked').map(option =>
                  <PriceDetail key={option.observation.referenceId} line={option} t={t} formats={formats}/>)}
              </li>
            ))}</ul>
          </section>}
          {!recommendationRead.ready && <p role="status">{key(t, 'plansUnavailable')}</p>}
          {review && <section className="optimizer-basket" aria-label={key(t, 'confirmation')}>
            <h3>{key(t, 'confirmation')}</h3><p>{key(t, 'confirmationHint')}</p>
            {!unchanged && <p role="status">{key(t, 'changed')}</p>}
            <fieldset className="optimizer-stores"><legend>{key(t, 'selectEntries')}</legend>
              {review.entries.map(entry => <label key={entry.id}>
                <input type="checkbox" checked={selectedIds.has(entry.id)} disabled={!unchanged || !canWrite}
                  onChange={event => { const checked = event.target.checked;
                    setSelectedIds(previous => { const next = new Set(previous);
                      if (checked) next.add(entry.id); else next.delete(entry.id); return next;
                    }); }}/>
                <span>{entry.expected.name} · {key(t, 'annotation', {
                  shop: entry.plan.shop, count: number(formats, entry.plan.packages),
                  size: physical(t, formats, entry.plan.packageSize, entry.plan.unit)
                })}</span>
              </label>)}
            </fieldset>
            {chosen.length > 100 && <p>{key(t, 'selectionLimit')}</p>}
            <div className="optimizer-actions">
              <button type="button" className="primary" disabled={!canWrite || !unchanged || !chosen.length || chosen.length > 100 || status === 'saving'}
                onClick={confirm}>{key(t, 'confirm')}</button>
              <button type="button" className="secondary" onClick={() => setReview(null)}>{t('common.actions.cancel')}</button>
            </div>
          </section>}
          {status && <p role="status">{key(t, status)}</p>}
        </>}
      </>}
    </details>
  );
}

export function ShoppingRecommendationNote({ plan, t, formats, disabled, onRemove, sourceCurrent = true }) {
  return <div className="optimizer-annotation">
    <small>{key(t, 'annotation', { shop: plan.shop, count: number(formats, plan.packages),
      size: physical(t, formats, plan.packageSize, plan.unit) })}</small>
    {sourceCurrent ? <small>{key(t, 'annotationPrice', { amount: money(formats, plan.estimatedCents), date: formats.formatDate(plan.observedOn) })}</small> : <small>{t('purchasePackageCorrection.staleRecommendation')}</small>}
    <button type="button" className="secondary" disabled={disabled} onClick={onRemove}>{key(t, 'remove')}</button>
  </div>;
}
