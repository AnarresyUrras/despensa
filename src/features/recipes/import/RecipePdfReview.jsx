import { Button } from '../../../components/ui/Button.jsx';
import './recipePdfReview.css';

const errors = {
  INVALID_PDF: 'Die Datei ist kein lesbares PDF.',
  PDF_TOO_LARGE: 'Das PDF überschreitet das Limit von 20 MB.',
  PDF_TOO_MANY_PAGES: 'Das PDF hat mehr als 50 Seiten.',
  PDF_TOO_MUCH_TEXT: 'Das PDF enthält zu viel Text für die automatische Analyse.',
  PDF_PASSWORD_REQUIRED: 'Das PDF ist passwortgeschützt.',
  PDF_NO_TEXT: 'Im PDF wurde kein lesbarer Text gefunden. Bitte ein PDF mit auswählbarem Text im Despensa-Rezeptformat verwenden.',
  PDF_READ_FAILED: 'Das PDF konnte nicht gelesen werden.'
};

export function RecipePdfReview({ state, onAccept, onSkip }) {
  if (state.status === 'idle' || state.status === 'skipped') return null;
  if (state.status === 'accepted') return <p role="status">Rezeptdaten übernommen. Bitte vor dem Speichern prüfen. Beim Wechsel der PDF-Datei werden die übernommenen Rezeptdaten zurückgesetzt.</p>;
  return (
    <section className="recipe-pdf-review" aria-label="PDF-Rezeptanalyse">
      {state.status === 'reading' && <p role="status">Rezept wird analysiert…</p>}
      {state.status === 'error' && <p role="alert">{errors[state.errorCode] ?? errors.PDF_READ_FAILED} Du kannst das Rezept weiterhin manuell ergänzen.</p>}
      {state.status === 'review' && (
        <>
          <h3>Rezeptdaten erkannt</h3>
          {state.result.titleCandidate && <b>{state.result.titleCandidate}</b>}
          <p>{state.result.draft.recipeIngredients.length} Zutaten · {state.result.draft.recipeSteps.length} Schritte · {state.result.draft.recipeServings || 'unbekannte'} Portionen</p>
          {state.result.warnings.includes('partial-pdf') && <p role="alert">Einige PDF-Seiten enthalten keinen lesbaren Text. Das Rezept kann unvollständig sein.</p>}
          {state.result.warnings.length > 0 && <p>Einige Angaben sind nicht eindeutig. Bitte mit dem Original vergleichen.</p>}
          <details>
            <summary>Erkannten Originaltext ansehen</summary>
            <pre>{state.result.sourceText}</pre>
          </details>
          <p>Die Übernahme ersetzt die bisherigen Kochrezept-Felder. Name und Vorratszutaten werden nicht überschrieben.</p>
          <Button onClick={onAccept}>Erkannte Rezeptdaten übernehmen</Button>
        </>
      )}
      <Button variant="secondary" onClick={onSkip}>Ohne Übernahme fortfahren</Button>
    </section>
  );
}
