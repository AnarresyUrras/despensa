import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';
import { addDays } from '../../utils/dates.js';

function berlinToday(now) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(now));

  const value = type =>
    parts.find(part => part.type === type).value;

  return [
    value('year'),
    value('month'),
    value('day')
  ].join('-');
}

export function createDurablePlanProcessor({
  readyRef,
  processingRef,
  mutationRef,
  pendingAdjustmentRef,
  fileActionRef,
  logoutPendingRef,
  captureScope,
  isCurrentScope,
  getConfirmedRows,
  runInventoryWorkflow,
  update,
  setMessage,
  t = defaultTranslator.t,
  formats = defaultFormatters,
  clock = Date.now
}) {
  async function processPlans() {
    if (
      !readyRef.current ||
      globalThis.navigator?.onLine === false ||
      processingRef.current ||
      mutationRef.current ||
      pendingAdjustmentRef.current ||
      fileActionRef.current ||
      logoutPendingRef.current
    ) {
      return false;
    }

    const scope = captureScope();

    if (!isCurrentScope(scope)) return false;

    const rows = getConfirmedRows();

    // Never derive automatic inventory changes from an
    // unverified local cache or an incomplete snapshot.
    if (!Array.isArray(rows)) return false;

    const today = berlinToday(clock());

    const plans = rows
      .filter(row => row.kind === 'plan')
      .map(row => row.data);

    const due = plans
      .filter(plan =>
        plan.done === false &&
        typeof plan.date === 'string' &&
        plan.date < today
      )
      .sort((a, b) =>
        a.date.localeCompare(b.date) ||
        a.id.localeCompare(b.id)
      );

    if (due.length) {
      const expected = structuredClone(due[0]);

      // The durable coordinator owns admission, dispatch
      // and the shared mutation lock.
      return runInventoryWorkflow(
        'complete_outbox_meal_plan',
        {
          planId: expected.id,
          expected
        },
        receipt => {
          if (
            receipt?.status === 'completed' &&
            receipt.shortfall > 0
          ) {
            setMessage(t('mealPlan.notice.shortfall', {
              planId: expected.id,
              amount: formats.formatNumber(receipt.shortfall, { useGrouping: false })
            }));
          }
        }
      );
    }

    const cutoff = addDays(today, -60);

    const expired = plans
      .filter(plan =>
        plan.done === true &&
        typeof plan.date === 'string' &&
        plan.date < cutoff
      )
      .slice(0, 500);

    if (!expired.length) return false;

    const ids = new Set(
      expired.map(plan => plan.id)
    );

    // History cleanup is itself a durable generic mutation.
    return update(data => {
      data.plan = data.plan.filter(
        plan => !ids.has(plan.id)
      );
    });
  }

  return { processPlans };
}
