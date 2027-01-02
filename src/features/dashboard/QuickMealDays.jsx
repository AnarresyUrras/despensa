import { CalendarDays, Check, Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { addDays } from '../../utils/dates.js';

const QUICK_DAYS = 7;

export function QuickMealDays({ todayDate, planByDate, meals, disabled, reservationsOnly, onPlan, t, formats }) {
  // Canonical date IDs remain local calendar days. UTC is used only for
  // presenting those date strings, never for shifting the selected day.
  const weekday = new Intl.DateTimeFormat(formats.locale, { weekday: 'short', calendar: 'gregory', timeZone: 'UTC' });
  const dayMonth = new Intl.DateTimeFormat(formats.locale, { day: 'numeric', month: 'numeric', calendar: 'gregory', timeZone: 'UTC' });
  const fullDate = new Intl.DateTimeFormat(formats.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory', timeZone: 'UTC' });
  const days = Array.from({ length: QUICK_DAYS }, (_, index) => addDays(todayDate, index + 1));
  // The full calendar still retains its existing compact semantics. For a
  // date outside this strip, open a fresh picker on a free future day.
  let otherDay = addDays(todayDate, QUICK_DAYS + 1);
  while (planByDate[otherDay]) otherDay = addDays(otherDay, 1);

  return <div className="dashboard-quick-days" role="group" aria-labelledby="dashboard-quick-days-heading">
    <div className="dashboard-quick-days-heading">
      <div>
        <b id="dashboard-quick-days-heading">{t('dashboard.today.futureHeading')}</b>
        <small><Check size={14} aria-hidden="true"/> {t('dashboard.today.plannedLegend')}</small>
      </div>
      <Button variant="ghost" disabled={disabled} onClick={() => onPlan(otherDay)}>
        <CalendarDays size={16} aria-hidden="true"/> {t('dashboard.today.otherDay')}
      </Button>
    </div>
    <div className="dashboard-quick-days-grid">
      {days.map(date => {
        const entry = planByDate[date];
        const done = Boolean(reservationsOnly && entry?.done);
        const mealName = entry ? meals.find(meal => meal.id === entry.mealId)?.name || entry.mealName || t('dashboard.today.unavailableMeal') : '';
        const value = new Date(date + 'T00:00:00Z');
        const label = t(done ? 'dashboard.today.futureDone' : entry ? 'dashboard.today.futureEdit' : 'dashboard.today.futureAdd',
          { date: fullDate.format(value), name: mealName });
        return <Button key={date} variant="outline" className="dashboard-quick-day" data-date={date}
          data-planned={Boolean(entry)} disabled={disabled || done} aria-label={label} title={label} onClick={() => onPlan(date)}>
          <time dateTime={date}><span>{weekday.format(value)}</span><small>{dayMonth.format(value)}</small></time>
          {entry ? <Check size={15} aria-hidden="true"/> : <Plus size={15} aria-hidden="true"/>}
        </Button>;
      })}
    </div>
  </div>;
}
