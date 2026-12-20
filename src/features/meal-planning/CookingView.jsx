import { useId, useState } from 'react';
import { ChefHat, FileText, ExternalLink, Check, Pencil, X, Plus, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';
import { Button } from '../../components/ui/Button.jsx';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';
import { recipePhysicalShortages } from '../recipes/recipePhysicalShortages.js';
import { recipeAvailability } from '../recipes/recipeAvailability.js';
import { RecipeStockAssignment } from './RecipeStockAssignment.jsx';
import './cooking.css';

export function CookingView({
  cookBySlot, meals, stock = [], fileUrls, resolveIngredientStock, needs,
  editRecipeIngredients, cookDone, setCookPicker, removeCook, headingRef, addMissingRecipeIngredients, onStartCooking, cookingModeDisabled, onAssignRecipeStock
}) {
  const [expandedIngredients, setExpandedIngredients] = useState({});
  const planned = Array.from({ length: COOK_SLOTS }, (_, index) => {
    const slot = index + 1;
    return { slot, meal: meals.find(m => m.id === cookBySlot[slot]?.mealId) };
  });
  const shortages = recipePhysicalShortages(planned.map(item => item.meal).filter(Boolean), stock, meals);
  const availability = recipeAvailability(planned.map(item => item.meal).filter(Boolean), stock, meals);
  let offset = 0;
  const bySlot = new Map(planned.map(({ slot, meal }) => {
    const count = meal?.recipeIngredients?.length || 0;
    const rows = availability.slice(offset, offset + count);
    offset += count;
    return [slot, rows];
  }));
  const assignmentTargets = new Map();
  if (onAssignRecipeStock) {
    for (const { slot, meal } of planned) {
      bySlot.get(slot).forEach((row, index) => {
        if (row.status !== 'short') return;
        const key = shortageKey(row);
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
    <section className="card dashboard-cooking" aria-labelledby="cooking-section-heading">
      <h2 id="cooking-section-heading" ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="cooking-section-heading">
        <ChefHat size={20} aria-hidden="true"/> Kochen diese Woche
      </h2>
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
            missing > 0 && `${missing} ${missing === 1 ? 'Zutat fehlt' : 'Zutaten fehlen'}`,
            review > 0 && `${review} ${review === 1 ? 'Menge prüfen' : 'Mengen prüfen'}`
          ].filter(Boolean).join(' · ');

          const recipeKey = JSON.stringify([c?.instanceId ?? null, meal?.id ?? null]);
          const ingredientsOpen = expandedIngredients[slot] === recipeKey;
          const ingredientListId = `cooking-slot-ingredients-${slot}`;

          return (
            <article key={slot} className="cook-card" aria-label={`Kochen ${slot}`}>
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
                          aria-label="Zutaten und Vorrat" aria-describedby={`${ingredientListId}-summary`}
                          aria-expanded={ingredientsOpen} aria-controls={ingredientListId}
                          onClick={() => setExpandedIngredients(previous => ({
                            ...previous,
                            [slot]: ingredientsOpen ? null : recipeKey
                          }))}>
                          {ready ? <Check size={16} aria-hidden="true"/> : <AlertTriangle size={16} aria-hidden="true"/>}
                          <span id={`${ingredientListId}-summary`}>{ready ? 'Alle Zutaten vorhanden' : ingredientSummary}</span>
                          {ingredientsOpen ? <ChevronUp size={16} aria-hidden="true"/> : <ChevronDown size={16} aria-hidden="true"/>}
                        </Button>
                      ) : (
                        <Button variant="ghost" className="dashboard-cook-summary dashboard-cook-add-ingredients"
                          aria-label="Zutaten ergänzen" onClick={() => editRecipeIngredients(meal.id)}>
                          <AlertTriangle size={16} aria-hidden="true"/>
                          <span><span className="dashboard-cook-no-ingredients">Keine Zutaten hinterlegt.</span><span className="dashboard-cook-add-label">Zutaten ergänzen</span></span>
                          <Plus size={16} aria-hidden="true"/>
                        </Button>
                      )}
                    </div>
                    {(pdf || meal.recipeUrl) && <div className="dashboard-cook-media">
                      {pdf && (
                        <a href={pdf} target="_blank" rel="noreferrer" className="dashboard-cook-link"
                          aria-label="Rezept (PDF)" title="Rezept (PDF)">
                          <FileText size={18} aria-hidden="true"/>
                        </a>
                      )}
                      {meal.recipeUrl && (
                        <a href={meal.recipeUrl} target="_blank" rel="noreferrer" className="dashboard-cook-link"
                          aria-label="Rezept-Link" title="Rezept-Link">
                          <ExternalLink size={18} aria-hidden="true"/>
                        </a>
                      )}
                    </div>}
                  </div>

                  <div className="dashboard-cook-actions" data-has-start={Boolean(onStartCooking)}>
                    {onStartCooking && (
                      <Button className="dashboard-cook-start" id={'cooking-slot-start-' + slot} disabled={cookingModeDisabled}
                        aria-label="Kochmodus starten" title="Kochmodus starten"
                        onClick={event => onStartCooking(meal.id, event.currentTarget.id, slot)}>
                        <ChefHat size={18} aria-hidden="true"/> Kochmodus
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => cookDone(slot)}>
                      <Check size={16} aria-hidden="true"/> Gekocht
                    </Button>
                    <Button variant="outline" className="ui-icon-button dashboard-cook-edit"
                      title="Ändern" aria-label={`Ändern – Kochen ${slot}`} onClick={() => setCookPicker(slot)}>
                      <Pencil size={18} aria-hidden="true"/>
                    </Button>
                    <Button variant="ghost" className="ui-icon-button dashboard-cook-remove"
                      title="Entfernen" aria-label={`Entfernen – Kochen ${slot}`} onClick={() => removeCook(slot)}>
                      <X size={18} aria-hidden="true"/>
                    </Button>
                  </div>

                  {meal.recipeIngredients?.length > 0 ? (
                    <div id={ingredientListId} className="dashboard-cook-ingredients" hidden={!ingredientsOpen}>
                      <ul className="cook-ings" aria-label="Zutaten und Vorrat">
                        {rows.map((item, index) => (
                          <li key={index} className="dashboard-cook-ingredient" data-availability={item.status === 'review' ? 'missing' : item.status}>
                            <span>{item.name}{item.required !== null ? `: ${item.required} ${item.unit}` : ''}</span>
                            {item.unit && <small>Vorrat: {item.available} {item.unit}{item.estimated ? ' (geschätzt)' : ''}</small>}
                            <small className="dashboard-cook-ingredient-status">{item.status === 'available' ? 'Ausreichend' : item.status === 'short' ? `Es fehlen ${item.missing} ${item.unit}` : 'Menge prüfen'}</small>
                            {onAssignRecipeStock && item.status !== 'available' && (
                              <RecipeStockAssignment key={JSON.stringify([meal.id, meal.recipeIngredients[index].name])}
                                meal={meal} index={index} stock={stock} onAssign={onAssignRecipeStock}/>
                            )}
                          </li>
                        ))}
                      </ul>
                      <small className="muted">Beim Kochen werden passende ganze Packungen abgebucht. Andere Mengen bitte prüfen.</small>
                    </div>
                  ) : meal.ingredients?.length > 0 ? (
                    <div id={ingredientListId} className="dashboard-cook-ingredients" hidden={!ingredientsOpen}>
                      <ul className="cook-ings" aria-label="Zutaten und Vorrat">
                        {legacyRows.map(({ ing, st, have, ok }, k) => {
                          return (
                            <li key={k} className="dashboard-cook-ingredient" data-availability={st ? (ok ? 'available' : 'short') : 'missing'}>
                              {ok ? '✓' : st ? '✗' : '•'} {ing.name || st?.name} ×{ing.qty}
                              {st && !ok ? ` (Vorrat: ${have})` : ''}
                              {!st ? ' (nicht im Vorrat)' : ''}
                              <small className="dashboard-cook-ingredient-status">{ok ? 'Ausreichend' : st ? 'Nicht ausreichend' : 'Fehlt'}</small>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  {c && <p className="dashboard-cook-empty">Das geplante Rezept ist nicht verfügbar.</p>}
                  <Button variant="outline" className="plan-add" aria-label={`Rezept wählen – Kochen ${slot}`} onClick={() => setCookPicker(slot)}>
                    <Plus size={16} aria-hidden="true"/> Rezept wählen
                  </Button>
                </>
              )}
            </article>
          );
        })}
      </div>
      {addMissingRecipeIngredients && shortages.length > 0 && (
        <ShortageSelection
          key={JSON.stringify(planned.map(item => item.meal?.id ?? null))}
          shortages={shortages}
          onAdd={addMissingRecipeIngredients}
          assignmentTargets={assignmentTargets} stock={stock} onAssignRecipeStock={onAssignRecipeStock}
        />
      )}
    </section>
  );
}

function shortageKey(item) {
  return JSON.stringify([normalizeIngredientName(item.name), item.unit]);
}

function ShortageSelection({ shortages, onAdd, assignmentTargets, stock, onAssignRecipeStock }) {
  const [excluded, setExcluded] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const rows = shortages.map(item => ({ ...item, key: shortageKey(item) }));
  const selected = rows.filter(item => !excluded.includes(item.key)).map(item => item.key);
  return (
    <div className="dashboard-cook-shortages">
      <Button variant="ghost" className="dashboard-cook-shortages-toggle"
        aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(previous => !previous)}>
        <span>Fehlende Zutaten ({rows.length})</span>
        {expanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}
      </Button>
      <fieldset id={panelId} className="dashboard-cook-shortages-panel" aria-label="Fehlende Zutaten" hidden={!expanded}>
        {rows.map(item => (
          <div key={item.key}>
            <label className="dashboard-cook-shortage-option">
              <input type="checkbox" checked={!excluded.includes(item.key)} onChange={event => {
                const checked = event.target.checked;
                setExcluded(previous => checked ? previous.filter(key => key !== item.key) : [...previous, item.key]);
              }}/>
              <span>{item.name}</span>
              <span className="dashboard-cook-shortage-quantity">{item.qty} {item.unit}</span>
            </label>
            {(assignmentTargets.get(item.key) || []).map(({ meal, index }) => (
              <RecipeStockAssignment key={JSON.stringify([meal.id, index])} meal={meal} index={index}
                stock={stock} onAssign={onAssignRecipeStock} showRecipe/>
            ))}
          </div>
        ))}
        <Button disabled={selected.length === 0} onClick={() => onAdd(selected)}>
          Zur Einkaufsliste ({selected.length})
        </Button>
      </fieldset>
    </div>
  );
}
