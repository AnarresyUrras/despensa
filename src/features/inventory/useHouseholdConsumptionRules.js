import { useEffect, useState } from 'react';
import { readHouseholdConsumptionRules } from '../../services/consumptionRules.js';

export const CONSUMPTION_REFRESH_MS = 30_000;

// One read loop per mounted pantry, never a subscription or timer per product.
// Read through membership RLS, including deletions, without publishing rule rows.
export function useHouseholdConsumptionRules({ client, householdId, available, enabled, inventoryVersion }) {
  const [online, setOnline] = useState(() => globalThis.navigator?.onLine !== false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!client || !householdId) return;
    function updateOnline() {
      setOnline(globalThis.navigator?.onLine !== false);
      setAttempt(previous => previous + 1);
    }
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, [client, householdId]);

  useEffect(() => {
    if (!client || !householdId || !available || !enabled || !online) return;
    let current = true;
    let running = false;
    let queued = false;
    async function refresh() {
      if (!current || globalThis.navigator?.onLine === false) return;
      if (running) { queued = true; return; }
      running = true;
      try {
        const rules = await readHouseholdConsumptionRules(client, householdId, { isCurrent: () => current });
        if (current && rules !== null) setResult({ client, householdId, attempt, inventoryVersion, rules, error: false });
      } catch {
        if (current) setResult(previous => ({ client, householdId, attempt, inventoryVersion,
          rules: previous?.client === client && previous?.householdId === householdId ? previous.rules : undefined,
          error: true }));
      } finally {
        running = false;
        if (queued && current) { queued = false; void refresh(); }
      }
    }
    function refreshVisible() {
      if (document.visibilityState !== 'hidden') void refresh();
    }
    void refresh();
    const timer = window.setInterval(refreshVisible, CONSUMPTION_REFRESH_MS);
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [client, householdId, available, enabled, online, attempt, inventoryVersion]);

  const active = result?.client === client && result?.householdId === householdId ? result : null;
  return {
    online,
    rules: active?.rules,
    error: Boolean(active?.error),
    confirmed: Boolean(available && enabled && online && active?.rules && !active.error && active.attempt === attempt && active.inventoryVersion === inventoryVersion),
    retry: () => setAttempt(previous => previous + 1)
  };
}
