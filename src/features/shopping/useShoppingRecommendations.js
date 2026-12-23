import { useEffect, useState } from 'react';

// Only the active account and household may supply annotation state. Polling
// keeps separate sidecar reads bounded; failures disable writes, not the list.
export function useShoppingRecommendations({ client, householdId, userId, enabled } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!client || !householdId || !userId || !enabled) return;
    let active = true;
    let running = false;
    async function read() {
      if (!active || running || globalThis.navigator?.onLine === false) return;
      running = true;
      try {
        const plans = new Map();
        for (let cursor = null; active;) {
          let query = client.from('normalized_shopping_recommendations').select('shopping_id,data').eq('household_id', householdId);
          if (cursor !== null) query = query.gt('shopping_id', cursor);
          const { data, error } = await query.order('shopping_id').limit(200);
          if (error || !Array.isArray(data)) throw new Error('Recommendations unavailable');
          if (!data.length) break;
          for (const row of data) plans.set(row.shopping_id, row.data);
          const next = data.at(-1).shopping_id;
          if (!next || next === cursor) throw new Error('Invalid recommendation page');
          cursor = next;
        }
        if (active) setSnapshot({ client, householdId, userId, plans, revision, confirmed: true });
      } catch {
        if (active) setSnapshot({ client, householdId, userId, revision, confirmed: false });
      } finally {
        running = false;
      }
    }
    void read();
    const timer = window.setInterval(read, 10000);
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
    };
  }, [client, householdId, userId, enabled, revision]);
  const current = snapshot?.client === client && snapshot?.householdId === householdId && snapshot?.userId === userId ? snapshot : null;
  return { plans: current?.plans, ready: Boolean(enabled && current?.confirmed && current.revision === revision),
    refresh: () => setRevision(previous => previous + 1) };
}
