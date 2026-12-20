import { validateConsumptionRule } from './consumptionRules.js';

function invalidConsumption(code, fallback) {
  return Object.assign(new Error(fallback), { code });
}

const numericFields = ['quantity', 'interval', 'minimumStock'];
const ruleFields = ['startDate', ...numericFields, 'intervalUnit', 'enabled', 'notificationsEnabled'];

export function createConsumptionDraft(unit, startDate, rule = null) {
  return {
    unit: rule?.stockUnit ?? unit,
    startDate: rule?.startDate ?? startDate,
    quantity: String(rule?.quantity ?? 1),
    interval: String(rule?.interval ?? 1),
    intervalUnit: rule?.intervalUnit ?? 'day',
    minimumStock: String(rule?.minimumStock ?? 0),
    enabled: rule?.enabled ?? true,
    notificationsEnabled: rule?.notificationsEnabled ?? true
  };
}

// A changed unit must never silently reinterpret a quantity or a threshold.
export function consumptionDraftForUnit(draft, unit) {
  if (!draft || draft.unit === unit) return draft;
  return { ...draft, unit, quantity: '', minimumStock: '', enabled: false };
}

// undefined = untouched rule; null = explicitly removed/unchecked.
// Return undefined for a normal product-only write, including unchanged rules.
export function buildProductConsumptionChange({ draft, rule = null, unit, available }) {
  if (draft === undefined) return undefined;
  if (draft === null && !rule) return undefined;
  let next = null;
  if (draft !== null) {
    const effective = consumptionDraftForUnit(draft, unit);
    next = Object.fromEntries(ruleFields.map(key => [key, effective[key]]));
    for (const key of numericFields) {
      if (!/^\d+$/.test(effective[key])) throw invalidConsumption('consumptionIntegers', 'Bitte gültige ganze Zahlen für den Verbrauch eingeben.');
      next[key] = Number(effective[key]);
    }
    try {
      validateConsumptionRule(next);
      if (typeof next.notificationsEnabled !== 'boolean') throw new Error('Invalid notification preference');
    } catch {
      throw invalidConsumption('consumptionFields', 'Bitte Startdatum, Menge, Intervall und Nachkaufgrenze prüfen.');
    }
    if (rule?.stockUnit === unit && ruleFields.every(key => rule[key] === next[key])) return undefined;
  }
  if (!available) throw invalidConsumption('consumptionOffline', 'Verbrauchsregeln können nur bei aktiver Cloud-Verbindung gespeichert werden.');
  return { expectedRevision: rule?.revision ?? null, expectedUnit: unit, rule: next };
}
