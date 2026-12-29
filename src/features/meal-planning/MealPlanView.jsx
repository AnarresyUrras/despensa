import { RecipeCost } from '../recipes/RecipeCost.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { Plus, Snowflake, Pencil, X } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import './meal-plan.css';

export function MealPlanView({
  days, todayDate = days[0], planByDate, meals, fileUrls, fillPlan,
  setPickerDay, removePlan, recipeCostContext, reservationsOnly = false, t: translator, formats: formatters
}) {
  const { t, formats } = useAppLocale(translator, formatters);
  const pastPending = reservationsOnly ? Object.entries(planByDate)
    .filter(([date, plan]) => date < todayDate && plan?.done === false && plan.id === 'plan:' + date)
    .sort(([a], [b]) => b.localeCompare(a)) : [];
  return (
    <section className="card dashboard-meal-plan" aria-labelledby="meal-plan-heading">
      <div className="dashboard-plan-header">
        <div>
          <h2 id="meal-plan-heading">{t('mealPlan.heading')}</h2>
          <small className="muted">
            {reservationsOnly ? t('mealPlan.reservationsOnly') : <>
              <span className="dashboard-plan-desktop-explanation">
                {t('mealPlan.deductionDesktop')}
              </span>
              <span className="dashboard-plan-mobile-explanation">
                {t('mealPlan.deductionMobile')}
              </span>
            </>}
          </small>
        </div>

        <Button variant="secondary" onClick={fillPlan}>
          <Plus size={16} aria-hidden="true"/> {t('mealPlan.suggest')}
        </Button>
      </div>

      <ul className="plan-grid dashboard-plan-grid" aria-label={t('mealPlan.days')}>
        {days.map(dt => {
          const e = planByDate[dt];
          const meal = e && meals.find(m => m.id === e.mealId);
          const url = meal?.photoPath ? fileUrls[meal.photoPath] : undefined;
          const label = formats.formatWeekdayDate(dt);

          return (
            <li key={dt} className={'plan-card' + (dt === todayDate ? ' today' : '')} data-date={dt}>
              <div className="plan-head" aria-current={dt === todayDate ? 'date' : undefined}>
                <b><time dateTime={dt}>{label}</time></b>
                {dt === todayDate && <span className="dashboard-plan-today">{t('mealPlan.today')}</span>}
              </div>

              {e ? (
                <>
                  <div className="dashboard-plan-entry">
                    <div className="plan-photo" aria-hidden="true">
                      {url ? <img src={url} alt=""/> : <Snowflake size={20}/>}
                    </div>
                    <div className="dashboard-plan-details">
                      <b className="plan-name">{meal?.name || e.mealName}</b>
                      <small>{t('mealPlan.portions', { count: e.portions, amount: formats.formatNumber(e.portions, { useGrouping: false }) })}</small>
                      {meal && <RecipeCost meal={meal} context={recipeCostContext} servings={e.portions} showBatch t={t} formats={formats}/>}
                      {!meal && <small className="dashboard-plan-warning">{t('mealPlan.deleted')}</small>}
                      {e.done && <small>{t('mealPlan.done')}</small>}
                    </div>
                  </div>

                  {(!reservationsOnly || !e.done) && <div className="dashboard-plan-actions">
                    <Button variant="secondary" className="dashboard-plan-edit" title={t('mealPlan.edit')} aria-label={t('mealPlan.editDate', { date: label })} onClick={() => setPickerDay(dt)}>
                      <Pencil size={14} aria-hidden="true"/> <span className="dashboard-plan-edit-label">{t('mealPlan.edit')}</span>
                    </Button>
                    <Button variant="ghost" className="ui-icon-button dashboard-plan-remove"
                      title={t('mealPlan.remove')} aria-label={t('mealPlan.removeDate', { date: label })} onClick={() => removePlan(dt)}>
                      <X size={16} aria-hidden="true"/>
                    </Button>
                  </div>}
                </>
              ) : (
                <Button variant="outline" className="plan-add" aria-label={t('mealPlan.addDate', { date: label })} onClick={() => setPickerDay(dt)}>
                  <Plus size={16} aria-hidden="true"/> {t('mealPlan.add')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {pastPending.length > 0 && (
        <details className="dashboard-plan-past">
          <summary>{t('mealPlan.pendingPast')}</summary>
          <small className="muted">{t('mealPlan.pendingPastHelp')}</small>
          <ul>
            {pastPending.map(([date, entry]) => {
              const label = formats.formatWeekdayDate(date);
              return (
                <li key={date}>
                  <time dateTime={date}>{label}</time> {' '}
                  {meals.find(meal => meal.id === entry.mealId)?.name || entry.mealName} {' '}
                  <Button variant="ghost" aria-label={t('mealPlan.removeDate', { date: label })}
                    onClick={() => removePlan(date)}>{t('mealPlan.remove')}</Button>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}
