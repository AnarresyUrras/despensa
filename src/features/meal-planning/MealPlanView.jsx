import React from 'react';
import { Plus, Snowflake, Pencil, X } from 'lucide-react';
import { PLAN_DAYS } from '../../constants/mealPlanning.js';
import { dayLabel } from '../../utils/dates.js';
import { badgeStyle } from '../../components/ui/presentation.js';

export function MealPlanView({
  days, planByDate, meals, fileUrls, fillPlan,
  setPickerDay, removePlan
}) {
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <div
        style={{
          display: 'flex', justifyContent: 'space-between',
          alignItems: 'center', gap: 8, flexWrap: 'wrap'
        }}
      >
        <div>
          <h2 style={{ margin: 0 }}>Essensplan · nächste {PLAN_DAYS} Tage</h2>
          <small className="muted">
            Die Portionen werden am Ende des Tages (00:00 Uhr) automatisch
            aus dem Gefrierschrank abgebucht.
          </small>
        </div>

        <button type="button" className="secondary" onClick={fillPlan}>
          <Plus size={15}/> Vorschläge für leere Tage
        </button>
      </div>

      <div className="plan-grid">
        {days.map((dt, i) => {
          const e = planByDate[dt];
          const meal = e && meals.find(m => m.id === e.mealId);
          const url = meal && fileUrls[meal.photoPath];

          return (
            <div key={dt} className={'plan-card' + (i === 0 ? ' today' : '')}>
              <div className="plan-head">
                <b>{dayLabel(dt)}</b>
                {i === 0 && <span style={badgeStyle('info')}>Heute</span>}
              </div>

              {e ? (
                <>
                  <div className="plan-photo">
                    {url
                      ? <img src={url} alt={'Rezept: ' + e.mealName}/>
                      : <Snowflake size={26}/>}
                  </div>

                  <b className="plan-name">{meal?.name || e.mealName}</b>

                  <small>
                    {e.portions} {e.portions === 1 ? 'Portion' : 'Portionen'}
                    {!meal && ' · Gericht gelöscht'}
                  </small>

                  <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setPickerDay(dt)}
                    >
                      <Pencil size={14}/> Ändern
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Entfernen"
                      onClick={() => removePlan(dt)}
                    >
                      <X size={15}/>
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="plan-add"
                  onClick={() => setPickerDay(dt)}
                >
                  <Plus size={16}/> Essen planen
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
