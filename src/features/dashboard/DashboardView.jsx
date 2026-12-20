import { Archive, ArrowUpRight, AlertTriangle, ShoppingCart, Snowflake, Tags } from 'lucide-react';
import { MealPlanView } from '../meal-planning/MealPlanView.jsx';
import { CookingView } from '../meal-planning/CookingView.jsx';
import { TodayMeal } from './TodayMeal.jsx';
import { DashboardAlerts } from './DashboardAlerts.jsx';
import { ShoppingPreview } from './ShoppingPreview.jsx';
import './dashboard.css';

function SummaryCard({ section, icon: Icon, label, value, children, disabled, onClick }) {
  return (
    <button
      type="button"
      className="stat dashboard-summary-card"
      data-dashboard-section={section}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="dashboard-summary-icons" aria-hidden="true">
        <Icon size={24}/>
        <ArrowUpRight size={18}/>
      </span>
      <span className="dashboard-summary-label">{label}</span>
      <b>{value}</b>
      <small>{children}</small>
    </button>
  );
}

export function DashboardView({
  onNavigate, navigationDisabled, editingDisabled,
  quickActionsDisabled,
  stockCount, totalStockUnits, lowCount, totalPortions, availableMealCount,
  mealCount, catalogCount, shopping, expiring, days, todayDate = days[0],
  planByDate, meals, fileUrls, fillPlan, setPickerDay,
  removePlan, stock, cookBySlot, resolveIngredientStock, needs, editRecipeIngredients,
  cookDone, setCookPicker, removeCook, addMissingRecipeIngredients, onStartCooking, cookingModeDisabled, onAssignRecipeStock, freezerLocations
}) {
  const actionsDisabled = navigationDisabled || editingDisabled || quickActionsDisabled;

  return (
    <div className="dashboard-page">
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

      <TodayMeal
        date={todayDate} entry={planByDate[todayDate]} meals={meals}
        fileUrls={fileUrls} disabled={actionsDisabled}
        onPlan={setPickerDay}
      />

      <div className="dashboard-layout">
        <fieldset className="dashboard-content" disabled={actionsDisabled} aria-label="Essens- und Kochplanung">
          <CookingView
            cookBySlot={cookBySlot} stock={stock} meals={meals} fileUrls={fileUrls}
            resolveIngredientStock={resolveIngredientStock} needs={needs} editRecipeIngredients={editRecipeIngredients}
            cookDone={cookDone} setCookPicker={setCookPicker} removeCook={removeCook}
            addMissingRecipeIngredients={addMissingRecipeIngredients} onAssignRecipeStock={onAssignRecipeStock} freezerLocations={freezerLocations}
            onStartCooking={onStartCooking} cookingModeDisabled={cookingModeDisabled}
          />
          <MealPlanView
            days={days} todayDate={todayDate} planByDate={planByDate} meals={meals}
            fileUrls={fileUrls} fillPlan={fillPlan} setPickerDay={setPickerDay}
            removePlan={removePlan}
          />
        </fieldset>

        <div className="stats dashboard-summary">
          <SummaryCard
            section="pantry" icon={Archive} label="Erfasste Produkte" value={stockCount}
            disabled={navigationDisabled} onClick={() => onNavigate('stock')}
          >
            ca. {totalStockUnits} Einheiten
            {lowCount > 0 ? ` · ${lowCount} unter Mindestbestand` : ''}
          </SummaryCard>
          <SummaryCard
            section="freezer" icon={Snowflake} label="Eingefrorene Portionen" value={totalPortions}
            disabled={navigationDisabled} onClick={() => onNavigate('freezer')}
          >
            {availableMealCount} vorrätig · {mealCount} Gerichte gesamt
          </SummaryCard>
          <SummaryCard
            section="offers" icon={Tags} label="Produkte im Katalog" value={catalogCount}
            disabled={navigationDisabled} onClick={() => onNavigate('offers')}
          >
            Mit Referenzpreisen
          </SummaryCard>
          <SummaryCard
            section="shopping" icon={ShoppingCart} label="Einkaufsliste"
            value={shopping.filter(x => !x.done).length}
            disabled={navigationDisabled} onClick={() => onNavigate('shopping')}
          >
            Offen
          </SummaryCard>
        </div>

        <aside className="dashboard-sidebar">
          <DashboardAlerts expiring={expiring} lowCount={lowCount}
            navigationDisabled={navigationDisabled} onNavigate={onNavigate}/>
          <ShoppingPreview shopping={shopping} navigationDisabled={navigationDisabled}
            onNavigate={onNavigate}/>

          <div className="card tip dashboard-saving-tip">
            <AlertTriangle size={18} aria-hidden="true"/>
            <div>
              <b>Spartipp</b>
              <p>
                Prüft vor dem Kauf eines Angebots den Bestand.
                Die App zeigt den erfassten Vorrat neben dem Zielpreis an.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
