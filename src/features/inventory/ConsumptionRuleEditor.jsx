import { inventoryQuantity, useInventoryLocale } from './inventoryLocale.js';
import { useId, useState } from 'react';
import { ChevronDown, ChevronUp, ShoppingCart } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { consumptionDraftForUnit, createConsumptionDraft } from '../../domain/inventory/productConsumptionChange.js';
import { consumptionCalendarDate, restockWarning, stockConsumptionForecast } from '../../domain/inventory/consumptionRules.js';
import './consumptionRuleEditor.css';

// This fieldset belongs to the product form; it never submits independently.
export function ConsumptionRuleFields({ unit, unitLabel = unit, startDate, draft, onChange, available, existingRule = null, requireValues = true, separate = false }) {
  const { t } = useInventoryLocale();
  const effective = consumptionDraftForUnit(draft, unit);
  const change = (key, value) => onChange({ ...effective, [key]: value });
  return <div className="inventory-consumption-form">
    <fieldset className="inventory-consumption-fields" disabled={!available}>
      <label className="inventory-consumption-check">
        <input type="checkbox" checked={Boolean(draft)} onChange={event =>
          onChange(event.target.checked ? createConsumptionDraft(unit, startDate, existingRule) : null)}/>
        <span>{t('inventory.consumption.add')}</span>
      </label>
      {effective && <>
        <p className="muted">{t('inventory.consumption.deduct')}</p>
        {draft.unit !== unit && <p className="inventory-consumption-error" role="status">{t('inventory.consumption.unitChanged')}</p>}
        <div className="inventory-consumption-grid">
          <FormField label={t('inventory.consumption.start')} type="date" required value={effective.startDate} onChange={event => change('startDate', event.target.value)}/>
          <FormField label={t('inventory.consumption.quantity', { unit: unitLabel })} type="number" required={requireValues} min="1" step="1" value={effective.quantity} onChange={event => change('quantity', event.target.value)}/>
          <FormField label={t('inventory.consumption.interval')} type="number" required min="1" step="1" value={effective.interval} onChange={event => change('interval', event.target.value)}/>
          <FormField as="select" label={t('inventory.consumption.period')} value={effective.intervalUnit} onChange={event => change('intervalUnit', event.target.value)}>
            <option value="day">{t('inventory.consumption.days')}</option><option value="week">{t('inventory.consumption.weeks')}</option><option value="month">{t('inventory.consumption.months')}</option>
          </FormField>
          <FormField label={t('inventory.consumption.threshold', { unit: unitLabel })} type="number" required={requireValues} min="0" step="1" value={effective.minimumStock} onChange={event => change('minimumStock', event.target.value)}/>
        </div>
        <div className="inventory-consumption-options">
          <label className="inventory-consumption-check">
            <input type="checkbox" checked={effective.enabled} onChange={event => change('enabled', event.target.checked)}/>
            <span>{t('inventory.consumption.enabled')}</span>
          </label>
          <label className="inventory-consumption-check">
            <input type="checkbox" checked={effective.notificationsEnabled} onChange={event => change('notificationsEnabled', event.target.checked)}/>
            <span>{t('inventory.consumption.notifications')}</span>
          </label>
        </div>
        <p className="muted">{t(separate ? 'inventory.consumption.noCatchUpRule' : 'inventory.consumption.noCatchUp')}</p>
      </>}
    </fieldset>
    {!draft && existingRule && <p className="muted" role="status">{t('inventory.consumption.removeWarning')}</p>}
    {!available && <p className="muted">{t('inventory.consumption.editCloudOnly')}</p>}
  </div>;
}

const intervalKeys = Object.freeze({ day: 'inventory.consumption.dayInterval', week: 'inventory.consumption.weekInterval', month: 'inventory.consumption.monthInterval' });

