import { useInventoryLocale } from './inventoryLocale.js';
import { useEffect, useState } from 'react';
import { ConsumptionRuleSummary } from './ConsumptionRuleEditor.jsx';
import { readConsumptionRule } from '../../services/consumptionRules.js';

// Each mounted product is scoped by the household-keyed InventoryView. Ignore
// any result from a superseded request or from an unmounted session.
export function useConsumptionRule({ client, householdId, stockId, refresh = true, snapshot }) {
  const shared = snapshot !== undefined;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (shared || !client || !householdId || !refresh) return;
    let current = true;
    const context = { client, householdId, stockId, attempt };
    readConsumptionRule(client, householdId, stockId).then(
      rule => { if (current) setResult({ ...context, rule }); },
      () => { if (current) setResult({ ...context, error: true }); }
    );
    return () => { current = false; };
  }, [client, householdId, stockId, attempt, refresh, shared]);
  const active = result?.client === client && result?.householdId === householdId &&
    result?.stockId === stockId && result?.attempt === attempt ? result : null;
  if (shared) return { rule: snapshot.rules ? snapshot.rules.get(stockId) ?? null : undefined,
    error: snapshot.error, confirmed: snapshot.confirmed, retry: snapshot.retry };
  return { rule: active?.rule, error: Boolean(active?.error), confirmed: Boolean(active && !active.error && refresh), retry: () => setAttempt(previous => previous + 1) };
}

export function ConnectedConsumptionRule({ client, householdId, product, available = false, restockListed = false, onAddRestock, snapshot }) {
  const { t } = useInventoryLocale();
  const { rule, error, confirmed } = useConsumptionRule({ client, householdId, stockId: product.id, refresh: available && globalThis.navigator?.onLine !== false, snapshot });
  return <>
    {!snapshot && error && available && <small className="inventory-consumption-error inventory-consumption-read-error">{t('inventory.consumption.refreshInEditor')}</small>}
    {rule && <ConsumptionRuleSummary product={product} rule={rule} restockListed={restockListed} onAddRestock={onAddRestock}
      available={available && confirmed && globalThis.navigator?.onLine !== false}/>}
  </>;
}
