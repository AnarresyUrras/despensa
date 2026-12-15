import { useState } from 'react';
import { ChefHat, FileText, ExternalLink, Check, Pencil, X, Plus } from 'lucide-react';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';
import { Button } from '../../components/ui/Button.jsx';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';
import { recipePhysicalShortages } from '../recipes/recipePhysicalShortages.js';
import { recipeAvailability } from '../recipes/recipeAvailability.js';
import './cooking.css';

export function CookingView({
  cookBySlot, meals, stock = [], fileUrls, resolveIngredientStock, needs,
  editRecipeIngredients, cookDone, setCookPicker, removeCook, headingRef, addMissingRecipeIngredients
}) {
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
  return (
    <section className="card dashboard-cooking" aria-labelledby="cooking-section-heading">
      <h2 id="cooking-section-heading" ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="cooking-section-heading">
        <ChefHat size={20} aria-hidden="true"/> Kochen diese Woche
      </h2>
      <small className="muted">
        Wählt die {COOK_SLOTS} Rezepte der Woche. Fehlende Zutaten
        können auf die Einkaufsliste übernommen werden.
      </small>

      <div className="cook-grid">
        {Array.from({ length: COOK_SLOTS }, (_, i) => i + 1).map(slot => {
          const c = cookBySlot[slot];
          const meal = c && meals.find(m => m.id === c.mealId);
          const url = meal?.photoPath ? fileUrls[meal.photoPath] : undefined;
          const pdf = meal?.pdfPath ? fileUrls[meal.pdfPath] : undefined;

          return (
            <article key={slot} className="cook-card" aria-labelledby={`cooking-slot-${slot}`}>
              <div className="dashboard-cook-slot">
                <h3 id={`cooking-slot-${slot}`}>Kochen {slot}</h3>
                <span>{meal ? 'Geplant' : 'Offen'}</span>
              </div>

              {meal ? (
                <>
                  <div className="dashboard-cook-recipe">
                    <div className="dashboard-cook-photo" aria-hidden="true">
                      {url ? <img src={url} alt=""/> : <ChefHat size={28}/>}
                    </div>
                    <div className="dashboard-cook-details">
                      <b>{meal.name}</b>
                      {meal.category && <small>{meal.category}</small>}
                      {pdf && (
                        <a href={pdf} target="_blank" rel="noreferrer" className="dashboard-cook-link">
                          <FileText size={16} aria-hidden="true"/> Rezept (PDF)
                        </a>
                      )}
                      {meal.recipeUrl && (
                        <a href={meal.recipeUrl} target="_blank" rel="noreferrer" className="dashboard-cook-link">
                          <ExternalLink size={16} aria-hidden="true"/> Rezept-Link
                        </a>
                      )}
                    </div>
                  </div>

                  {meal.recipeIngredients?.length > 0 ? (
                    <>
                      <ul className="cook-ings" aria-label="Zutaten und Vorrat">
                        {bySlot.get(slot).map((item, index) => (
                          <li key={index} className="dashboard-cook-ingredient" data-availability={item.status === 'review' ? 'missing' : item.status}>
                            <span>{item.name}{item.required !== null ? `: ${item.required} ${item.unit}` : ''}</span>
                            {item.unit && <small>Vorrat: {item.available} {item.unit}{item.estimated ? ' (geschätzt)' : ''}</small>}
                            <small className="dashboard-cook-ingredient-status">{item.status === 'available' ? 'Ausreichend' : item.status === 'short' ? `Es fehlen ${item.missing} ${item.unit}` : 'Menge prüfen'}</small>
                          </li>
                        ))}
                      </ul>
                      <small className="muted">Beim Kochen werden passende ganze Packungen abgebucht. Andere Mengen bitte prüfen.</small>
                    </>
                  ) : meal.ingredients?.length > 0 ? (
                    <ul className="cook-ings" aria-label="Zutaten und Vorrat">
                      {meal.ingredients.map((ing, k) => {
                        const st = resolveIngredientStock(ing);
                        const have = st ? st.closed + st.opened : 0;
                        const need = st
                          ? (needs.byStock.get(st.id)?.need || ing.qty)
                          : 0;
                        const ok = st && have >= need;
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
                  ) : (
                    <div className="dashboard-cook-no-ingredients">
                      <small>Keine Zutaten hinterlegt.</small>
                      <Button variant="outline" onClick={() => editRecipeIngredients(meal.id)}>
                        Zutaten ergänzen
                      </Button>
                    </div>
                  )}

                  <div className="dashboard-cook-actions">
                    <Button onClick={() => cookDone(slot)}>
                      <Check size={16} aria-hidden="true"/> Gekocht
                    </Button>
                    <Button variant="secondary" aria-label={`Ändern – Kochen ${slot}`} onClick={() => setCookPicker(slot)}>
                      <Pencil size={16} aria-hidden="true"/> Ändern
                    </Button>
                    <Button variant="ghost" className="ui-icon-button dashboard-cook-remove"
                      title="Entfernen" aria-label={`Entfernen – Kochen ${slot}`} onClick={() => removeCook(slot)}>
                      <X size={16} aria-hidden="true"/>
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="dashboard-cook-empty">{c ? 'Das geplante Rezept ist nicht verfügbar.' : 'Noch kein Rezept geplant.'}</p>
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
        />
      )}
    </section>
  );
}

function ShortageSelection({ shortages, onAdd }) {
  const [excluded, setExcluded] = useState([]);
  const rows = shortages.map(item => ({ ...item, key: JSON.stringify([normalizeIngredientName(item.name), item.unit]) }));
  const selected = rows.filter(item => !excluded.includes(item.key)).map(item => item.key);
  return (
    <fieldset className="dashboard-cook-shortages">
      <legend>Fehlende Zutaten</legend>
      {rows.map(item => (
        <label key={item.key} className="dashboard-cook-shortage-option">
          <input type="checkbox" checked={!excluded.includes(item.key)} onChange={event => {
            const checked = event.target.checked;
            setExcluded(previous => checked ? previous.filter(key => key !== item.key) : [...previous, item.key]);
          }}/>
          <span>{item.name}</span>
          <span className="dashboard-cook-shortage-quantity">{item.qty} {item.unit}</span>
        </label>
      ))}
      <Button disabled={selected.length === 0} onClick={() => onAdd(selected)}>
        Zur Einkaufsliste ({selected.length})
      </Button>
    </fieldset>
  );
}
