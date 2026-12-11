import {
  reservedPortions,
  savePlanEntry,
  removePlanEntry,
  fillEmptyPlanDays
} from './planRules.js';

export function createPlanActions({
  dataRef,
  days,
  planByDate,
  update,
  formRetry,
  setMessage
}) {

  const reservedFor = (mealId, exceptDate) =>
    reservedPortions(dataRef.current.plan, mealId, exceptDate);

  const savePlan = (date, mealId, portions, onSuccess) =>
    update(d => savePlanEntry(d, date, mealId, portions), onSuccess, formRetry('plan-' + date, [mealId, portions]));

  const removePlan = (date, onSuccess) =>
    update(d => removePlanEntry(d, date), onSuccess);

  // Leere Tage mit den ältesten Gerichten füllen (reihum, je 2 Portionen)
  const fillPlan = () => {
    const empty = days.filter(dt => !planByDate[dt]);
    if (!empty.length) {
      setMessage('Alle Tage sind schon geplant.');
      return;
    }
    if (!confirm('Leere Tage mit Vorschlägen füllen (älteste Gerichte zuerst)?')) return;

    let filled = 0;
    update(d => {
      filled = fillEmptyPlanDays(d, empty);
    }, () => setMessage(
      filled
        ? `${filled} Tage geplant. Du kannst jeden Tag mit „Ändern“ anpassen.`
        : 'Keine Gerichte mit freien Portionen vorhanden.'
    ));
  };

  return {
    reservedFor,
    savePlan,
    removePlan,
    fillPlan
  };
}
