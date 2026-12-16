import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Minus, Plus, ListOrdered, ChefHat, Sun, SunDim, X } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { createCookingSession, getCookingRecipe, moveStep, goToStep, toggleIngredient, changeServings, getIngredientQuantity } from './cookingSession.js';
import { CookingCompletionDialog } from './CookingCompletionDialog.jsx';
import { CookingTimers } from './CookingTimers.jsx';
import { useCookingWakeLock } from './useCookingWakeLock.js';
import './cookingMode.css';

function webUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function CookingModeView({ meal, fileUrls = {}, onClose, initialServings, onCancel, onFinish, completionDisabled, requiresYield, requiresFrozen, message }) {
  const recipe = getCookingRecipe(meal);
  const initial = changeServings(recipe, createCookingSession(recipe), initialServings);
  return <CookingModeSession key={JSON.stringify([recipe.id, initial.revision])}
    recipe={recipe} initial={initial} fileUrls={fileUrls} onClose={onClose} onCancel={onCancel} onFinish={onFinish} completionDisabled={completionDisabled} requiresYield={requiresYield} requiresFrozen={requiresFrozen} message={message}/>;
}

function CookingModeSession({ recipe, initial, fileUrls, onClose, onCancel, onFinish, completionDisabled, requiresYield, requiresFrozen, message }) {
  const [session, setSession] = useState(initial);
  const [panel, setPanel] = useState('steps');
  const [overview, setOverview] = useState(false);
  const [completionOpen, setCompletionOpen] = useState(false);
  const wakeLock = useCookingWakeLock();
  const wakeLabel = { active: 'Bildschirm bleibt an', pending: 'Bildschirmsperre wird angefragt', off: 'Bildschirm kann ausgehen', released: 'Bildschirmsperre aufgehoben', unavailable: 'Bildschirm aktiv halten fehlgeschlagen', unsupported: 'Bildschirm aktiv halten nicht unterstützt' }[wakeLock.status];
  const headingRef = useRef(null);
  const stepRef = useRef(null);
  const stepScrollRef = useRef(null);
  const previousStep = useRef(session.currentStep);
  const previousOverview = useRef(false);
  useEffect(() => { headingRef.current?.focus(); }, []);

  useEffect(() => {
    const shouldFocus = !overview && (previousStep.current !== session.currentStep || previousOverview.current);
    previousStep.current = session.currentStep;
    previousOverview.current = overview;
    if (shouldFocus) {
      stepRef.current?.focus({ preventScroll: true });
      if (stepScrollRef.current) stepScrollRef.current.scrollTop = 0;
    }
  }, [session.currentStep, overview]);

  const hasSteps = recipe.steps.length > 0;
  const lastStep = session.currentStep === recipe.steps.length - 1;
  const pdf = webUrl(fileUrls[recipe.pdfPath]);
  const photo = webUrl(fileUrls[recipe.photoPath]);
  const link = webUrl(recipe.recipeUrl);

  return (
    <main className="cooking-mode" aria-label="Kochmodus" data-panel={panel}>
      <div className="cooking-mode-header">
        <div className="cooking-mode-exit-actions">
          <Button variant="secondary" aria-label="Kochmodus verlassen" title="Kochmodus verlassen" onClick={() => onClose(session.servings)}>
            <ArrowLeft size={20} aria-hidden="true"/> <span className="cooking-mode-exit-label">Kochmodus verlassen</span>
          </Button>
          {onCancel && <Button variant="outline" aria-label="Kochen abbrechen" title="Kochen abbrechen"
            onClick={() => { if (window.confirm('Kochvorgang abbrechen? Die gewählten Portionen werden zurückgesetzt.')) onCancel(); }}>
            <X size={20} aria-hidden="true"/> <span className="cooking-mode-exit-label">Abbrechen</span>
          </Button>}
        </div>
        <div className="cooking-mode-hero">
          <p className="cooking-mode-kicker"><ChefHat size={20} aria-hidden="true"/> Kochmodus</p>
          <h1 ref={headingRef} tabIndex={-1}>{recipe.title}</h1>
          {recipe.baseServings !== null && <div className="cooking-mode-servings">
            <span>Portionen</span>
            <Button variant="secondary" aria-label="Portion reduzieren" disabled={session.servings <= 1}
              onClick={() => setSession(previous => changeServings(recipe, previous, previous.servings - 1))}><Minus size={20} aria-hidden="true"/></Button>
            <output aria-label="Portionen">{session.servings}</output>
            <Button variant="secondary" aria-label="Portion hinzufügen" disabled={session.servings >= Number.MAX_SAFE_INTEGER}
              onClick={() => setSession(previous => changeServings(recipe, previous, previous.servings + 1))}><Plus size={20} aria-hidden="true"/></Button>
          </div>}
        </div>
        <div className="cooking-mode-wake">
          <Button variant="secondary" aria-label="Bildschirm aktiv halten" aria-pressed={wakeLock.enabled && wakeLock.status !== 'unsupported'}
            aria-describedby="cooking-mode-wake-status" title={wakeLabel} disabled={wakeLock.status === 'unsupported'}
            data-active={wakeLock.status === 'active'} onClick={wakeLock.toggle}>
            {wakeLock.status === 'active' ? <Sun size={22} aria-hidden="true"/> : <SunDim size={22} aria-hidden="true"/>}
          </Button>
          <span id="cooking-mode-wake-status" className="cooking-mode-wake-status" role="status">{wakeLabel}</span>
        </div>
        {message && <p className="cooking-mode-message" role="status">{message}</p>}
      </div>
      <div className="cooking-mode-tabs" role="group" aria-label="Kochansicht">
        <Button variant={panel === 'steps' ? 'primary' : 'secondary'} aria-pressed={panel === 'steps'}
          onClick={() => setPanel('steps')}>Zubereitung</Button>
        <Button variant={panel === 'ingredients' ? 'primary' : 'secondary'} aria-pressed={panel === 'ingredients'}
          onClick={() => setPanel('ingredients')}>Zutaten</Button>
      </div>
      <div className="cooking-mode-workspace" data-panel={panel}>
      <section className="card cooking-mode-panel cooking-mode-ingredient-panel" aria-labelledby="cooking-mode-ingredients">
        <h2 id="cooking-mode-ingredients">Zutaten</h2>
        <p className="muted">{session.checkedIngredients.length} von {recipe.ingredients.length} bereit</p>
        {recipe.ingredients.length ? (
          <ul className="cooking-mode-ingredients">
            {recipe.ingredients.map((ingredient, index) => {
              const amount = getIngredientQuantity(recipe, session, index);
              const checked = session.checkedIngredients.includes(index);
              return <li key={index}>
                <label className="cooking-mode-ingredient" data-checked={checked}>
                  <input type="checkbox" checked={checked}
                    onChange={() => setSession(previous => toggleIngredient(recipe, previous, index))}/>
                  <span>{ingredient.name || 'Zutat'}</span>
                  {amount !== null && <span className="cooking-mode-amount">{typeof amount === 'number' ? amount.toLocaleString('de-DE', { maximumFractionDigits: 2, useGrouping: false }) : amount}{ingredient.unit ? ' ' + ingredient.unit : ' ×'}</span>}
                </label>
              </li>;
            })}
          </ul>
        ) : <p>Keine Zutaten hinterlegt.</p>}
      </section>
      <section className="card cooking-mode-panel cooking-mode-step-panel" aria-labelledby="cooking-mode-instructions">
        <h2 className="cooking-mode-step-heading" id="cooking-mode-instructions">Zubereitung</h2>
        {hasSteps && (
          <>
            <div className="cooking-mode-progress" aria-live="polite" aria-atomic="true">
              <div className="cooking-mode-step-top">
                <p>Schritt {session.currentStep + 1} von {recipe.steps.length}</p>
                <Button variant="secondary" aria-label="Übersicht" title="Übersicht" aria-expanded={overview} onClick={() => setOverview(value => !value)}>
                  <ListOrdered size={20} aria-hidden="true"/> <span className="cooking-mode-overview-label">Übersicht</span>
                </Button>
              </div>
              <div className="cooking-mode-segments" aria-hidden="true">
                {recipe.steps.map((_, index) => <span key={index}
                  data-current={index === session.currentStep} data-past={index < session.currentStep}/>)}
              </div>
            </div>
            <div className="cooking-mode-step-scroll" ref={stepScrollRef}>
            {!overview && <p ref={stepRef} tabIndex={-1} className="cooking-mode-instruction">{recipe.steps[session.currentStep]}</p>}
            {overview && <ol className="cooking-mode-overview">
              {recipe.steps.map((step, index) => <li key={index}>
                <Button variant="secondary" aria-current={index === session.currentStep ? 'step' : undefined}
                  aria-label={`Schritt ${index + 1}: ${step}`}
                  onClick={() => { setSession(previous => goToStep(recipe, previous, index)); setOverview(false); }}>
                  {index + 1}. {step}
                </Button>
              </li>)}
            </ol>}
            </div>
            <div className="cooking-mode-navigation">
              <Button variant="secondary" disabled={session.currentStep === 0}
                onClick={() => { setOverview(false); setSession(previous => moveStep(recipe, previous, -1)); }}>
                <ChevronLeft size={22} aria-hidden="true"/> Zurück
              </Button>
              {lastStep && onFinish
                ? <Button disabled={completionDisabled} onClick={() => setCompletionOpen(true)}>Gekocht</Button>
                : <Button disabled={lastStep}
                  onClick={() => { setOverview(false); setSession(previous => moveStep(recipe, previous, 1)); }}>
                  Weiter <ChevronRight size={22} aria-hidden="true"/>
                </Button>}
            </div>
          </>
        )}
        {!hasSteps && recipe.text.trim() && <p className="cooking-mode-instruction">{recipe.text}</p>}
        {!hasSteps && !recipe.text.trim() && !pdf && !photo && !link && <p>Keine Kochanleitung hinterlegt.</p>}
        {hasSteps && (recipe.photoPath || recipe.pdfPath || recipe.recipeUrl) ? <details className="cooking-mode-resources">
          <summary>Rezeptanhänge</summary>
        {photo && <img className="cooking-mode-photo" src={photo} alt="Rezeptfoto"/>}
        {recipe.photoPath && !photo && <p>Rezeptfoto derzeit nicht verfügbar.</p>}
        {pdf && <a className="cooking-mode-link" href={pdf} target="_blank" rel="noreferrer">Rezept (PDF) öffnen</a>}
        {recipe.pdfPath && !pdf && <p>PDF derzeit nicht verfügbar.</p>}
        {link && <a className="cooking-mode-link" href={link} target="_blank" rel="noreferrer">Rezept-Link öffnen</a>}
        </details> : <>
        {photo && <img className="cooking-mode-photo" src={photo} alt="Rezeptfoto"/>}
        {recipe.photoPath && !photo && <p>Rezeptfoto derzeit nicht verfügbar.</p>}
        {pdf && <a className="cooking-mode-link" href={pdf} target="_blank" rel="noreferrer">Rezept (PDF) öffnen</a>}
        {recipe.pdfPath && !pdf && <p>PDF derzeit nicht verfügbar.</p>}
        {link && <a className="cooking-mode-link" href={link} target="_blank" rel="noreferrer">Rezept-Link öffnen</a>}
        </>}
        {!hasSteps && onFinish && <Button disabled={completionDisabled} onClick={() => setCompletionOpen(true)}>Gekocht</Button>}
      </section>
      </div>
      <CookingTimers/>
      {completionOpen && <CookingCompletionDialog mealName={recipe.title} servings={session.servings}
        requiresYield={requiresYield} requiresFrozen={requiresFrozen} disabled={completionDisabled}
        onClose={() => setCompletionOpen(false)}
        onConfirm={quantities => { setCompletionOpen(false); onFinish(session.servings, quantities); }}/>}
    </main>
  );
}
