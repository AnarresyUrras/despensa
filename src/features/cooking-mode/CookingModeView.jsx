import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Minus, Plus, ListOrdered, ChefHat, Sun, SunDim, X } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { createCookingSession, restoreCookingSession, getCookingRecipe, moveStep, goToStep, toggleIngredient, changeServings, getIngredientQuantity } from './cookingSession.js';
import { CookingCompletionDialog } from './CookingCompletionDialog.jsx';
import { readCookingDraft, updateCookingDraft } from './cookingDraftStore.js';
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

export function CookingModeView({ meal, fileUrls = {}, onClose, initialServings, onCancel, onFinish, completionDisabled, requiresYield, requiresFrozen, unifiedPortions = false, message, demo = false, persistence, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const recipe = getCookingRecipe(meal);
  const initial = changeServings(recipe, createCookingSession(recipe), initialServings);
  return <CookingModeSession key={JSON.stringify([recipe.id, initial.revision])}
    recipe={recipe} initial={initial} persistence={persistence} fileUrls={fileUrls} onClose={onClose} onCancel={onCancel} onFinish={onFinish} completionDisabled={completionDisabled} requiresYield={requiresYield} requiresFrozen={requiresFrozen} unifiedPortions={unifiedPortions} message={message} demo={demo} t={t} formats={formats}/>;
}

function CookingModeSession({ recipe, initial, persistence, fileUrls, onClose, onCancel, onFinish, completionDisabled, requiresYield, requiresFrozen, unifiedPortions = false, message, demo, t, formats }) {
  const number = value => formats.formatNumber(value, { maximumFractionDigits: 2, useGrouping: false });
  const { scope, id } = persistence ?? {};
  const [session, setSession] = useState(() => {
    const saved = readCookingDraft(scope, id)?.progress?.session;
    return saved?.revision === initial.revision ? restoreCookingSession(recipe, saved) : initial;
  });
  const [panel, setPanel] = useState(() => readCookingDraft(scope, id)?.progress?.panel === 'ingredients' ? 'ingredients' : 'steps');
  useLayoutEffect(() => {
    if (scope && id) updateCookingDraft(scope, id, { progress: {session, panel} });
  }, [scope, id, session, panel]);
  const [overview, setOverview] = useState(false);
  const [completionOpen, setCompletionOpen] = useState(false);
  const wakeLock = useCookingWakeLock();
  const wakeLabel = t({
    active: 'recipes.wake.active',
    pending: 'recipes.wake.pending',
    off: 'recipes.wake.off',
    released: 'recipes.wake.released',
    unavailable: 'recipes.wake.unavailable',
    unsupported: 'recipes.wake.unsupported'
  }[wakeLock.status]);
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
    <main className="cooking-mode" aria-label={t('recipes.cook.heading')} data-panel={panel}>
      <div className="cooking-mode-header">
        <div className="cooking-mode-exit-actions">
          <Button variant="secondary" aria-label={t('recipes.cook.exit')} title={t('recipes.cook.exit')} onClick={() => onClose(session.servings)}>
            <ArrowLeft size={20} aria-hidden="true"/> <span className="cooking-mode-exit-label">{t('recipes.cook.exit')}</span>
          </Button>
          {onCancel && <Button variant="outline" aria-label={t('recipes.cook.cancel')} title={t('recipes.cook.cancel')}
            onClick={() => { if (window.confirm(t('recipes.cook.confirmCancel'))) onCancel(); }}>
            <X size={20} aria-hidden="true"/> <span className="cooking-mode-exit-label">{t('common.actions.cancel')}</span>
          </Button>}
        </div>
        <div className="cooking-mode-hero">
          <p className="cooking-mode-kicker"><ChefHat size={20} aria-hidden="true"/> {t('recipes.cook.heading')}</p>
          <h1 ref={headingRef} tabIndex={-1}>{recipe.title}</h1>
          {recipe.baseServings !== null && <div className="cooking-mode-servings">
            <span>{t('recipes.cook.servings')}</span>
            <Button variant="secondary" aria-label={t('recipes.cook.fewerServings')} disabled={session.servings <= 1}
              onClick={() => setSession(previous => changeServings(recipe, previous, previous.servings - 1))}><Minus size={20} aria-hidden="true"/></Button>
            <output aria-label={t('recipes.cook.servings')}>{number(session.servings)}</output>
            <Button variant="secondary" aria-label={t('recipes.cook.moreServings')} disabled={session.servings >= Number.MAX_SAFE_INTEGER}
              onClick={() => setSession(previous => changeServings(recipe, previous, previous.servings + 1))}><Plus size={20} aria-hidden="true"/></Button>
          </div>}
        </div>
        <div className="cooking-mode-wake">
          <Button variant="secondary" aria-label={t('recipes.wake.keepAwake')} aria-pressed={wakeLock.enabled && wakeLock.status !== 'unsupported'}
            aria-describedby="cooking-mode-wake-status" title={wakeLabel} disabled={wakeLock.status === 'unsupported'}
            data-active={wakeLock.status === 'active'} onClick={wakeLock.toggle}>
            {wakeLock.status === 'active' ? <Sun size={22} aria-hidden="true"/> : <SunDim size={22} aria-hidden="true"/>}
          </Button>
          <span id="cooking-mode-wake-status" className="cooking-mode-wake-status" role="status">{wakeLabel}</span>
        </div>
        {message && <p className="cooking-mode-message" role="status">{message}</p>}
      </div>
      <div className="cooking-mode-tabs" role="group" aria-label={t('recipes.cook.view')}>
        <Button variant={panel === 'steps' ? 'primary' : 'secondary'} aria-pressed={panel === 'steps'}
          onClick={() => setPanel('steps')}>{t('recipes.cook.steps')}</Button>
        <Button variant={panel === 'ingredients' ? 'primary' : 'secondary'} aria-pressed={panel === 'ingredients'}
          onClick={() => setPanel('ingredients')}>{t('recipes.cook.ingredients')}</Button>
      </div>
      <div className="cooking-mode-workspace" data-panel={panel}>
      <section className="card cooking-mode-panel cooking-mode-ingredient-panel" aria-labelledby="cooking-mode-ingredients">
        <h2 id="cooking-mode-ingredients">{t('recipes.cook.ingredients')}</h2>
        <p className="muted">{t('recipes.cook.ingredientsReady', { checked: number(session.checkedIngredients.length), total: number(recipe.ingredients.length) })}</p>
        {recipe.ingredients.length ? (
          <ul className="cooking-mode-ingredients">
            {recipe.ingredients.map((ingredient, index) => {
              const amount = getIngredientQuantity(recipe, session, index);
              const checked = session.checkedIngredients.includes(index);
              return <li key={index}>
                <label className="cooking-mode-ingredient" data-checked={checked}>
                  <input type="checkbox" checked={checked}
                    onChange={() => setSession(previous => toggleIngredient(recipe, previous, index))}/>
                  <span>{ingredient.name || t('recipes.cook.ingredient')}</span>
                  {amount !== null && <span className="cooking-mode-amount">{t('recipes.cook.ingredientAmount', { amount: typeof amount === 'number' ? number(amount) : amount, unit: ingredient.unit || '×' })}</span>}
                </label>
              </li>;
            })}
          </ul>
        ) : <p>{t('recipes.cook.noIngredients')}</p>}
      </section>
      <section className="card cooking-mode-panel cooking-mode-step-panel" aria-labelledby="cooking-mode-instructions">
        <h2 className="cooking-mode-step-heading" id="cooking-mode-instructions">{t('recipes.cook.steps')}</h2>
        {hasSteps && (
          <>
            <div className="cooking-mode-progress" aria-live="polite" aria-atomic="true">
              <div className="cooking-mode-step-top">
                <p>{t('recipes.cook.stepCount', { index: number(session.currentStep + 1), total: number(recipe.steps.length) })}</p>
                <Button variant="secondary" aria-label={t('recipes.cook.overview')} title={t('recipes.cook.overview')} aria-expanded={overview} onClick={() => setOverview(value => !value)}>
                  <ListOrdered size={20} aria-hidden="true"/> <span className="cooking-mode-overview-label">{t('recipes.cook.overview')}</span>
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
                  aria-label={t('recipes.cook.stepLabel', { index: number(index + 1), step })}
                  onClick={() => { setSession(previous => goToStep(recipe, previous, index)); setOverview(false); }}>
                  {t('recipes.cook.stepItem', { index: number(index + 1), step })}
                </Button>
              </li>)}
            </ol>}
            </div>
            <div className="cooking-mode-navigation">
              <Button variant="secondary" disabled={session.currentStep === 0}
                onClick={() => { setOverview(false); setSession(previous => moveStep(recipe, previous, -1)); }}>
                <ChevronLeft size={22} aria-hidden="true"/> {t('recipes.cook.back')}
              </Button>
              {lastStep && onFinish
                ? <Button disabled={completionDisabled} onClick={() => demo ? onFinish() : setCompletionOpen(true)}>{t(demo ? 'onboarding.demo.finish' : 'recipes.cook.done')}</Button>
                : <Button disabled={lastStep}
                  onClick={() => { setOverview(false); setSession(previous => moveStep(recipe, previous, 1)); }}>
                  {t('recipes.cook.next')} <ChevronRight size={22} aria-hidden="true"/>
                </Button>}
            </div>
          </>
        )}
        {!hasSteps && recipe.text.trim() && <p className="cooking-mode-instruction">{recipe.text}</p>}
        {!hasSteps && !recipe.text.trim() && !pdf && !photo && !link && <p>{t('recipes.cook.noSteps')}</p>}
        {hasSteps && (recipe.photoPath || recipe.pdfPath || recipe.recipeUrl) ? <details className="cooking-mode-resources">
          <summary>{t('recipes.attachment.heading')}</summary>
        {photo && <img className="cooking-mode-photo" src={photo} alt={t('recipes.attachment.photo')}/>}
        {recipe.photoPath && !photo && <p>{t('recipes.attachment.photoUnavailable')}</p>}
        {pdf && <a className="cooking-mode-link" href={pdf} target="_blank" rel="noreferrer">{t('recipes.attachment.openPdf')}</a>}
        {recipe.pdfPath && !pdf && <p>{t('recipes.attachment.pdfUnavailable')}</p>}
        {link && <a className="cooking-mode-link" href={link} target="_blank" rel="noreferrer">{t('recipes.attachment.openLink')}</a>}
        </details> : <>
        {photo && <img className="cooking-mode-photo" src={photo} alt={t('recipes.attachment.photo')}/>}
        {recipe.photoPath && !photo && <p>{t('recipes.attachment.photoUnavailable')}</p>}
        {pdf && <a className="cooking-mode-link" href={pdf} target="_blank" rel="noreferrer">{t('recipes.attachment.openPdf')}</a>}
        {recipe.pdfPath && !pdf && <p>{t('recipes.attachment.pdfUnavailable')}</p>}
        {link && <a className="cooking-mode-link" href={link} target="_blank" rel="noreferrer">{t('recipes.attachment.openLink')}</a>}
        </>}
        {!hasSteps && onFinish && <Button disabled={completionDisabled} onClick={() => setCompletionOpen(true)}>{t('recipes.cook.done')}</Button>}
      </section>
      </div>
      <CookingTimers t={t} formats={formats} persistence={persistence}/>
      {completionOpen && <CookingCompletionDialog t={t} unifiedPortions={unifiedPortions} mealName={recipe.title} servings={session.servings}
        requiresYield={requiresYield} requiresFrozen={requiresFrozen} disabled={completionDisabled}
        onClose={() => setCompletionOpen(false)}
        onConfirm={quantities => { setCompletionOpen(false); onFinish(session.servings, quantities); }}/>}
    </main>
  );
}
