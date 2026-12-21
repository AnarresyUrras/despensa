import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { buildProductConsumptionChange, createConsumptionDraft } from '../../domain/inventory/productConsumptionChange.js';
import { consumptionCalendarDate } from '../../domain/inventory/consumptionRules.js';
import { deleteConsumptionRule, saveConsumptionRule } from '../../services/consumptionRules.js';
import { ConsumptionRuleFields } from './ConsumptionRuleEditor.jsx';
import { inventoryValidationText, useInventoryLocale } from './inventoryLocale.js';

export function NormalizedConsumptionRuleForm({ product, connection }) {
  const { t } = useInventoryLocale();
  const { stockUnit: unit } = product;
  const { available, client, householdId, snapshot } = connection;
  const currentRule = snapshot.rules?.get(product.id) ?? null;
  const confirmed = Boolean(available && snapshot.confirmed);
  const [edit, setEdit] = useState(null);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const pendingRef = useRef(false);
  const stored = edit ? edit.rule : currentRule;
  const startDate = consumptionCalendarDate();
  const draft = edit ? edit.draft : stored ? createConsumptionDraft(unit, startDate, stored) : null;
  const conflict = Boolean(edit && confirmed &&
    ((currentRule?.revision ?? null) !== (edit.rule?.revision ?? null) || unit !== edit.unit));

  async function submit(event) {
    event.preventDefault();
    if (!edit || !confirmed || conflict || pendingRef.current || globalThis.navigator?.onLine === false) return;
    let change;
    try {
      change = buildProductConsumptionChange({ draft, rule: stored, unit, available: confirmed });
    } catch (failure) {
      setError(inventoryValidationText(failure, t));
      return;
    }
    if (!change) {
      setEdit(null);
      setError('');
      return;
    }
    pendingRef.current = true;
    setState('saving');
    setError('');
    try {
      if (change.rule) {
        await saveConsumptionRule(client, householdId, product.id, change.expectedUnit, change.expectedRevision, change.rule);
      } else {
        await deleteConsumptionRule(client, householdId, product.id, change.expectedRevision);
      }
      snapshot.retry();
      setEdit(null);
      setState('saved');
    } catch {
      snapshot.retry();
      setState('idle');
      setError(t('inventory.consumption.ruleSaveFailed'));
    } finally {
      pendingRef.current = false;
    }
  }

  return <form className="inventory-consumption-form" aria-label={t('inventory.consumption.named', { name: product.name })} onSubmit={submit}>
    {confirmed || edit ? <ConsumptionRuleFields unit={unit} unitLabel={product.unit} startDate={startDate}
      draft={draft} existingRule={stored} available={confirmed && !conflict && state !== 'saving'} separate
      onChange={next => { setEdit({ rule: stored, draft: next, unit }); setState('idle'); setError(''); }}/>
      : <small className="muted" role="status">{t(!available ? 'inventory.consumption.editCloudOnly' :
        snapshot.error ? 'inventory.consumption.refreshFailed' : 'inventory.consumption.loading')}</small>}
    {conflict && <p className="inventory-consumption-error" role="alert">{t('inventory.consumption.conflict')}</p>}
    {error && !conflict && <p className="inventory-consumption-error" role="alert">{error}</p>}
    {state === 'saved' && <p className="muted" role="status">{t('inventory.consumption.ruleSaved')}</p>}
    <Button type="submit" variant="secondary" disabled={!edit || !confirmed || conflict || state === 'saving'}>
      {t('inventory.consumption.ruleSave')}
    </Button>
    {(conflict || (snapshot.error && available)) && <Button type="button" variant="ghost" onClick={() => {
      setEdit(null); setError(''); setState('idle'); snapshot.retry();
    }}>{t('inventory.consumption.reload')}</Button>}
  </form>;
}
