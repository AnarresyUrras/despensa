import { useEffect, useRef, useState } from 'react';
import { EMPTY_BUDGET, EXPENSE_GROUPS } from './budgetAnalytics.js';

const plain = value => Boolean(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
const validClassification = value => plain(value) && Object.keys(value).length === 2 &&
  ['categories', 'expenses'].every(key => plain(value[key]) && Object.values(value[key]).every(group => EXPENSE_GROUPS.includes(group)));

function validSnapshot(record) {
  const { revision, settings } = record ?? {};
  return Number.isSafeInteger(revision) && revision >= 0 && settings &&
    Object.getPrototypeOf(settings.monthly ?? {}) === Object.prototype &&
    settings.monthly && Array.isArray(settings.basket) && Array.isArray(settings.waste) &&
    (!Object.hasOwn(settings, 'classification') || validClassification(settings.classification));
}

// Component is keyed by account + household in the app. A late server reply
// cannot publish another household's budget; reads stop on unmount.
export function useFoodBudgetSettings(client, householdId) {
  const [snapshot, setSnapshot] = useState(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const control = useRef(null);
  useEffect(() => {
    if (!client || !householdId) return;
    const token = { active: true, busy: false, reading: false, read: null };
    control.current = token;
    async function read() {
      if (!token.active || token.busy || token.reading) return;
      if (navigator.onLine === false) {
        setProblem('unavailable');
        return;
      }
      token.reading = true;
      try {
        const { data, error } = await client.from('household_food_budget').select('revision,settings')
          .eq('household_id', householdId).maybeSingle();
        const value = data ?? { revision: 0, settings: EMPTY_BUDGET };
        if (error || !validSnapshot(value)) throw new Error('Invalid budget response');
        if (token.active && !token.busy) {
          setSnapshot(previous => previous?.revision > value.revision ? previous : value);
          setProblem('');
        }
      } catch {
        if (token.active && !token.busy) setProblem('unavailable');
      } finally { token.reading = false; }
    }
    token.read = read;
    void read();
    const timer = window.setInterval(read, 5000);
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    function offline() { if (token.active) setProblem('unavailable'); }
    window.addEventListener('offline', offline);
    return () => {
      token.active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
      window.removeEventListener('offline', offline);
    };
  }, [client, householdId]);

  async function save(settings, expectedRevision) {
    const token = control.current;
    if (!token?.active || token.busy || navigator.onLine === false || !snapshot || problem === 'unavailable') return 'unavailable';
    token.busy = true;
    setSaving(true);
    let status = 'unavailable';
    try {
      const { data, error } = await client.rpc('save_household_food_budget', {
        p_household_id: householdId, p_expected_revision: expectedRevision, p_settings: settings
      });
      if (error?.code === 'PT409') status = 'conflict';
      else if (!error && validSnapshot(data)) {
        if (token.active) { setSnapshot(data); setProblem(''); }
        status = 'saved';
      }
    } catch { /* No confirmation; refresh read before retry. */ }
    finally {
      token.busy = false;
      if (token.active) {
        setSaving(false);
        if (status !== 'saved') void token.read();
      }
    }
    return status;
  }

  return { snapshot, problem, saving, save, retry: () => { void control.current?.read?.(); } };
}
