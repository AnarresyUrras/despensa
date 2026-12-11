import { Clock, AlertTriangle } from 'lucide-react';
import { fmtDate } from '../../utils/dates.js';
import { expiryInfo } from '../../utils/expiry.js';
import { badgeStyle } from '../../components/ui/presentation.js';
import { MealPlanView } from '../meal-planning/MealPlanView.jsx';
import { CookingView } from '../meal-planning/CookingView.jsx';

export function DashboardView({
  onNavigate, navigationDisabled, editingDisabled,
  stockCount, totalStockUnits, lowCount, totalPortions, availableMealCount,
  mealCount, catalogCount, shopping, expiring, days,
  planByDate, meals, fileUrls, fillPlan, setPickerDay,
  removePlan, cookBySlot, resolveIngredientStock, needs, editRecipeIngredients,
  cookDone, setCookPicker, removeCook
}) {
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">ÜBERSICHT</p>
          <h1>Was haben wir zu Hause?</h1>
          <p>
            Ein schneller Überblick über Vorrat,
            Gefrierschrank und Einkäufe.
          </p>
        </div>
      </div>

      <div className="stats">
        <button type="button" className="stat" disabled={navigationDisabled} onClick={() => onNavigate('stock')}>
          <span>Erfasste Produkte</span>
          <b>{stockCount}</b>
          <small>
            ca. {totalStockUnits} Einheiten
            {lowCount > 0 ? ` · ${lowCount} unter Mindestbestand` : ''}
          </small>
        </button>

        <button type="button" className="stat" disabled={navigationDisabled} onClick={() => onNavigate('freezer')}>
          <span>Eingefrorene Portionen</span>
          <b>{totalPortions}</b>
          <small>{availableMealCount} vorrätig · {mealCount} Gerichte gesamt</small>
        </button>

        <button type="button" className="stat" disabled={navigationDisabled} onClick={() => onNavigate('offers')}>
          <span>Produkte im Katalog</span>
          <b>{catalogCount}</b>
          <small>Mit Referenzpreisen</small>
        </button>

        <button type="button" className="stat" disabled={navigationDisabled} onClick={() => onNavigate('shopping')}>
          <span>Einkaufsliste</span>
          <b>{shopping.filter(x => !x.done).length}</b>
          <small>Offen</small>
        </button>
      </div>

      <fieldset className="dashboard-content" disabled={editingDisabled}>
        <MealPlanView
          days={days} planByDate={planByDate} meals={meals}
          fileUrls={fileUrls} fillPlan={fillPlan} setPickerDay={setPickerDay}
          removePlan={removePlan}
        />

        <CookingView
          cookBySlot={cookBySlot} meals={meals} fileUrls={fileUrls}
          resolveIngredientStock={resolveIngredientStock} needs={needs} editRecipeIngredients={editRecipeIngredients}
          cookDone={cookDone} setCookPicker={setCookPicker} removeCook={removeCook}
        />

        <div className="two-col">
          <section className="card">
            <h2><Clock size={18}/> Läuft bald ab</h2>

            {expiring.map(x => {
              const info = expiryInfo(x.expiry);
              return (
                <div className="compact-row" key={x.id}>
                  <span
                    style={{
                      width: 10, height: 10, borderRadius: '50%', flex: 'none',
                      background: info?.kind === 'bad' ? '#c62828' : '#f9a825'
                    }}
                  />
                  <div>
                    <b>{x.name}</b>
                    <small>
                      MHD {fmtDate(x.expiry)} · {x.closed + x.opened} {x.unit}
                      {info && <span style={badgeStyle(info.kind)}>{info.text}</span>}
                    </small>
                  </div>
                </div>
              );
            })}

            {!expiring.length && (
              <p className="muted">In den nächsten 14 Tagen läuft nichts ab.</p>
            )}
          </section>

          <section className="card">
            <h2>Offene Einkaufsliste</h2>

            {shopping
              .filter(x => !x.done)
              .slice(0, 5)
              .map(x => (
                <div className="compact-row" key={x.id}>
                  <span className="dot"/>
                  <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
                </div>
              ))}

            {!shopping.some(x => !x.done) && (
              <p className="muted">Keine offenen Produkte.</p>
            )}
          </section>
        </div>

        <div className="card tip">
          <AlertTriangle size={18}/>

          <div>
            <b>Spartipp</b>
            <p>
              Prüft vor dem Kauf eines Angebots den Bestand.
              Die App zeigt den erfassten Vorrat neben dem Zielpreis an.
            </p>
          </div>
        </div>
      </fieldset>
    </>
  );
}
