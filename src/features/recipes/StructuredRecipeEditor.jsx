import { useRef } from 'react';
import { FormField } from '../../components/ui/FormField.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { recipeServingCount, scaleRecipeDetails } from './recipeDetails.js';
import './structuredRecipeEditor.css';

export function StructuredRecipeEditor({ value, onChange }) {
  const change = patch => onChange({ ...value, ...patch });
  const scaling = useRef(null);
  const steps = value.recipeSteps;
  const ingredients = value.recipeIngredients;

  function changeServings(raw) {
    const previous = scaling.current;
    const base = previous && previous.last.recipeServings === value.recipeServings &&
      previous.last.recipeIngredients === value.recipeIngredients ? previous.base : value;
    const next = recipeServingCount(raw) === null ? { ...value, recipeServings: raw }
      : { ...scaleRecipeDetails(base, raw), recipeSteps: value.recipeSteps };
    // Retain the original amounts through intermediate edits (including empty
    // input). Manual ingredient edits or a newly imported draft reset the base.
    scaling.current = { base: recipeServingCount(base.recipeServings) === null && recipeServingCount(raw) !== null ? next : base, last: next };
    onChange(next);
  }

  function moveStep(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    [next[index], next[target]] = [next[target], next[index]];
    change({ recipeSteps: next });
  }

  function changeIngredient(index, patch) {
    change({ recipeIngredients: ingredients.map((item, i) => i === index ? { ...item, ...patch } : item) });
  }

  return (
    <section className="structured-recipe-editor" aria-label="Kochrezept">
      <h3>Kochrezept</h3>
      <FormField label="Rezept ergibt (Portionen)" type="number" min="1" step="1"
        value={value.recipeServings} onChange={event => changeServings(event.target.value)}
        hint="Optional. Bei einer Änderung werden berechenbare Rezeptmengen angepasst, nicht der Vorrat."/>
      <h4>Rezeptzutaten</h4>
      <p className="muted">Mengen zum Kochen, z. B. 500 g. Unklare Mengen bitte manuell prüfen. Vorratszutaten und ihre Abbuchung bleiben unverändert.</p>
      {ingredients.map((ingredient, index) => (
        <div className="structured-recipe-row" key={index}>
          <FormField label={`Rezeptzutat ${index + 1}`} required value={ingredient.name}
            onChange={event => changeIngredient(index, { name: event.target.value })}/>
          <div className="structured-recipe-quantity">
            <FormField label={`Menge der Rezeptzutat ${index + 1}`} value={ingredient.qty}
              placeholder="z. B. 500, 1–2" onChange={event => changeIngredient(index, { qty: event.target.value })}/>
            <FormField label={`Einheit der Rezeptzutat ${index + 1}`} value={ingredient.unit}
              placeholder="g, ml, EL" onChange={event => changeIngredient(index, { unit: event.target.value })}/>
          </div>
          <Button variant="secondary" onClick={() => change({ recipeIngredients: ingredients.filter((_, i) => i !== index) })}>
            Rezeptzutat {index + 1} entfernen
          </Button>
        </div>
      ))}
      <Button variant="outline" onClick={() => change({ recipeIngredients: [...ingredients, { name: '', qty: '', unit: '' }] })}>
        Rezeptzutat hinzufügen
      </Button>
      <h4>Zubereitungsschritte</h4>
      {steps.map((step, index) => (
        <div className="structured-recipe-row" key={index}>
          <FormField as="textarea" rows={3} label={`Schritt ${index + 1}`} required value={step}
            onChange={event => change({ recipeSteps: steps.map((item, i) => i === index ? event.target.value : item) })}/>
          <div className="structured-recipe-step-actions">
            <Button variant="secondary" disabled={index === 0} onClick={() => moveStep(index, -1)}
              aria-label={`Schritt ${index + 1} nach oben`}>↑</Button>
            <Button variant="secondary" disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)}
              aria-label={`Schritt ${index + 1} nach unten`}>↓</Button>
            <Button variant="secondary" onClick={() => change({ recipeSteps: steps.filter((_, i) => i !== index) })}>
              Schritt {index + 1} entfernen
            </Button>
          </div>
        </div>
      ))}
      <Button variant="outline" onClick={() => change({ recipeSteps: [...steps, ''] })}>Schritt hinzufügen</Button>
    </section>
  );
}
