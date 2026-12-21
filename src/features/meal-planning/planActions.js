import { isDatedMealPlanMutation } from '../../domain/normalizedDatedMealPlan.js';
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
  runInventoryWorkflow,
  formRetry,
  setMessage,
  t = defaultTranslator.t
}) {

  const reservedFor = (mealId, exceptDate) =>
    reservedPortions(dataRef.current.plan, mealId, exceptDate);

  const writeDatedPlan = (payload, onSuccess) => {
    if (!isDatedMealPlanMutation(payload)) {
      setMessage(t('mealPlan.validation.changed'));
      return false;
    }
    return runInventoryWorkflow('set_normalized_dated_meal_plan', payload, onSuccess);
  };

  const savePlan = (date, mealId, portions, onSuccess, isNew = false, original = undefined) => {
    const occupied = d => isNew && d.plan.some(entry => entry.date === date);
    if (occupied(dataRef.current)) {
      setMessage(t('mealPlan.validation.occupied'));
      return false;
    }
    if (dataRef.current.storageVersion === 2) {
      return writeDatedPlan({ date, mealId, portions, expected: isNew ? null : original }, onSuccess);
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

  const removePlan = (date, onSuccess, original = undefined) => {
    if (dataRef.current.storageVersion === 2) {
      return writeDatedPlan({ date, mealId: null, portions: null, expected: original }, onSuccess);
    }
    return update(d => removePlanEntry(d, date), onSuccess);
  };

  // Suggest a meal for the next unplanned date (oldest available meal first).
  const fillPlan = () => {
    const empty = days.filter(dt => !planByDate[dt]).slice(0, 1);
    if (!empty.length) {
      setMessage(t('mealPlan.validation.noDay'));
      return;
    }
    if (!confirm(t('mealPlan.confirmSuggestion'))) return;

    if (dataRef.current.storageVersion === 2) {
      const current = dataRef.current;
      const availableDate = empty[0];
      if (current.plan.some(item => item.date === availableDate)) {
        setMessage(t('mealPlan.validation.occupied'));
        return false;
      }
      const draft = { ...current, plan: [...current.plan] };
      if (!fillEmptyPlanDays(draft, [availableDate])) {
        setMessage(t('mealPlan.notice.noPortions'));
        return false;
      }
      const { mealId, portions } = draft.plan.at(-1);
      return writeDatedPlan({ date: availableDate, mealId, portions, expected: null },
        () => setMessage(t('mealPlan.notice.suggested')));
    }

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
