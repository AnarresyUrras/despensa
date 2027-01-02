import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowDownAZ, ArrowLeft, ArrowUpAZ, BookOpen, CalendarPlus, ChefHat, ChevronRight, CookingPot, ExternalLink, FileText, FileUp, Fish, ListFilter, Pencil, Plus, Search, Soup, Trash2, UsersRound, Utensils } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';
import { RecipeCost } from './RecipeCost.jsx';
import { collectRecipeEquivalences } from './recipeEquivalences.js';
import { RecipeLibraryForm } from './RecipeLibraryForm.jsx';
import { recipeServingCount } from './recipeDetails.js';
import { recommendRecipes, rankRecommendations } from './recipeRecommendations.js';
import { RecommendationFilters, RecommendationSummary, RecommendationDetail } from './RecipeRecommendationPanel.jsx';
import { canDeleteRecipe, categoryLabel, libraryRecipes } from './recipeLibrary.js';
import './recipeLibrary.css';

function RecipeImage({ meal, fileUrls, large = false }) {
  const url = fileUrls[meal.photoPath];
  const [failedUrl, setFailedUrl] = useState(null);
  const tone = meal.category === 'Fisch' ? ' fish' : meal.category === 'Vegetarisch' ? ' vegetable' : '';
  const Icon = meal.category === 'Fisch' ? Fish : meal.category === 'Suppe' ? Soup : meal.category === 'Vegetarisch' ? CookingPot : Utensils;
  return <span className={`recipe-library-photo${large ? ' large' : ''}${tone}`}>
    {url && url !== failedUrl ? <img src={url} alt="" onError={() => setFailedUrl(url)}/> : <Icon size={large ? 30 : 26} aria-hidden="true"/>}
  </span>;
}

function RecipeMetadata({ meal, t }) {
  return <span className="recipe-library-meta">
    {meal.recipeServings > 0 && <span><UsersRound size={15}/>{t('recipes.library.servings', { count: meal.recipeServings })}</span>}
    {meal.recipeSteps?.length > 0 && <span>{t('recipes.library.steps', { count: meal.recipeSteps.length })}</span>}
    {meal.recipeToTry === true && <span className="recipe-label recipe-label-new">{t('recipes.labels.toTry')}</span>}
    <span className="recipe-label" data-freezable={meal.recipeFreezable === true ? 'yes' : meal.recipeFreezable === false ? 'no' : 'unknown'}>{t(meal.recipeFreezable === true ? 'recipes.labels.badgeYes' : meal.recipeFreezable === false ? 'recipes.labels.badgeNo' : 'recipes.labels.badgeUnknown')}</span>
  </span>;
}

