import React from 'react';
import { Snowflake, FileText, ExternalLink, Check, Pencil, X, Plus } from 'lucide-react';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';

export function CookingView({
  cookBySlot, meals, fileUrls, resolveIngredientStock, needs,
  editRecipeIngredients, cookDone, setCookPicker, removeCook
}) {
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <h2 style={{ margin: 0 }}>Kochen diese Woche</h2>
      <small className="muted">
        Wählt die {COOK_SLOTS} Rezepte der Woche. Fehlende Zutaten
        kommen automatisch auf die Einkaufsliste.
      </small>

      <div className="cook-grid">
        {Array.from({ length: COOK_SLOTS }, (_, i) => i + 1).map(slot => {
          const c = cookBySlot[slot];
          const meal = c && meals.find(m => m.id === c.mealId);
          const url = meal && fileUrls[meal.photoPath];
          const pdf = meal && fileUrls[meal.pdfPath];

          return (
            <div key={slot} className="cook-card">
              <div className="plan-head"><b>Kochen {slot}</b></div>

              {meal ? (
                <>
                  <div style={{ display: 'flex', gap: 10 }}>
                    {url ? (
                      <img
                        src={url}
                        alt={'Rezept: ' + meal.name}
                        style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 10, flex: 'none' }}
                      />
                    ) : (
                      <div className="plan-photo" style={{ width: 64, height: 64, flex: 'none' }}>
                        <Snowflake size={24}/>
                      </div>
                    )}

                    <div>
                      <b>{meal.name}</b>
                      {meal.category && <small style={{ display: 'block' }}>{meal.category}</small>}
                      {pdf && (
                        <small style={{ display: 'block' }}>
                          <a href={pdf} target="_blank" rel="noreferrer">
                            <FileText size={12}/> Rezept (PDF)
                          </a>
                        </small>
                      )}
                      {meal.recipeUrl && (
                        <small style={{ display: 'block' }}>
                          <a href={meal.recipeUrl} target="_blank" rel="noreferrer">
                            <ExternalLink size={12}/> Rezept-Link
                          </a>
                        </small>
                      )}
                    </div>
                  </div>

                  {meal.ingredients?.length > 0 ? (
                    <ul className="cook-ings">
                      {meal.ingredients.map((ing, k) => {
                        const st = resolveIngredientStock(ing);
                        const have = st ? st.closed + st.opened : 0;
                        const need = st
                          ? (needs.byStock.get(st.id)?.need || ing.qty)
                          : 0;
                        const ok = st && have >= need;
                        return (
                          <li
                            key={k}
                            style={{ color: st ? (ok ? '#2e7d32' : '#b42318') : '#8a5a00' }}
                          >
                            {ok ? '✓' : st ? '✗' : '•'} {ing.name || st?.name} ×{ing.qty}
                            {st && !ok ? ` (Vorrat: ${have})` : ''}
                            {!st ? ' (nicht im Vorrat)' : ''}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <small style={{ color: '#8a5a00' }}>
                      Keine Zutaten hinterlegt.{' '}
                      <button
                        type="button"
                        className="link"
                        onClick={() => editRecipeIngredients(meal.id)}
                      >
                        Zutaten ergänzen
                      </button>
                    </small>
                  )}

                  <div style={{ display: 'flex', gap: 6, marginTop: 'auto', flexWrap: 'wrap' }}>
                    <button type="button" className="primary" onClick={() => cookDone(slot)}>
                      <Check size={15}/> Gekocht
                    </button>
                    <button type="button" className="secondary" onClick={() => setCookPicker(slot)}>
                      <Pencil size={14}/> Ändern
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Entfernen"
                      onClick={() => removeCook(slot)}
                    >
                      <X size={15}/>
                    </button>
                  </div>
                </>
              ) : (
                <button type="button" className="plan-add" onClick={() => setCookPicker(slot)}>
                  <Plus size={16}/> Rezept wählen
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
