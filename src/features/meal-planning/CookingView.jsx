import { useAppLocale } from '../../i18n/appLocale.js';
import { useId, useState } from 'react';
import { ChefHat, FileText, ExternalLink, Check, Pencil, X, Plus, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';
import { Button } from '../../components/ui/Button.jsx';
import { CookingIngredientReview, cookingShortageKey } from './CookingIngredientReview.jsx';
import { recipePhysicalShortages } from '../recipes/recipePhysicalShortages.js';
import { recipeAvailability } from '../recipes/recipeAvailability.js';
import { RecipeStockAssignment } from './RecipeStockAssignment.jsx';
import './cooking.css';

const weeklyNumber = (formats, value) => Number.isFinite(value)
  ? formats.formatNumber(value, { maximumSignificantDigits: 17, useGrouping: false })
  : String(value ?? '');

export function CookingView({
  cookBySlot, meals, stock = [], fileUrls, resolveIngredientStock, needs,
  editRecipeIngredients, cookDone, setCookPicker, removeCook, headingRef, addMissingRecipeIngredients, trackRecipeShopping, onStartCooking, cookingModeDisabled, onAssignRecipeStock, freezerLocations
}) {
  const { t, formats } = useAppLocale();
  const number = value => weeklyNumber(formats, value);
  const [expandedIngredients, setExpandedIngredients] = useState({});
  const planned = Array.from({ length: COOK_SLOTS }, (_, index) => {
    const slot = index + 1;
    return { slot, meal: meals.find(m => m.id === cookBySlot[slot]?.mealId) };
  });
  const plannedMeals = planned.map(item => item.meal).filter(Boolean);
  const combinedShopping = plannedMeals.length > 1;
  const shortages = recipePhysicalShortages(plannedMeals, stock, meals);
  const availability = recipeAvailability(plannedMeals, stock, meals);
  let offset = 0;
  const bySlot = new Map(planned.map(({ slot, meal }) => {
    const count = meal?.recipeIngredients?.length || 0;
    const rows = availability.slice(offset, offset + count);
    offset += count;
    return [slot, rows];
  }));
  const assignmentTargets = new Map();
  if (combinedShopping && onAssignRecipeStock) {
    for (const { slot, meal } of planned) {
      bySlot.get(slot).forEach((row, index) => {
        if (row.status !== 'short') return;
        const key = cookingShortageKey(row);
        const targets = assignmentTargets.get(key) || [];
        if (!targets.some(target => target.meal.id === meal.id && target.index === index)) {
          targets.push({ meal, index });
          assignmentTargets.set(key, targets);
        }
      });
    }
  }
  // Keep the allocation order above; only prioritize existing recipes visually.
  const displayed = [...planned].sort((a, b) => Number(Boolean(b.meal)) - Number(Boolean(a.meal)));
  return (
    <section className="card dashboard-cooking" aria-labelledby="cooking-section-heading" aria-describedby="cooking-plan-help">
      <h2 id="cooking-section-heading" ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="cooking-section-heading">
        <ChefHat size={20} aria-hidden="true"/> {t('recipes.weekly.heading')}
      </h2>
      <small id="cooking-plan-help" className="muted">{t('recipes.weekly.planHelp')}</small>
      <div className="cook-grid">
        {displayed.map(({ slot, meal }) => {
          const c = cookBySlot[slot];
          const url = meal?.photoPath ? fileUrls[meal.photoPath] : undefined;
          const pdf = meal?.pdfPath ? fileUrls[meal.pdfPath] : undefined;
          const rows = bySlot.get(slot) || [];
          const legacyRows = meal?.recipeIngredients?.length ? [] : (meal?.ingredients || []).map(ing => {
            const st = resolveIngredientStock(ing);
            const have = st ? st.closed + st.opened : 0;
            const need = st ? (needs.byStock.get(st.id)?.need || ing.qty) : 0;
            return { ing, st, have, ok: Boolean(st && have >= need) };
          });
          const ingredientCount = rows.length || legacyRows.length;
          const missing = rows.length ? rows.filter(item => item.status === 'short').length : legacyRows.filter(item => !item.ok).length;
          const review = rows.filter(item => item.status === 'review').length;
          const ready = missing === 0 && review === 0;
          const ingredientSummary = [
            missing > 0 && t('recipes.weekly.ingredientShort', { count: missing, amount: number(missing) }),
            review > 0 && t('recipes.weekly.review', { count: review, amount: number(review) })
          ].filter(Boolean).join(' · ');

          const recipeKey = JSON.stringify([c?.instanceId ?? null, meal?.id ?? null]);
          const ingredientsOpen = expandedIngredients[slot] === recipeKey;
          const ingredientListId = `cooking-slot-ingredients-${slot}`;

          return (
            <article key={slot} className="cook-card" aria-label={t('recipes.weekly.slot', { slot: number(slot) })}>
              {meal ? (
                <>
                  <div className="dashboard-cook-recipe">
                    <div className="dashboard-cook-photo" aria-hidden="true">
                      {url ? <img src={url} alt=""/> : <ChefHat size={24}/>}
                    </div>
                    <div className="dashboard-cook-details">
                      <div className="dashboard-cook-title">
                        <b>{meal.name}</b>
                      </div>
                      {meal.category && <small>{meal.category}</small>}
                      {ingredientCount > 0 ? (
                        <Button variant="ghost" className="dashboard-cook-summary" data-ready={ready}
                          aria-label={t('recipes.weekly.ingredients')} aria-describedby={`${ingredientListId}-summary`}
                          aria-expanded={ingredientsOpen} aria-controls={ingredientListId}
                          onClick={() => setExpandedIngredients(previous => ({
                            ...previous,
                            [slot]: ingredientsOpen ? null : recipeKey
                          }))}>
                          {ready ? <Check size={16} aria-hidden="true"/> : <AlertTriangle size={16} aria-hidden="true"/>}
                          <span id={`${ingredientListId}-summary`}>{ready ? t('recipes.weekly.ready') : ingredientSummary}</span>
                          {ingredientsOpen ? <ChevronUp size={16} aria-hidden="true"/> : <ChevronDown size={16} aria-hidden="true"/>}
                        </Button>
                      ) : (
                        <Button variant="ghost" className="dashboard-cook-summary dashboard-cook-add-ingredients"
                          aria-label={t('recipes.weekly.addIngredients')} onClick={() => editRecipeIngredients(meal.id)}>
                          <AlertTriangle size={16} aria-hidden="true"/>
                          <span><span className="dashboard-cook-no-ingredients">{t('recipes.weekly.noIngredients')}</span><span className="dashboard-cook-add-label">{t('recipes.weekly.addIngredients')}</span></span>
                          <Plus size={16} aria-hidden="true"/>
                        </Button>
                      )}
                    </div>
                    {(pdf || meal.recipeUrl) && <div className="dashboard-cook-media">
                      {pdf && (
                        <a href={pdf} target="_blank" rel="noreferrer" className="dashboard-cook-link"
                          aria-label={t('recipes.weekly.pdf')} title={t('recipes.weekly.pdf')}>
                          <FileText size={18} aria-hidden="true"/>
                        </a>
                      )}
                      {meal.recipeUrl && (
                        <a href={meal.recipeUrl} target="_blank" rel="noreferrer" className="dashboard-cook-link"
                          aria-label={t('recipes.weekly.link')} title={t('recipes.weekly.link')}>
                          <ExternalLink size={18} aria-hidden="true"/>
                        </a>
                      )}
                    </div>}
                  </div>

                  <div className="dashboard-cook-actions" data-has-start={Boolean(onStartCooking)}>
                    {onStartCooking && (
                      <Button className="dashboard-cook-start" id={'cooking-slot-start-' + slot} disabled={cookingModeDisabled}
                        aria-label={t('recipes.weekly.start')} title={t('recipes.weekly.start')}
                        onClick={event => onStartCooking(meal.id, event.currentTarget.id, slot)}>
                        <ChefHat size={18} aria-hidden="true"/> {t('recipes.weekly.mode')}
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => cookDone(slot)}>
                      <Check size={16} aria-hidden="true"/> {t('recipes.weekly.done')}
                    </Button>
                    <Button variant="outline" className="ui-icon-button dashboard-cook-edit"
                      title={t('recipes.weekly.edit')} aria-label={t('recipes.weekly.editSlot', { slot: number(slot) })} onClick={() => setCookPicker(slot)}>
                      <Pencil size={18} aria-hidden="true"/>
                    </Button>
                    <Button variant="ghost" className="ui-icon-button dashboard-cook-remove"
                      title={t('recipes.weekly.remove')} aria-label={t('recipes.weekly.removeSlot', { slot: number(slot) })} onClick={() => removeCook(slot)}>
                      <X size={18} aria-hidden="true"/>
                    </Button>
                  </div>

                  {meal.recipeIngredients?.length > 0 ? (
                    <CookingIngredientReview key={recipeKey} id={ingredientListId} open={ingredientsOpen}
                      rows={rows} meal={meal} stock={stock} freezerLocations={freezerLocations} onAssign={onAssignRecipeStock}
                      shortages={!combinedShopping && addMissingRecipeIngredients ? shortages : undefined}
                      onAdd={addMissingRecipeIngredients}
                      tracking={trackRecipeShopping ? Boolean(meal.shoppingIntents?.some(intent=>intent.id==='cook:'+(c.instanceId ?? c.id))) : undefined}
                      onTrack={trackRecipeShopping ? ()=>trackRecipeShopping(slot) : undefined}/>
                  ) : meal.ingredients?.length > 0 ? (
                    <div id={ingredientListId} className="dashboard-cook-ingredients" hidden={!ingredientsOpen}>
                      <ul className="cook-ings" aria-label={t('recipes.weekly.ingredients')}>
                        {legacyRows.map(({ ing, st, have, ok }, k) => {
                          return (
                            <li key={k} className="dashboard-cook-ingredient" data-availability={st ? (ok ? 'available' : 'short') : 'missing'}>
                              {ok ? '✓' : st ? '✗' : '•'} {ing.name || st?.name} ×{number(ing.qty)}
                              {st && !ok ? t('recipes.weekly.stock', { amount: number(have) }) : ''}
                              {!st ? t('recipes.weekly.notInStock') : ''}
                              <small className="dashboard-cook-ingredient-status">{ok ? t('recipes.weekly.available') : st ? t('recipes.weekly.notEnough') : t('recipes.weekly.missing')}</small>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  {c && <p className="dashboard-cook-empty">{t('recipes.weekly.missingRecipe')}</p>}
                  <Button variant="outline" className="plan-add" aria-label={t('recipes.weekly.pickSlot', { slot: number(slot) })} onClick={() => setCookPicker(slot)}>
                    <Plus size={16} aria-hidden="true"/> {t('recipes.weekly.pick')}
                  </Button>
                </>
              )}
            </article>
          );
        })}
      </div>
      {combinedShopping && addMissingRecipeIngredients && shortages.length > 0 && (
        <ShortageSelection
          key={JSON.stringify(planned.map(item => item.meal?.id ?? null))}
          shortages={shortages}
          onAdd={addMissingRecipeIngredients}
          assignmentTargets={assignmentTargets} stock={stock} freezerLocations={freezerLocations} onAssignRecipeStock={onAssignRecipeStock}
        />
      )}
    </section>
  );
}

function ShortageSelection({ shortages, onAdd, assignmentTargets, stock, freezerLocations, onAssignRecipeStock }) {
  const { t, formats } = useAppLocale();
  const number = value => weeklyNumber(formats, value);
  const [excluded, setExcluded] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const rows = shortages.map(item => ({ ...item, key: cookingShortageKey(item) }));
  const selected = rows.filter(item => !excluded.includes(item.key)).map(item => item.key);
  return (
    <div className="dashboard-cook-shortages">
      <Button variant="ghost" className="dashboard-cook-shortages-toggle"
        aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(previous => !previous)}>
        <span>{t('recipes.weekly.shortageCount', { amount: number(rows.length) })}</span>
        {expanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}
      </Button>
      <fieldset id={panelId} className="dashboard-cook-shortages-panel" aria-label={t('recipes.weekly.shortages')} hidden={!expanded}>
        {rows.map(item => (
          <div key={item.key}>
            <label className="dashboard-cook-shortage-option">
              <input type="checkbox" checked={!excluded.includes(item.key)} onChange={event => {
                const checked = event.target.checked;
                setExcluded(previous => checked ? previous.filter(key => key !== item.key) : [...previous, item.key]);
              }}/>
              <span>{item.name}</span>
              <span className="dashboard-cook-shortage-quantity">{number(item.qty)} {item.unit}</span>
            </label>
            {(assignmentTargets.get(item.key) || []).map(({ meal, index }) => (
              <RecipeStockAssignment key={JSON.stringify([meal.id, index])} meal={meal} index={index}
                stock={stock} freezerLocations={freezerLocations} onAssign={onAssignRecipeStock} showRecipe/>
            ))}
          </div>
        ))}
        <Button disabled={selected.length === 0} onClick={() => onAdd(selected)}>
          {t('recipes.weekly.shopping', { amount: number(selected.length) })}
        </Button>
      </fieldset>
    </div>
  );
}
