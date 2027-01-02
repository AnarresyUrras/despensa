import { RecipeCost } from '../recipes/RecipeCost.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { CalendarDays, Pencil, Plus, Utensils } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { QuickMealDays } from './QuickMealDays.jsx';
import { dashboardAmount } from './dashboardFormatting.js';

export function TodayMeal({ date, entry, planByDate, meals, recipeCostContext, fileUrls, disabled, reservationsOnly, onPlan, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  if (!date) return null;

  const meal = entry && meals.find(item => item.id === entry.mealId);
  const photo = meal?.photoPath ? fileUrls[meal.photoPath] : undefined;
  const name = meal?.name || entry?.mealName || t('dashboard.today.unavailableMeal');

  return (
    <section className={`dashboard-today${photo ? ' dashboard-today--with-photo' : ''}`} aria-labelledby="dashboard-today-heading">
      <div className="dashboard-today-copy">
        <p className="dashboard-today-date">
          <CalendarDays size={16} aria-hidden="true"/> {formats.formatWeekdayDate(date)}
          {!photo && <Utensils className="dashboard-today-icon" size={24} aria-hidden="true"/>}
        </p>
        <h2 id="dashboard-today-heading">{t('dashboard.today.heading')}</h2>
        {entry ? (
          <>
            <h3>{name}</h3>
            <p>{t('dashboard.today.portions', { count: dashboardAmount(formats, entry.portions) })}</p>
            {meal && <RecipeCost meal={meal} context={recipeCostContext} servings={entry.portions} showBatch t={t} formats={formats}/>}
            {!meal && <p className="dashboard-today-warning">{t('dashboard.today.unavailableWarning')}</p>}
            {entry.done && <p>{t('dashboard.today.done')}</p>}
          </>
        ) : (
          <>
            <h3>{t('dashboard.today.empty')}</h3>
            <p>{t('dashboard.today.emptyHint')}</p>
          </>
        )}
        <Button disabled={disabled} onClick={() => onPlan(date)}>
          {entry ? <Pencil size={16} aria-hidden="true"/> : <Plus size={16} aria-hidden="true"/>}
          {t(entry ? 'dashboard.today.change' : 'dashboard.today.plan')}
        </Button>
      </div>
      {photo && (
        <div className="dashboard-today-visual" aria-hidden="true">
          <img src={photo} alt=""/>
        </div>
      )}
      {planByDate && <QuickMealDays todayDate={date} planByDate={planByDate} meals={meals}
        disabled={disabled} reservationsOnly={reservationsOnly} onPlan={onPlan} t={t} formats={formats}/>}
    </section>
  );
}
