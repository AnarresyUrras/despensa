import { useEffect, useRef, useState } from 'react';
import { validPromotion } from './activePromotions.js';

const fields = ['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active'];
const dataOnly = row => Object.fromEntries(fields.map(key => [key, row[key]]));
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);

function fromRecord(row) {
  const value = { ...row.data, id: row.id, revision: row.revision };
  if (!uuid(row.id) || !Number.isInteger(row.revision) || row.revision < 1 ||
      row.product_id !== value.productId || !validPromotion(value)) throw new Error('Invalid promotion response');
  return value;
}

// An unavailable or stale scope must not advertise current promotions or permit
// writes. Keep the read polling independent of inventory and the expense ledger.
export function useActivePromotions(client, householdId, userId, enabled) {
  const scope = enabled && client && householdId && userId ? JSON.stringify([userId, householdId]) : null;
  const [snapshot, setSnapshot] = useState(null);
  const [working, setWorking] = useState(null);
  const control = useRef(null);
  useEffect(() => {
    if (!scope) return;
    const token = { active: true, busy: false, generation: 0 };
    control.current = token;
    async function read() {
      if (!token.active || token.busy || token.reading === token.generation || navigator.onLine === false) return;
      const generation = ++token.generation;
      token.reading = generation;
      try {
        const items = [];
        for (let cursor = null; token.active && token.generation === generation;) {
          let query = client.from('active_promotions').select('id,product_id,revision,data').eq('household_id', householdId);
          if (cursor !== null) query = query.gt('id', cursor);
          const { data, error } = await query.order('id').limit(200);
          if (error || !Array.isArray(data)) throw new Error('Promotions unavailable');
          if (!data.length) break;
          items.push(...data.map(fromRecord));
          const next = data.at(-1).id;
          if (!next || next === cursor) throw new Error('Invalid promotion page');
          cursor = next;
        }
        if (token.active && token.generation === generation) setSnapshot({ client, scope, items, ready: true });
      } catch {
        if (token.active && token.generation === generation) setSnapshot({ client, scope, items: [], ready: false });
      } finally { if (token.reading === generation) token.reading = null; }
    }
    function offline() {
      ++token.generation;
      setSnapshot({ client, scope, items: [], ready: false });
    }
    token.read = read;
    void read();
    const timer = window.setInterval(read, 10000);
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    window.addEventListener('offline', offline);
    return () => {
      token.active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
      window.removeEventListener('offline', offline);
    };
  }, [scope, client, householdId]);

  const current = scope && snapshot?.scope === scope && snapshot.client === client ? snapshot : null;
  const saving = !!scope && working?.scope === scope;
  async function save(promotion) {
    const token = control.current;
    if (!current?.ready || saving || !token?.active || token.busy || navigator.onLine === false) return false;
    const data = dataOnly(promotion);
    if (!validPromotion(data)) return false;
    const id = promotion.id || crypto.randomUUID();
    const revision = promotion.revision ?? 0;
    token.busy = true;
    ++token.generation;
    setWorking({ scope, token });
    let ok = false;
    try {
      const result = await client.rpc('save_active_promotion', {
        p_household_id: householdId, p_id: id, p_expected_revision: revision, p_data: data
      });
      ok = !result.error && result.data === revision + 1;
    } catch { /* Refresh after unknown outcome; a stale editing revision will fail. */ }
    finally {
      token.busy = false;
      setWorking(previous => previous?.token === token ? null : previous);
      if (token.active) {
        setSnapshot({ client, scope, items: [], ready: false });
        await token.read();
      }
    }
    return ok;
  }

  return { items: current?.ready ? current.items : [], ready: Boolean(current?.ready), saving, save,
    retry: () => { void control.current?.read?.(); } };
}
