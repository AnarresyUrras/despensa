import { optionalDate } from '../../domain/batchValidation.js';
import { validateBatchPlanPayload } from '../../services/batchPlanWorkflow.js';

const berlinDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function berlinCalendarDay(now = Date.now()) {
  const parts = Object.fromEntries(berlinDate.formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function selectDuePlan(snapshot, day) {
  if (snapshot?.domainVersion !== 2 || !Array.isArray(snapshot.rows) || !optionalDate(day)) {
    throw new TypeError('Versioned inventory and calendar day required');
  }
  const due = [];
  for (const row of snapshot.rows.filter(row => row.kind === 'plan')) {
    const plan = row.data;
    if (plan?.done === true) continue;
    if (plan?.done !== false || row.id !== plan.id || !optionalDate(plan.date) || plan.id !== 'plan:' + plan.date) {
      throw new Error('Invalid active plan');
    }
    if (plan.date < day) due.push(plan);
  }
  due.sort((a, b) => a.date.localeCompare(b.date));
  const plan = due[0];
  if (!plan) return null;
  validateBatchPlanPayload({ domainVersion: 2, action: 'complete', date: plan.date, expected: plan });
  return { plan, command: { type: 'plan', payload: { action: 'complete', date: plan.date } } };
}

// The existing coordinator admits the immutable command under the shared
// worker lock and the RPC checks the expected plan under a household lock.
// This local guard only prevents repeated attempts against an unchanged
// failed or not-yet-reconciled snapshot; it never replaces the server checks.
export function createAutomaticPlanRunner({ clock = Date.now } = {}) {
  let attempted = null;
  let running = false;
  return async function tick({ enabled, online, queue, snapshot, scopeKey }, execute) {
    if (!enabled || !online || running || !Array.isArray(queue) || queue.length || snapshot?.domainVersion !== 2) return false;
    const next = selectDuePlan(snapshot, berlinCalendarDay(clock()));
    if (!next) return false;
    const signature = JSON.stringify([scopeKey, next.plan]);
    if (signature === attempted) return false;
    attempted = signature;
    running = true;
    try {
      return await execute(next.command);
    } finally {
      running = false;
    }
  };
}