function safeRecipeLink(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function RecipeDetail({ meal, fileUrls, onBack, onCook, onPlan, onEdit, onEditQuantity, onDelete, mutable, deletable, deletionSupported, cookingDisabled, disabled, detailRef, planningPanel, recommendationPanel, recipeCostContext, equivalences, onAssignRecipeStock, onIgnoreRecipeCost, onSaveProductPrice }) {
  const { t, formats } = useAppLocale();
  const structured = meal.recipeIngredients?.length > 0;
  const ingredients = structured ? meal.recipeIngredients : meal.ingredients ?? [];
  const link = safeRecipeLink(meal.recipeUrl);
  const pdf = fileUrls[meal.pdfPath];
  return <article className="card recipe-library-detail" aria-label={t('recipes.library.detail')}>
    <Button className="recipe-library-back" variant="ghost" onClick={onBack}><ArrowLeft size={18}/>{t('recipes.library.back')}</Button>
    <div className="recipe-library-detail-head">
      <RecipeImage key={meal.id} meal={meal} fileUrls={fileUrls} large/>
      <div><h2 ref={detailRef} tabIndex={-1}>{meal.name}</h2><p className="muted">{categoryLabel(meal.category, t)}</p>
        <RecipeMetadata meal={meal} t={t}/></div>
    </div>
    <div className="recipe-library-actions">
      <Button id="recipe-library-cook" disabled={cookingDisabled || disabled} onClick={onCook}><ChefHat size={19}/>{t('recipes.library.cook')}</Button>
      <Button variant="secondary" disabled={disabled || cookingDisabled} onClick={onPlan}><CalendarPlus size={18}/>{t('recipes.library.plan')}</Button>
      <Button variant="outline" disabled={!mutable || disabled} onClick={onEdit}><Pencil size={17}/>{t('recipes.library.edit')}</Button>
    </div>
    <RecipeCost meal={meal} context={recipeCostContext} showBatch diagnostics equivalences={equivalences} assignmentDisabled={disabled} onAssignRecipeStock={mutable ? onAssignRecipeStock : undefined} onIgnoreRecipeCost={mutable ? onIgnoreRecipeCost : undefined} onSaveProductPrice={mutable ? onSaveProductPrice : undefined} onEditRecipeQuantity={mutable ? onEditQuantity : undefined}/>
    {planningPanel}
    {recommendationPanel}
    <section className="recipe-library-section">
      <h3>{t('recipes.editor.ingredients')}</h3>
      {ingredients.length ? <ul className="recipe-library-ingredients">{ingredients.map((item, index) => <li key={index}>
        <span>{item.name}</span><b>{typeof item.qty === 'number' ? formats.formatNumber(item.qty) : item.qty ?? ''} {item.unit ?? ''}</b>
      </li>)}</ul> : <p className="muted">{t('recipes.library.noIngredients')}</p>}
    </section>
    <section className="recipe-library-section">
      <h3>{t('recipes.library.preparation')}</h3>
      {meal.recipeSteps?.length ? <ol className="recipe-library-steps">{meal.recipeSteps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        : meal.recipeText ? <p className="recipe-library-text">{meal.recipeText}</p> : <p className="muted">{t('recipes.library.noSteps')}</p>}
    </section>
    {meal.recipeSteps?.length > 0 && meal.recipeText && <details className="recipe-library-section">
      <summary>{t('recipes.library.notes')}</summary><p className="recipe-library-text">{meal.recipeText}</p>
    </details>}
    {(pdf || link) && <div className="recipe-library-section recipe-library-attachments">
      {pdf && <a href={pdf} target="_blank" rel="noopener noreferrer"><FileText size={18}/>{t('recipes.library.pdf')}<ExternalLink size={15}/></a>}
      {link && <a href={link} target="_blank" rel="noopener noreferrer"><BookOpen size={18}/>{t('recipes.library.link')}<ExternalLink size={15}/></a>}
    </div>}
    <details className="recipe-library-section">
      <summary>{t('recipes.library.more')}</summary>
      <Button className="recipe-library-delete" variant="outline" disabled={!deletable || disabled} onClick={onDelete}>
        <Trash2 size={17}/>{t('recipes.library.delete')}
      </Button>
      {!deletable && <p className="muted">{t(deletionSupported ? 'recipes.library.deleteBlocked' : 'recipes.library.unsupported')}</p>}
    </details>
  </article>;
}

export function RecipesView({ data, stock, fileUrls, selectedId, onSelect, onCreate, onSave, onDelete, onStartCooking, onSetCook,
  disabled, cookingDisabled, connected, mutable, canDelete = mutable, structured, example, offers = [], day, onAddRecommendedShortages, recipeCostContext, onAssignRecipeStock, onIgnoreRecipeCost, onSaveProductPrice, saveNotice, onReviewSync }) {
  const { t, locale, formats } = useAppLocale();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('asc');
  const [recommendationsOpen, setRecommendationsOpen] = useState(false);
  const [recommendationSettings, setRecommendationSettings] = useState({ servings: '', sort: 'availability', status: '', maxMissing: '', maxMinutes: '' });
  const [editor, setEditor] = useState(null);
  const [planning, setPlanning] = useState(null);
  const [planningBusy, setPlanningBusy] = useState(false);
  const detailRef = useRef(null);
  const planRef = useRef(null);
  const [selectionRequest,setSelectionRequest]=useState(null);
  const handledSelection=useRef(null);
  useEffect(() => { if (planning) planRef.current?.focus(); }, [planning]);
  const recipes = libraryRecipes(data.freezerMeals, '', '', 'asc', locale);
  const categories = alphabeticalLabels(new Set(recipes.map(meal => meal.category).filter(Boolean)), locale, category => categoryLabel(category, t));
  const matching = libraryRecipes(recipes, query, category, sort, locale);
  const servings = recipeServingCount(recommendationSettings.servings);
  const validServings = !recommendationSettings.servings || servings !== null;
  const recommendations = recommendationsOpen && validServings ? rankRecommendations(
    recommendRecipes({ recipes, stock, cooks: data.cooks, offers, targetServings: servings, day })
      .filter(entry => matching.some(meal => meal.id === entry.meal.id)), recommendationSettings) : [];
  const visible = recommendationsOpen ? recommendations.map(entry => entry.meal) : matching;
  const selected = visible.find(meal => meal.id === selectedId) ?? visible[0];
  const detailOpen = Boolean(selected && selected.id === selectedId);
  useEffect(()=>{
    // Only an explicit row selection requests a scroll. Automatic initial
    // selection, filtering, edits and background refresh must not jump.
    if(!selectionRequest || handledSelection.current===selectionRequest)return;
    handledSelection.current=selectionRequest;
    if(!detailOpen || selectedId!==selectionRequest.id || !detailRef.current)return;
    const heading=detailRef.current;
    heading.focus({preventScroll:true});
    heading.closest('.recipe-library-detail')?.scrollIntoView?.({block:'start',inline:'nearest',behavior:'auto'});
  },[selectionRequest,selectedId,detailOpen]);
  const selectedRecommendation = recommendations.find(entry => entry.meal.id === selected?.id);
  const selectedForEdit = editor?.original;
  const currentForEdit=selectedForEdit && data.freezerMeals.find(meal=>meal.id===selectedForEdit.id);
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
    ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const staleEditor=Boolean(currentForEdit && JSON.stringify(canonical(currentForEdit))!==JSON.stringify(canonical(selectedForEdit)));
  function reopenCurrent(){
    if(!currentForEdit || disabled || !staleEditor || !window.confirm(t('recipes.library.confirmReopen')))return;
    const index=editor.focusIngredientIndex;
    // Do not jump to a different ingredient if the remote list was reordered.
    const sameIngredient=Number.isInteger(index) && currentForEdit.recipeIngredients?.[index]?.name===selectedForEdit.recipeIngredients?.[index]?.name;
    setEditor({mode:'edit',original:structuredClone(currentForEdit),version:(editor.version??0)+1,
      ...(sameIngredient?{focusIngredientIndex:index}:{})});
  }
  const canWrite = mutable && !disabled;
  const activeCooks = data.cooks ?? [];
  const currentCooks = selected ? activeCooks.filter(entry => entry.mealId === selected.id) : [];

  function choose(meal) {
    setSelectionRequest({id:meal.id});
    onSelect(meal.id);
    setPlanning(null);
  }
  function cook() {
    if (currentCooks.length > 1 || (selected.portions > 0 && !currentCooks.length)) {
      setPlanning({ mealId: selected.id, cook: true });
    } else {
      onSelect(selected.id);
      onStartCooking(selected.id, 'recipe-library-cook', currentCooks[0]?.slot);
    }
  }

  async function assign(slot) {
    if (planningBusy || !selected || planning?.mealId !== selected.id) return;
    const existing = activeCooks.find(entry => entry.slot === slot);
    if (existing && existing.mealId !== selected.id && !window.confirm(t('recipes.library.confirmReplace'))) return;
    const start = () => {
      setPlanning(null);
      if (planning.cook) {
        onSelect(selected.id);
        onStartCooking(selected.id, 'recipe-library-cook', slot);
      }
    };
    if (existing?.mealId === selected.id) { start(); return; }
    setPlanningBusy(true);
    try { await onSetCook(slot, selected.id, start); }
    finally { setPlanningBusy(false); }
  }

  async function save(form) {
    const result = selectedForEdit ? await onSave(selectedForEdit, form) : await onCreate(form);
    if (!result) return false;
    setEditor(null);
    setQuery('');
    setCategory('');
    onSelect(selectedForEdit?.id ?? result);
    return true;
  }

  async function remove() {
    if (!canDelete || !canDeleteRecipe(data, selected) || !window.confirm(t('recipes.library.confirmDelete'))) return;
    if (await onDelete(selected)) onSelect(null);
  }

  return <div className={`recipe-library${detailOpen ? ' recipe-library-open' : ''}`}>
    {editor ? <RecipeLibraryForm key={(selectedForEdit?.id ?? editor.mode)+':'+(editor.version??0)} meal={selectedForEdit} meals={recipes} stock={stock}
      connected={connected} normalized={data.storageVersion === 2} structured={structured}
      importPdf={editor.mode === 'import'} focusIngredientIndex={editor.focusIngredientIndex} saveNotice={saveNotice} onReviewSync={onReviewSync} onReopenCurrent={!disabled && staleEditor ? reopenCurrent : undefined} disabled={disabled || !mutable} onSave={save} onCancel={() => setEditor(null)}/> : <>
      <div className="page-title recipe-library-heading">
        <div><h1>{t('recipes.library.heading')}</h1><p>{t('recipes.library.subtitle')}</p></div>
        <div className="recipe-library-actions">
          <Button variant="secondary" disabled={!canWrite || !connected || !structured} onClick={() => setEditor({ mode: 'import' })}><FileUp size={18}/>{t('recipes.library.import')}</Button>
          <Button disabled={!canWrite} onClick={() => setEditor({ mode: 'new' })}><Plus size={19}/>{t('recipes.library.new')}</Button>
        </div>
      </div>
      {!mutable && <p className="notice" role="status">{t('recipes.library.unsupported')}</p>}
      <div className="recipe-library-workspace">
        <section className="recipe-library-list">
          {example}
          <div className="recipe-library-filters">
            <label className="recipe-library-search"><Search size={19}/><input aria-label={t('recipes.library.search')} placeholder={t('recipes.library.search')} value={query} onChange={event => { setQuery(event.target.value); setPlanning(null); }}/></label>
            <label className="recipe-library-filter"><ListFilter size={18}/><select aria-label={t('recipes.library.category')} value={category} onChange={event => { setCategory(event.target.value); setPlanning(null); }}>
              <option value="">{t('recipes.library.allCategories')}</option>
              {categories.map(value => <option value={value} key={value}>{categoryLabel(value, t)}</option>)}
            </select></label>
          </div>
          <Button className="recipe-recommendation-toggle" variant="secondary" aria-controls={recommendationsOpen ? "recipe-recommendation-filters" : undefined} aria-expanded={recommendationsOpen} onClick={() => { setRecommendationsOpen(!recommendationsOpen); setPlanning(null); }}>
            {t('recipes.recommendations.toggle')}
          </Button>
          {recommendationsOpen && <RecommendationFilters settings={recommendationSettings} onChange={settings => { setRecommendationSettings(settings); setPlanning(null); }}/>}
          {recommendationsOpen && !validServings && <p role="status">{t('recipes.recommendations.invalidServings')}</p>}
          <div className="recipe-library-list-head"><h2>{t('recipes.library.mine')} <span>{formats.formatNumber(visible.length)}</span></h2>
            {!recommendationsOpen && <Button variant="ghost" onClick={() => setSort(sort === 'asc' ? 'desc' : 'asc')}>{t('recipes.library.sortName')}{sort === 'asc' ? <ArrowDownAZ size={18}/> : <ArrowUpAZ size={18}/>}</Button>}
          </div>
          {!visible.length ? <div className="card recipe-library-empty"><BookOpen size={28} aria-hidden="true"/><p role="status">{t(recipes.length ? 'recipes.library.noResults' : 'recipes.library.empty')}</p></div> :
            <div className="recipe-library-rows">{visible.map(meal => <button type="button" className={`recipe-library-row${selected?.id === meal.id ? ' selected' : ''}`}
              key={meal.id} aria-pressed={selected?.id === meal.id} onClick={() => choose(meal)}>
              <RecipeImage meal={meal} fileUrls={fileUrls}/><span className="recipe-library-row-content"><b>{meal.name}</b>
                <span className="muted">{categoryLabel(meal.category, t)}</span><RecipeMetadata meal={meal} t={t}/>
                <RecipeCost meal={meal} context={recipeCostContext}/>
                {recommendationsOpen && <RecommendationSummary recommendation={recommendations.find(entry => entry.meal.id === meal.id)}/>}</span><ChevronRight size={19}/>
            </button>)}</div>}
        </section>
        {selected && <div className="recipe-library-side">
          <RecipeDetail meal={selected} equivalences={collectRecipeEquivalences(data.freezerMeals)} onAssignRecipeStock={onAssignRecipeStock} onIgnoreRecipeCost={onIgnoreRecipeCost} onSaveProductPrice={onSaveProductPrice} recipeCostContext={recipeCostContext} fileUrls={fileUrls} onBack={() => { onSelect(null); setPlanning(null); }} onCook={cook}
            onPlan={() => setPlanning({ mealId: selected.id, cook: false })} onEdit={() => setEditor({ mode: 'edit', original: structuredClone(selected) })}
            onEditQuantity={index => setEditor({ mode: 'edit', original: structuredClone(selected), focusIngredientIndex:index })}
            onDelete={remove} mutable={mutable} deletionSupported={canDelete} deletable={canDelete && canDeleteRecipe(data, selected)}
            disabled={disabled} cookingDisabled={cookingDisabled} detailRef={detailRef}
            recommendationPanel={selectedRecommendation && <RecommendationDetail key={selected.id} recommendation={selectedRecommendation}
              data={data} selectedServings={servings} onAdd={onAddRecommendedShortages} disabled={disabled || !mutable}/>}
            planningPanel={planning?.mealId === selected.id && <section className="card recipe-library-planning" aria-label={t('recipes.library.chooseSlot')} tabIndex={-1} ref={planRef}>
            <h3>{t(planning.cook ? 'recipes.library.planFirst' : 'recipes.library.chooseSlot')}</h3>
            {Array.from({ length: COOK_SLOTS }, (_, index) => index + 1).map(slot => {
              const entry = activeCooks.find(item => item.slot === slot);
              const name = recipes.find(meal => meal.id === entry?.mealId)?.name ?? '';
              return <Button key={slot} variant="secondary" disabled={disabled || planningBusy} onClick={() => assign(slot)}>
                {t(entry ? 'recipes.library.occupiedSlot' : 'recipes.library.emptySlot', { slot, name })}
              </Button>;
            })}
            <Button variant="ghost" disabled={planningBusy} onClick={() => setPlanning(null)}>{t('common.actions.cancel')}</Button>
          </section>}/>
        </div>}
      </div>
    </>}
  </div>;
}