function StockForecast({ product, rule, asOfDate, available, restockListed, onAddRestock }) {
  const { t, formats } = useInventoryLocale();
  const forecastDate = value => value === null ? '–' : formats.formatDate(value);
  if (!rule.enabled) return null;
  if (!available) return <p className="muted">{t('inventory.consumption.forecastAfterSync')}</p>;
  const forecast = stockConsumptionForecast(rule, product, asOfDate);
  if (forecast.status === 'unitMismatch') return <p className="inventory-consumption-error">{t('inventory.consumption.forecastUnitChanged')}</p>;
  if (forecast.status === 'invalid') return <p className="muted">{t('inventory.consumption.forecastUnavailable')}</p>;
  const warning = restockWarning(rule, forecast);
  return <>
    {warning && <p className="inventory-consumption-warning">{t(warning === 'threshold' ? 'inventory.consumption.thresholdReached' : 'inventory.consumption.weekWarning')}</p>}
    {warning && onAddRestock && (restockListed
      ? <p className="muted" role="status">{t('inventory.consumption.alreadyListed')}</p>
      : <Button variant="secondary" onClick={() => onAddRestock(product, rule)}>
        <ShoppingCart size={16} aria-hidden="true"/> {t('inventory.consumption.addToShopping')}
      </Button>)}
    <dl className="inventory-consumption-forecast" aria-label={t('inventory.consumption.forecastLabel')}>
      <div><dt>{t('inventory.consumption.forecastStock')}</dt><dd>{t('inventory.consumption.formattedAmount', { amount: formats.formatNumber(forecast.stock), unit: product.unit })}</dd></div>
      <div><dt>{t('inventory.consumption.forecastDaily')}</dt><dd>{t('inventory.consumption.formattedAmount', {
        amount: forecast.dailyConsumption < 0.001 ? '< ' + formats.formatNumber(0.001) : formats.formatNumber(forecast.dailyConsumption),
        unit: product.unit
      })}</dd></div>
      {forecast.status === 'ready' && <>
        <div><dt>{t('inventory.consumption.forecastRemaining')}</dt><dd>{forecast.remainingDays === null ? '–' : t('inventory.consumption.remainingDays', { count: forecast.remainingDays, formattedCount: inventoryQuantity(formats, forecast.remainingDays) })}</dd></div>
        <div><dt>{t('inventory.consumption.forecastRestock')}</dt><dd>{forecastDate(forecast.restockDate)}</dd></div>
        <div><dt>{t('inventory.consumption.forecastEmpty')}</dt><dd>{forecastDate(forecast.depletionDate)}</dd></div>
      </>}
    </dl>
    {forecast.status === 'pending' ? <p className="muted">{t('inventory.consumption.forecastPending')}</p> :
      <p className="muted">{t('inventory.consumption.forecastEstimate')}</p>}
  </>;
}

// Only confirmed rules have a disclosure. Configuration lives in Bearbeiten.
export function ConsumptionRuleSummary({ product, rule, available = true, restockListed = false, onAddRestock }) {
  const { t, formats } = useInventoryLocale();
  const quantity = value => inventoryQuantity(formats, value);
  const panelId = useId();
  const ruleUnit = product.stockUnit === rule.stockUnit ? product.unit : rule.stockUnit;
  const [expanded, setExpanded] = useState(false);
  // The shared inventory refresh also advances the displayed calendar day.
  // Do not pin a forecast to the day when the disclosure was first opened.
  const asOfDate = expanded ? consumptionCalendarDate() : null;
  return <section className="inventory-consumption" aria-label={t('inventory.consumption.named', { name: product.name })}>
    <Button variant="ghost" className="inventory-consumption-toggle"
      aria-label={t('inventory.consumption.named', { name: product.name })} aria-expanded={expanded} aria-controls={panelId}
      onClick={() => setExpanded(previous => !previous)}>
      <span>{t('inventory.consumption.title')}</span>
      <span className="inventory-consumption-state">{t(rule.enabled ? 'inventory.consumption.active' : 'inventory.consumption.paused')}</span>
      {expanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}
    </Button>
    <div id={panelId} hidden={!expanded} className="inventory-consumption-panel">
      <p>{t('inventory.consumption.summary', { amount: quantity(rule.quantity), unit: ruleUnit, interval: quantity(rule.interval), period: Object.hasOwn(intervalKeys, rule.intervalUnit) ? t(intervalKeys[rule.intervalUnit]) : '' })}</p>
      <p>{t('inventory.consumption.summaryThreshold', { amount: quantity(rule.minimumStock), unit: ruleUnit })}</p>
      {expanded && <StockForecast product={product} rule={rule} asOfDate={asOfDate} available={available} restockListed={restockListed} onAddRestock={onAddRestock}/>}
      <p className="muted">{t('inventory.consumption.summaryNotifications', { state: t(rule.notificationsEnabled ? 'inventory.consumption.active' : 'inventory.consumption.off') })}</p>
    </div>
  </section>;
}
