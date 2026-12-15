import { useRef } from 'react';
import { Archive, ArrowUpRight, AlertTriangle, ShoppingCart, Snowflake, Tags } from 'lucide-react';
import { MealPlanView } from '../meal-planning/MealPlanView.jsx';
import { CookingView } from '../meal-planning/CookingView.jsx';
import { TodayMeal } from './TodayMeal.jsx';
import { QuickActions } from './QuickActions.jsx';
import { DashboardAlerts } from './DashboardAlerts.jsx';
import { ShoppingPreview } from './ShoppingPreview.jsx';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';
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
  quickActionsDisabled, receiptDisabled, onScanReceipt, onAddStock,
  stockCount, totalStockUnits, lowCount, totalPortions, availableMealCount,
  mealCount, catalogCount, shopping, expiring, days,
  planByDate, meals, fileUrls, fillPlan, setPickerDay,
  removePlan, stock, cookBySlot, resolveIngredientStock, needs, editRecipeIngredients,
  cookDone, setCookPicker, removeCook, addMissingRecipeIngredients
}) {
  const cookingHeadingRef = useRef(null);
  const actionsDisabled = navigationDisabled || editingDisabled || quickActionsDisabled;
  const freeCookSlot = Array.from({ length: COOK_SLOTS }, (_, index) => index + 1)
    .find(slot => !cookBySlot[slot]);

  function openCooking() {
    if (actionsDisabled) return;
    if (freeCookSlot !== undefined) setCookPicker(freeCookSlot);
    else cookingHeadingRef.current?.focus();
  }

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
        date={days[0]} entry={planByDate[days[0]]} meals={meals}
        fileUrls={fileUrls} disabled={actionsDisabled}
        onPlan={setPickerDay}
      />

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

      <QuickActions disabled={actionsDisabled} receiptDisabled={receiptDisabled}
        onScanReceipt={onScanReceipt} onAddStock={onAddStock} onCook={openCooking}
        cookingFull={freeCookSlot === undefined}/>

      <div className="dashboard-layout">
        <DashboardAlerts expiring={expiring} lowCount={lowCount}
          navigationDisabled={navigationDisabled} onNavigate={onNavigate}/>

        <fieldset className="dashboard-content" disabled={editingDisabled} aria-label="Essens- und Kochplanung">
          <MealPlanView
            days={days} planByDate={planByDate} meals={meals}
            fileUrls={fileUrls} fillPlan={fillPlan} setPickerDay={setPickerDay}
            removePlan={removePlan}
          />

          <CookingView
            headingRef={cookingHeadingRef}
            cookBySlot={cookBySlot} stock={stock} meals={meals} fileUrls={fileUrls}
            resolveIngredientStock={resolveIngredientStock} needs={needs} editRecipeIngredients={editRecipeIngredients}
            cookDone={cookDone} setCookPicker={setCookPicker} removeCook={removeCook}
            addMissingRecipeIngredients={addMissingRecipeIngredients}
          />
        </fieldset>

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
      </div>
    </div>
  );
}
