import { CalendarDays, Pencil, Plus, Utensils } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { dayLabel } from '../../utils/dates.js';

export function TodayMeal({ date, entry, meals, fileUrls, disabled, onPlan }) {
  if (!date) return null;

  const meal = entry && meals.find(item => item.id === entry.mealId);
  const photo = meal?.photoPath ? fileUrls[meal.photoPath] : undefined;
  const name = meal?.name || entry?.mealName || 'Gericht nicht verfügbar';

  return (
    <section className={`dashboard-today${photo ? ' dashboard-today--with-photo' : ''}`} aria-labelledby="dashboard-today-heading">
      <div className="dashboard-today-copy">
        <p className="dashboard-today-date">
          <CalendarDays size={16} aria-hidden="true"/> {dayLabel(date)}
          {!photo && <Utensils className="dashboard-today-icon" size={24} aria-hidden="true"/>}
        </p>
        <h2 id="dashboard-today-heading">Heute auf dem Tisch</h2>
        {entry ? (
          <>
            <h3>{name}</h3>
            <p>Geplante Portionen: {entry.portions}</p>
            {!meal && <p className="dashboard-today-warning">Das geplante Gericht ist nicht mehr verfügbar.</p>}
            {entry.done && <p>Bereits abgebucht</p>}
          </>
        ) : (
          <>
            <h3>Noch nichts geplant</h3>
            <p>Wähle ein Gericht aus deinem Gefrierschrank.</p>
          </>
        )}
        <Button disabled={disabled} onClick={() => onPlan(date)}>
          {entry ? <Pencil size={16} aria-hidden="true"/> : <Plus size={16} aria-hidden="true"/>}
          {entry ? 'Heutigen Plan ändern' : 'Für heute planen'}
        </Button>
      </div>
      {photo && (
        <div className="dashboard-today-visual" aria-hidden="true">
          <img src={photo} alt=""/>
        </div>
      )}
    </section>
  );
}
