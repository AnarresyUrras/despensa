import { ChefHat, FileText, ExternalLink, Check, Pencil, X, Plus } from 'lucide-react';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';
import { Button } from '../../components/ui/Button.jsx';
import './cooking.css';

export function CookingView({
  cookBySlot, meals, fileUrls, resolveIngredientStock, needs,
  editRecipeIngredients, cookDone, setCookPicker, removeCook, headingRef
}) {
  return (
    <section className="card dashboard-cooking" aria-labelledby="cooking-section-heading">
      <h2 id="cooking-section-heading" ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="cooking-section-heading">
        <ChefHat size={20} aria-hidden="true"/> Kochen diese Woche
      </h2>
      <small className="muted">
        Wählt die {COOK_SLOTS} Rezepte der Woche. Fehlende Zutaten
        kommen automatisch auf die Einkaufsliste.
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

                  {meal.ingredients?.length > 0 ? (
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
    </section>
  );
}
