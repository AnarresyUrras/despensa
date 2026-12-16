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

  const savePlan = (date, mealId, portions, onSuccess, isNew = false) => {
    const occupied = d => isNew && d.plan.some(entry => entry.date === date);
    if (occupied(dataRef.current)) {
      setMessage('Für diesen Tag ist bereits ein Essen geplant.');
      return false;
    }
    let blocked = false;
    return update(d => {
      blocked = occupied(d);
      if (!blocked) savePlanEntry(d, date, mealId, portions);
    }, () => {
      if (!blocked) onSuccess?.();
      else setMessage('Für diesen Tag ist bereits ein Essen geplant.');
    }, formRetry('plan-' + date, [mealId, portions]));
  };

  const removePlan = (date, onSuccess) =>
    update(d => removePlanEntry(d, date), onSuccess);

  // Suggest a meal for the next unplanned date (oldest available meal first).
  const fillPlan = () => {
    const empty = days.filter(dt => !planByDate[dt]).slice(0, 1);
    if (!empty.length) {
      setMessage('Kein freier Tag ausgewählt.');
      return;
    }
    if (!confirm('Nächsten freien Tag mit einem Vorschlag planen (älteste Gerichte zuerst)?')) return;

    let filled = 0;
    update(d => {
      filled = fillEmptyPlanDays(d, empty.filter(date => !d.plan.some(entry => entry.date === date)));
    }, () => setMessage(
      filled
        ? 'Ein Tag geplant. Du kannst ihn mit „Ändern“ anpassen.'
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
