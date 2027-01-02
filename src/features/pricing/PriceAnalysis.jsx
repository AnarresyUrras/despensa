import { alphabetical } from '../../utils/alphabetical.js';
import { useState } from 'react';
import { priceTimelineWindow, comparablePriceTrends } from '../../domain/productPriceTimeline.js';
import './priceAnalysis.css';

const periods = [30, 90, 365];
const periodLabel = (days, t, formats) => t('priceAnalysis.days', { days: formats.formatNumber(days) });
const unitLabel = (row, t, formats, amount = row.unitCents) =>
  t('priceAnalysis.rate', { amount: formats.formatEur(amount / 100), unit: t('priceAnalysis.' + row.unit) });

function PeriodSelect({ days, setDays, t, formats }) {
  return <label>{t('priceAnalysis.period')}
    <select value={days} onChange={event => setDays(Number(event.target.value))}>
      {periods.map(value => <option key={value} value={value}>{periodLabel(value, t, formats)}</option>)}
    </select>
  </label>;
}

export function ProductPriceHistory({ observations, product, end, t, formats }) {
  const [days, setDays] = useState(90);
  const [retailer, setRetailer] = useState('');
  const [unit, setUnit] = useState('');
  const [source, setSource] = useState('');
  const rows = priceTimelineWindow(observations, end, days).filter(row => row.productId === product.id);
  const shops = new Map(rows.map(row => [row.retailer.id ?? '', row.retailer.label || t('priceAnalysis.unknownRetailer')]));
  const validUnit = rows.some(row => row.unit === unit) ? unit : rows[0]?.unit;
  const selectedRetailer = shops.has(retailer) ? retailer : '';
  const visible = rows.filter(row => row.unit === validUnit && (!selectedRetailer || row.retailer.id === selectedRetailer) &&
    (!source || row.source === source));
  const maximum = visible.reduce((max, row) => Math.max(max, row.unitCents), 1);
  return <section className="price-analysis" aria-label={t('priceAnalysis.history')}>
    <details>
    <summary>{t('priceAnalysis.history')}</summary>
    <p className="muted">{t('priceAnalysis.historyHint')}</p>
    {observations === null ? <p role="status">{t('priceAnalysis.unavailable')}</p> : <>
      <div className="price-analysis-filters">
        <PeriodSelect days={days} setDays={setDays} t={t} formats={formats}/>
        <label>{t('priceAnalysis.retailer')}<select value={selectedRetailer} onChange={e => setRetailer(e.target.value)}>
          <option value="">{t('priceAnalysis.allRetailers')}</option>
          {alphabetical([...shops].filter(([key]) => key), formats.locale, ([,label]) => label, ([key]) => key).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>{t('priceAnalysis.unit')}<select value={validUnit ?? ''} disabled={!validUnit} onChange={e => setUnit(e.target.value)}>
          {[...new Set(rows.map(row => row.unit))].map(value => <option key={value} value={value}>{t('priceAnalysis.' + value)}</option>)}
        </select></label>
        <label>{t('priceAnalysis.source')}<select value={source} onChange={e => setSource(e.target.value)}>
          <option value="">{t('priceAnalysis.allSources')}</option>
          <option value="purchase">{t('priceAnalysis.paid')}</option>
          <option value="catalog">{t('priceAnalysis.observed')}</option>
        </select></label>
      </div>
      <p>{t('priceAnalysis.samples', { count: formats.formatNumber(visible.length) })}</p>
      {!visible.length ? <p role="status">{t('priceAnalysis.noData')}</p> :
        <ol className="price-analysis-rows">{visible.map(row => <li key={row.key}>
          <div className="price-analysis-caption">
            <span>{formats.formatDate(row.date)} · {row.retailer.label || t('priceAnalysis.unknownRetailer')}</span>
            <strong>{unitLabel(row, t, formats)}</strong>
          </div>
          <div className="price-analysis-bar" aria-hidden="true"><span style={{ width: row.unitCents / maximum * 100 + '%' }}/></div>
          <small>{row.source === 'purchase' ? t('priceAnalysis.paid') + ' · ' + t('priceAnalysis.' + row.kind) : t('priceAnalysis.observed')}
            {' · '}{formats.formatNumber(row.packageCount)} × {formats.formatNumber(row.packSize)} {row.packUnit === 'pieces' ? t('priceAnalysis.piece') : row.packUnit}
            {' · '}{formats.formatEur(row.amountCents / 100)}</small>
        </li>)}</ol>}
    </>}
    </details>
  </section>;
}

export function SpendingPriceTrends({ observations, products, end, t, formats }) {
  const [days, setDays] = useState(30);
  const [retailer, setRetailer] = useState('');
  const [direction, setDirection] = useState('increase');
  const result = comparablePriceTrends(observations, end, days);
  const labels = new Map((products ?? []).map(product => [product.id, product.name]));
  const shops = new Map((result?.comparable ?? []).map(row => [row.retailer.id, row.retailer.label]));
  const selectedRetailer = shops.has(retailer) ? retailer : '';
  const matching = (result?.comparable ?? []).filter(row => !selectedRetailer || row.retailer.id === selectedRetailer);
  const visible = direction === 'decrease' ? matching.filter(row => row.change < 0).reverse() : matching.filter(row => row.change > 0);
  return <details className="card price-analysis">
    <summary>{t('priceAnalysis.trends')}</summary>
    <p className="muted">{t('priceAnalysis.trendHint')}</p>
    {!result ? <p role="status">{t('priceAnalysis.unavailable')}</p> : <>
      <div className="price-analysis-filters">
        <PeriodSelect days={days} setDays={setDays} t={t} formats={formats}/>
        <label>{t('priceAnalysis.retailer')}<select value={selectedRetailer} onChange={e => setRetailer(e.target.value)}>
          <option value="">{t('priceAnalysis.allRetailers')}</option>
          {alphabetical(shops, formats.locale, ([,label]) => label, ([key]) => key).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>{t('priceAnalysis.direction')}<select value={direction} onChange={e => setDirection(e.target.value)}>
          <option value="increase">{t('priceAnalysis.increase')}</option>
          <option value="decrease">{t('priceAnalysis.decrease')}</option>
        </select></label>
      </div>
      <p>{t('priceAnalysis.comparison', { baseline: formats.formatDate(result.baselineEnd), end: formats.formatDate(end) })}</p>
      <p>{t('priceAnalysis.coverage', { comparable: formats.formatNumber(result.comparable.length), total: formats.formatNumber(result.candidates) })}</p>
      <p>{t('priceAnalysis.productCoverage', { recorded: formats.formatNumber(result.sampledProducts), comparable: formats.formatNumber(result.comparableProducts), total: formats.formatNumber(labels.size) })}</p>
      {!visible.length ? <p role="status">{t('priceAnalysis.noChanges')}</p> :
        <ol className="price-analysis-rows">{visible.map(row => <li key={JSON.stringify([row.productId, row.retailer.id, row.unit])}>
          <div className="price-analysis-caption"><strong>{labels.get(row.productId) || t('priceAnalysis.unknownProduct')}</strong>
            <strong>{row.change > 0 ? '+' : ''}{formats.formatNumber(row.change, { maximumFractionDigits: 1 })}%</strong></div>
          <span>{row.retailer.label} · {unitLabel(row, t, formats, row.beforeCents)} → {unitLabel(row, t, formats, row.afterCents)}</span>
          <small>{t('priceAnalysis.comparisonSamples', { before: formats.formatNumber(row.periods[0].count), after: formats.formatNumber(row.periods[1].count) })}</small>
        </li>)}</ol>}
    </>}
  </details>;
}
