import { useAppLocale } from '../../i18n/appLocale.js';
import { Archive, ArrowUpRight, AlertTriangle, Snowflake, Tags, Bell } from 'lucide-react';
import { MealPlanView } from '../meal-planning/MealPlanView.jsx';
import { CookingView } from '../meal-planning/CookingView.jsx';
import { TodayMeal } from './TodayMeal.jsx';
import { DashboardAlerts } from './DashboardAlerts.jsx';
import { ShoppingPreview } from './ShoppingPreview.jsx';
import { dashboardAmount } from './dashboardFormatting.js';
import { Button } from '../../components/ui/Button.jsx';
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
  onboarding, onNavigate, navigationDisabled, editingDisabled,
  quickActionsDisabled,
  stockCount, totalStockUnits, lowCount, totalPortions, availableMealCount,
  mealCount, catalogCount, shopping, expiring, days, todayDate = days[0],
  planByDate, meals, recipeCostContext, fileUrls, fillPlan, setPickerDay, reservationsOnly = false,
  removePlan, stock, cookBySlot, resolveIngredientStock, needs, editRecipeIngredients,
  cookDone, setCookPicker, removeCook, addMissingRecipeIngredients, trackRecipeShopping, onStartCooking, cookingModeDisabled, onAssignRecipeStock, freezerLocations,
  t: translator, formats: formatters
}) {
  const { t, formats } = useAppLocale(translator, formatters);
  const actionsDisabled = navigationDisabled || editingDisabled || quickActionsDisabled;
  const units = dashboardAmount(formats, totalStockUnits);
  const pantrySummary = lowCount > 0
    ? t('dashboard.summary.pantryWithLow', { units, low: dashboardAmount(formats, lowCount) })
    : t('dashboard.summary.pantry', { units });

  return (
    <div className="dashboard-page">
      <div className="page-title dashboard-heading">
        <div>
          <p className="eyebrow">{t('dashboard.header.eyebrow')}</p>
          <h1>{t('dashboard.header.title')}</h1>
        </div>
        <Button variant="outline" className="dashboard-notification-shortcut" disabled={navigationDisabled}
          aria-label={t('notificationCenter.title')} onClick={() => onNavigate('notifications')}>
          <Bell size={19} aria-hidden="true"/> <span>{t('notificationCenter.title')}</span>
        </Button>
      </div>

      {onboarding}

      <div className="dashboard-layout">
        <TodayMeal
          date={todayDate} entry={planByDate[todayDate]} planByDate={planByDate} meals={meals} recipeCostContext={recipeCostContext}
          fileUrls={fileUrls} disabled={actionsDisabled} reservationsOnly={reservationsOnly}
          onPlan={setPickerDay} t={t} formats={formats}
        />
        <fieldset className="dashboard-content dashboard-cooking-zone" disabled={actionsDisabled} aria-label={t('recipes.weekly.heading')}>
          <CookingView
            cookBySlot={cookBySlot} stock={stock} meals={meals} fileUrls={fileUrls}
            resolveIngredientStock={resolveIngredientStock} needs={needs} editRecipeIngredients={editRecipeIngredients}
            cookDone={cookDone} setCookPicker={setCookPicker} removeCook={removeCook}
            addMissingRecipeIngredients={addMissingRecipeIngredients} trackRecipeShopping={trackRecipeShopping} onAssignRecipeStock={onAssignRecipeStock} freezerLocations={freezerLocations}
            onStartCooking={onStartCooking} cookingModeDisabled={cookingModeDisabled}
          />
        </fieldset>

        <DashboardAlerts expiring={expiring} lowCount={lowCount}
          navigationDisabled={navigationDisabled} onNavigate={onNavigate} t={t} formats={formats}/>
        <ShoppingPreview shopping={shopping} navigationDisabled={navigationDisabled}
          onNavigate={onNavigate} t={t} formats={formats}/>

        <fieldset className="dashboard-content dashboard-meal-zone" disabled={actionsDisabled} aria-label={t('mealPlan.heading')}>
          <MealPlanView
            days={days} todayDate={todayDate} planByDate={planByDate} meals={meals}
            fileUrls={fileUrls} fillPlan={fillPlan} setPickerDay={setPickerDay}
            removePlan={removePlan} recipeCostContext={recipeCostContext} reservationsOnly={reservationsOnly} t={t} formats={formats}
          />
        </fieldset>

        <div className="stats dashboard-summary">
          <SummaryCard
            section="pantry" icon={Archive} label={t('dashboard.summary.pantryTitle')} value={dashboardAmount(formats, stockCount)}
            disabled={navigationDisabled} onClick={() => onNavigate('stock')}
          >
            {pantrySummary}
          </SummaryCard>
          <SummaryCard
            section="freezer" icon={Snowflake} label={t('dashboard.summary.freezerTitle')} value={dashboardAmount(formats, totalPortions)}
            disabled={navigationDisabled} onClick={() => onNavigate('freezer')}
          >
            {t('dashboard.summary.freezer', {
              available: dashboardAmount(formats, availableMealCount),
              total: dashboardAmount(formats, mealCount)
            })}
          </SummaryCard>
          <SummaryCard
            section="offers" icon={Tags} label={t('dashboard.summary.catalogTitle')} value={dashboardAmount(formats, catalogCount)}
            disabled={navigationDisabled} onClick={() => onNavigate('offers')}
          >
            {t('dashboard.summary.catalog')}
          </SummaryCard>
        </div>

        <div className="card tip dashboard-saving-tip">
          <AlertTriangle size={18} aria-hidden="true"/>
          <div>
            <b>{t('dashboard.tip.title')}</b>
            <p>{t('dashboard.tip.description')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
