import { Plus, Snowflake, Pencil, X } from 'lucide-react';
import { dayLabel } from '../../utils/dates.js';
import { Button } from '../../components/ui/Button.jsx';
import './meal-plan.css';

export function MealPlanView({
  days, todayDate = days[0], planByDate, meals, fileUrls, fillPlan,
  setPickerDay, removePlan
}) {
  return (
    <section className="card dashboard-meal-plan" aria-labelledby="meal-plan-heading">
      <div className="dashboard-plan-header">
        <div>
          <h2 id="meal-plan-heading">Essensplan</h2>
          <small className="muted">
            <span className="dashboard-plan-desktop-explanation">
              Die Portionen werden am Ende des Tages (00:00 Uhr) automatisch
              aus dem Gefrierschrank abgebucht.
            </span>
            <span className="dashboard-plan-mobile-explanation">
              Portionen werden um 00:00 Uhr automatisch aus dem Gefrierschrank abgebucht.
            </span>
          </small>
        </div>

        <Button variant="secondary" onClick={fillPlan}>
          <Plus size={16} aria-hidden="true"/> Vorschlag für nächsten freien Tag
        </Button>
      </div>

      <ul className="plan-grid dashboard-plan-grid" aria-label="Essensplan nach Tagen">
        {days.map(dt => {
          const e = planByDate[dt];
          const meal = e && meals.find(m => m.id === e.mealId);
          const url = meal?.photoPath ? fileUrls[meal.photoPath] : undefined;
          const label = dayLabel(dt);

          return (
            <li key={dt} className={'plan-card' + (dt === todayDate ? ' today' : '')} data-date={dt}>
              <div className="plan-head" aria-current={dt === todayDate ? 'date' : undefined}>
                <b><time dateTime={dt}>{label}</time></b>
                {dt === todayDate && <span className="dashboard-plan-today">Heute</span>}
              </div>

              {e ? (
                <>
                  <div className="dashboard-plan-entry">
                    <div className="plan-photo" aria-hidden="true">
                      {url ? <img src={url} alt=""/> : <Snowflake size={20}/>}
                    </div>
                    <div className="dashboard-plan-details">
                      <b className="plan-name">{meal?.name || e.mealName}</b>
                      <small>{e.portions} {e.portions === 1 ? 'Portion' : 'Portionen'}</small>
                      {!meal && <small className="dashboard-plan-warning">Gericht gelöscht</small>}
                      {e.done && <small>Bereits abgebucht</small>}
                    </div>
                  </div>

                  <div className="dashboard-plan-actions">
                    <Button variant="secondary" className="dashboard-plan-edit" title="Ändern" aria-label={`Ändern – ${label}`} onClick={() => setPickerDay(dt)}>
                      <Pencil size={14} aria-hidden="true"/> <span className="dashboard-plan-edit-label">Ändern</span>
                    </Button>
                    <Button variant="ghost" className="ui-icon-button dashboard-plan-remove"
                      title="Entfernen" aria-label={`Entfernen – ${label}`} onClick={() => removePlan(dt)}>
                      <X size={16} aria-hidden="true"/>
                    </Button>
                  </div>
                </>
              ) : (
                <Button variant="outline" className="plan-add" aria-label={`Essen planen – ${label}`} onClick={() => setPickerDay(dt)}>
                  <Plus size={16} aria-hidden="true"/> Essen planen
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
