import { useId, useState } from 'react';
import { ChevronDown, ChevronUp, ShoppingCart } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { consumptionDraftForUnit, createConsumptionDraft } from '../../domain/inventory/productConsumptionChange.js';
import { consumptionCalendarDate, restockWarning, stockConsumptionForecast } from '../../domain/inventory/consumptionRules.js';
import { fmtDate } from '../../utils/dates.js';
import './consumptionRuleEditor.css';

// This fieldset belongs to the product form; it never submits independently.
export function ConsumptionRuleFields({ unit, startDate, draft, onChange, available, existingRule = null, requireValues = true }) {
  const effective = consumptionDraftForUnit(draft, unit);
  const change = (key, value) => onChange({ ...effective, [key]: value });
  return <div className="inventory-consumption-form">
    <fieldset className="inventory-consumption-fields" disabled={!available}>
      <label className="inventory-consumption-check">
        <input type="checkbox" checked={Boolean(draft)} onChange={event =>
          onChange(event.target.checked ? createConsumptionDraft(unit, startDate, existingRule) : null)}/>
        <span>Verbrauchsregel hinzufügen</span>
      </label>
      {effective && <>
        <p className="muted">Abzug nach jedem vollen Intervall.</p>
        {draft.unit !== unit && <p className="inventory-consumption-error" role="status">Die Bestandseinheit wurde geändert. Bitte Menge und Nachkaufgrenze in der neuen Einheit eingeben.</p>}
        <div className="inventory-consumption-grid">
          <FormField label="Startdatum" type="date" required value={effective.startDate} onChange={event => change('startDate', event.target.value)}/>
          <FormField label={`Verbrauchsmenge (${unit})`} type="number" required={requireValues} min="1" step="1" value={effective.quantity} onChange={event => change('quantity', event.target.value)}/>
          <FormField label="Intervall" type="number" required min="1" step="1" value={effective.interval} onChange={event => change('interval', event.target.value)}/>
          <FormField as="select" label="Zeitraum" value={effective.intervalUnit} onChange={event => change('intervalUnit', event.target.value)}>
            <option value="day">Tage</option><option value="week">Wochen</option><option value="month">Monate</option>
          </FormField>
          <FormField label={`Nachkaufgrenze (${unit})`} type="number" required={requireValues} min="0" step="1" value={effective.minimumStock} onChange={event => change('minimumStock', event.target.value)}/>
        </div>
        <div className="inventory-consumption-options">
          <label className="inventory-consumption-check">
            <input type="checkbox" checked={effective.enabled} onChange={event => change('enabled', event.target.checked)}/>
            <span>Verbrauch aktiv</span>
          </label>
          <label className="inventory-consumption-check">
            <input type="checkbox" checked={effective.notificationsEnabled} onChange={event => change('notificationsEnabled', event.target.checked)}/>
            <span>Hinweise aktiv</span>
          </label>
        </div>
        <p className="muted">Pausiert: kein Nachholen. Speichern erst mit dem Produkt.</p>
      </>}
    </fieldset>
    {!draft && existingRule && <p className="muted" role="status">Die Verbrauchsregel wird beim Speichern gelöscht. Bereits verbuchte Bewegungen bleiben erhalten.</p>}
    {!available && <p className="muted">Verbrauchsregeln können nur bei aktiver Cloud-Verbindung bearbeitet werden.</p>}
  </div>;
}

const intervalLabels = { day: 'Tag(e)', week: 'Woche(n)', month: 'Monat(e)' };

const stockNumber = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });
const formatDaily = value => value < 0.001 ? '< 0,001' : stockNumber.format(value);
const forecastDate = value => value === null ? '–' : fmtDate(value);

function StockForecast({ product, rule, asOfDate, available, restockListed, onAddRestock }) {
  if (!rule.enabled) return null;
  if (!available) return <p className="muted">Prognose nach der nächsten Synchronisierung verfügbar.</p>;
  const forecast = stockConsumptionForecast(rule, product, asOfDate);
  if (forecast.status === 'unitMismatch') return <p className="inventory-consumption-error">Bestandseinheit geändert. Bitte Verbrauchsregel prüfen.</p>;
  if (forecast.status === 'invalid') return <p className="muted">Prognose für diesen Bestand nicht verfügbar.</p>;
  const warning = restockWarning(rule, forecast);
  return <>
    {warning && <p className="inventory-consumption-warning">{warning === 'threshold' ? 'Nachkaufgrenze erreicht.' : 'Vorrat reicht höchstens 7 Tage.'}</p>}
    {warning && onAddRestock && (restockListed
      ? <p className="muted" role="status">Auf der Einkaufsliste</p>
      : <Button variant="secondary" onClick={() => onAddRestock(product, rule)}>
        <ShoppingCart size={16} aria-hidden="true"/> Auf die Einkaufsliste
      </Button>)}
    <dl className="inventory-consumption-forecast" aria-label="Bestandsprognose">
      <div><dt>Bestand</dt><dd>{stockNumber.format(forecast.stock)} {product.unit}</dd></div>
      <div><dt>Ø pro Tag</dt><dd>{formatDaily(forecast.dailyConsumption)} {product.unit}</dd></div>
      {forecast.status === 'ready' && <>
        <div><dt>Reicht noch</dt><dd>{forecast.remainingDays === null ? '–' : `${forecast.remainingDays} ${forecast.remainingDays === 1 ? 'Tag' : 'Tage'}`}</dd></div>
        <div><dt>Nachkauf empfohlen</dt><dd>{forecastDate(forecast.restockDate)}</dd></div>
        <div><dt>Voraussichtlich leer</dt><dd>{forecastDate(forecast.depletionDate)}</dd></div>
      </>}
    </dl>
    {forecast.status === 'pending' ? <p className="muted">Verbrauch noch nicht abgeglichen. Termine nach der Synchronisierung.</p> :
      <p className="muted">Geschätzt bei unverändertem Verbrauch.</p>}
  </>;
}

// Only confirmed rules have a disclosure. Configuration lives in Bearbeiten.
export function ConsumptionRuleSummary({ product, rule, available = true, restockListed = false, onAddRestock }) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  // The shared inventory refresh also advances the displayed calendar day.
  // Do not pin a forecast to the day when the disclosure was first opened.
  const asOfDate = expanded ? consumptionCalendarDate() : null;
  return <section className="inventory-consumption" aria-label={`Automatischer Verbrauch: ${product.name}`}>
    <Button variant="ghost" className="inventory-consumption-toggle"
      aria-label={`Automatischer Verbrauch: ${product.name}`} aria-expanded={expanded} aria-controls={panelId}
      onClick={() => setExpanded(previous => !previous)}>
      <span>Automatischer Verbrauch</span>
      <span className="inventory-consumption-state">{rule.enabled ? 'Aktiv' : 'Pausiert'}</span>
      {expanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}
    </Button>
    <div id={panelId} hidden={!expanded} className="inventory-consumption-panel">
      <p>Verbrauch: {rule.quantity} {rule.stockUnit} / {rule.interval} {intervalLabels[rule.intervalUnit]}</p>
      <p>Nachkaufgrenze: {rule.minimumStock} {rule.stockUnit}</p>
      {expanded && <StockForecast product={product} rule={rule} asOfDate={asOfDate} available={available} restockListed={restockListed} onAddRestock={onAddRestock}/>}
      <p className="muted">Nachkaufhinweise: {rule.notificationsEnabled ? 'Aktiv' : 'Aus'} · Regel unter Bearbeiten ändern.</p>
    </div>
  </section>;
}
