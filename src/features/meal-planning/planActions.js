import { defaultTranslator } from '../../i18n/index.js';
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
  setMessage,
  t = defaultTranslator.t
}) {

  const reservedFor = (mealId, exceptDate) =>
    reservedPortions(dataRef.current.plan, mealId, exceptDate);

  const savePlan = (date, mealId, portions, onSuccess, isNew = false) => {
    const occupied = d => isNew && d.plan.some(entry => entry.date === date);
    if (occupied(dataRef.current)) {
      setMessage(t('mealPlan.validation.occupied'));
      return false;
    }
    let blocked = false;
    return update(d => {
      blocked = occupied(d);
      if (!blocked) savePlanEntry(d, date, mealId, portions);
    }, () => {
      if (!blocked) onSuccess?.();
      else setMessage(t('mealPlan.validation.occupied'));
    }, formRetry('plan-' + date, [mealId, portions]));
  };

  const removePlan = (date, onSuccess) =>
    update(d => removePlanEntry(d, date), onSuccess);

  // Suggest a meal for the next unplanned date (oldest available meal first).
  const fillPlan = () => {
    const empty = days.filter(dt => !planByDate[dt]).slice(0, 1);
    if (!empty.length) {
      setMessage(t('mealPlan.validation.noDay'));
      return;
    }
    if (!confirm(t('mealPlan.confirmSuggestion'))) return;

    let filled = 0;
    update(d => {
      filled = fillEmptyPlanDays(d, empty.filter(date => !d.plan.some(entry => entry.date === date)));
    }, () => setMessage(
      filled
        ? t('mealPlan.notice.suggested')
        : t('mealPlan.notice.noPortions')
    ));
  };

  return {
    reservedFor,
    savePlan,
    removePlan,
    fillPlan
  };
}
