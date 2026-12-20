import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';
import { today, addDays } from '../../utils/dates.js';
import { completeLocalPlan } from './planRules.js';
import {
  completeMealPlan,
  planCompletionRows,
  readPlanCompletion
} from '../../services/mealPlanOperations.js';

export function createPlanProcessor({
  supabase,
  readyRef,
  processingRef,
  mutationRef,
  pendingAdjustmentRef,
  fileActionRef,
  logoutPendingRef,
  captureScope,
  isCurrentScope,
  dataRef,
  pendingPlansRef,
  setPlanBusy,
  adjustmentReadRef,
  applyConfirmed,
  KEY_BY_KIND,
  update,
  logMove,
  setMessage,
  t = defaultTranslator.t,
  formats = defaultFormatters
}) {

  // Complete past plans atomically in cloud mode; keep the local demo behavior.
  async function processPlans() {
    if (supabase && !readyRef.current) return;
    if (processingRef.current || mutationRef.current || pendingAdjustmentRef.current || fileActionRef.current || logoutPendingRef.current) return;
    const scope = captureScope();
    if (!isCurrentScope(scope)) return;

    const todayDate = today();
    const due = dataRef.current.plan
      .filter(p => !p.done && p.date < todayDate)
      .sort((a, b) => a.date.localeCompare(b.date));
    const cutoff = addDays(todayDate, -60);
    const old = dataRef.current.plan.some(p => p.done && p.date < cutoff);
    const pending = pendingPlansRef.current;
    const planIds = [...new Set([...pending, ...due.map(p => p.id)])];
    if (!planIds.length && !old) return;

    const token = Symbol();
    processingRef.current = token;
    if (supabase) setPlanBusy(true);
    try {
      const notices = [];
      for (const planId of planIds) {
        if (!isCurrentScope(scope)) return;
        if (supabase && scope.hid) {
          pending.add(planId);
          try {
            // Replaying the same plan is safe even if a response was lost.
            const receipt = await completeMealPlan(supabase, scope.hid, planId);
            if (!isCurrentScope(scope)) return;
            const expected = planCompletionRows(planId, receipt);
            let snapshot;
            for (let attempt = 0; attempt < 3; attempt++) {
              const observed = { ids: new Set(expected.keys()), changed: false };
              adjustmentReadRef.current = observed;
              try {
                snapshot = await readPlanCompletion(supabase, scope.hid, expected);
              } finally {
                if (adjustmentReadRef.current === observed) adjustmentReadRef.current = null;
              }
              if (!isCurrentScope(scope)) return;
              if (!observed.changed) break;
              snapshot = null;
            }
            if (!snapshot) throw new Error(t('mealPlan.validation.inventoryChanged'));
            applyConfirmed(snapshot.rows, snapshot.missing.map(([id, kind]) => ({ id, key: KEY_BY_KIND[kind] })));
            pending.delete(planId);
            if (receipt.shortfall > 0) {
              notices.push(t('mealPlan.notice.shortfall', {
                planId, amount: formats.formatNumber(receipt.shortfall, { useGrouping: false })
              }));
            }
          } catch (error) {
            if (!isCurrentScope(scope)) return;
            notices.push(t('mealPlan.notice.reconciliationError', { reason: String(error.message || error) }));
          }
          continue;
        }

        const result = update(d => completeLocalPlan(d, planId, logMove), undefined, undefined, true);
        if (supabase && !(await result)) return;
      }

      if (old && isCurrentScope(scope)) {
        const cleanup = update(d => {
          d.plan = d.plan.filter(p => !(p.done && p.date < cutoff && !pending.has(p.id)));
        }, undefined, undefined, true);
        if (supabase) await cleanup;
      }
      if (notices.length && isCurrentScope(scope)) setMessage(notices.join(' '));
    } catch (error) {
      if (isCurrentScope(scope)) setMessage(t('mealPlan.notice.syncError', { reason: String(error.message || error) }));
    } finally {
      if (processingRef.current === token) {
        processingRef.current = false;
        if (supabase) setPlanBusy(false);
      }
    }
  }

  return {
    processPlans
  };
}
