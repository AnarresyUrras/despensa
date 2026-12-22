import { useEffect, useState } from 'react';

// Read the accounting sidecar separately to keep the canonical receipt immutable.
export function useNormalizedExpenseVoids(client, householdId, enabled) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!client || !householdId || !enabled) return;
    let active = true;
    let running = false;
    async function read() {
      if (!active || running || navigator.onLine === false) return;
      running = true;
      try {
        const ids = new Set();
        for (let cursor = null; active;) {
          let query = client.from('normalized_expense_voids').select('purchase_id').eq('household_id', householdId);
          if (cursor !== null) query = query.gt('purchase_id', cursor);
          const { data, error } = await query.order('purchase_id').limit(200);
          if (error || !Array.isArray(data)) throw new Error('Expense status unavailable');
          if (!data.length) break;
          for (const row of data) ids.add(row.purchase_id);
          const next = data.at(-1).purchase_id;
          if (!next || next === cursor) throw new Error('Invalid expense page');
          cursor = next;
        }
        if (active) setSnapshot({ client, householdId, revision, ids, confirmed: true });
      } catch {
        if (active) setSnapshot(previous => ({ client, householdId, revision, confirmed: false,
          ids: previous?.householdId === householdId && previous?.client === client ? previous.ids : null }));
      } finally { running = false; }
    }
    void read();
    const timer = window.setInterval(read, 30000);
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
    };
  }, [client, householdId, enabled, revision]);
  const current = snapshot?.client === client && snapshot?.householdId === householdId ? snapshot : null;
  return { ids: current?.ids, confirmed: Boolean(current?.confirmed && current.revision === revision),
    retry: () => setRevision(previous => previous + 1) };
}
