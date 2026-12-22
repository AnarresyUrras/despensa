import { useEffect, useState } from 'react';

// Separate read-only pricing sidecar. Always bind both data and readiness to
// the active session; a failed refresh may keep display data, never editing.
export function useNormalizedOffers(client, householdId, userId, enabled) {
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
        const pricing = new Map();
        for (let cursor = null; active;) {
          let query = client.from('normalized_catalog_offers').select('product_id,data').eq('household_id', householdId);
          if (cursor !== null) query = query.gt('product_id', cursor);
          const { data, error } = await query.order('product_id').limit(200);
          if (error || !Array.isArray(data)) throw new Error('Offer prices unavailable');
          if (!data.length) break;
          for (const row of data) pricing.set(row.product_id, row.data);
          const next = data.at(-1).product_id;
          if (!next || next === cursor) throw new Error('Invalid price page');
          cursor = next;
        }
        if (active) setSnapshot({ client, householdId, userId, pricing, revision, confirmed: true });
      } catch {
        if (active) setSnapshot(previous => {
          const retained = previous?.client === client && previous.householdId === householdId &&
            previous.userId === userId ? previous.pricing : null;
          return { client, householdId, userId, pricing: retained, revision, confirmed: false };
        });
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
  }, [client, householdId, userId, enabled, revision]);
  const current = snapshot?.client === client && snapshot?.householdId === householdId &&
    snapshot?.userId === userId ? snapshot : null;
  return { pricing: current?.pricing, ready: Boolean(enabled && current?.confirmed && current.revision === revision),
    refresh: () => setRevision(previous => previous + 1) };
}
