import { useAppLocale } from '../../i18n/appLocale.js';
import { useRef, useState } from 'react';
import { FormField } from '../../components/ui/FormField.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { recipeServingCount, scaleRecipeDetails } from './recipeDetails.js';
import { collectRecipeEquivalences, selectionReference } from './recipeEquivalences.js';
import { automaticIngredientReference, completeIngredientReferences } from './automaticIngredientReferences.js';
import { normalizeIngredientName } from './ingredientMatching.js';
import { CompactIngredientAssignments } from './CompactIngredientAssignments.jsx';
import { IngredientStockSelection } from './IngredientStockSelection.jsx';
import { IngredientCostExclusion } from './IngredientCostExclusion.jsx';
import './structuredRecipeEditor.css';

export function StructuredRecipeEditor({ value, onChange, stock = [], meals = [], storageVersion = 1, compactInitially = false, compactIngredients = false, focusIngredientIndex, saveFocusedIngredient, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const count = index => formats.formatNumber(index + 1, { useGrouping: false });
  const change = patch => onChange({ ...value, ...patch });
  const scaling = useRef(null);
  const [detailed, setDetailed] = useState(!compactInitially);
  const compact=compactInitially || compactIngredients;
  const [openIndex,setOpenIndex]=useState(Number.isInteger(focusIngredientIndex)?focusIngredientIndex:null);
  const [focusRequest,setFocusRequest]=useState(Number.isInteger(focusIngredientIndex)?{index:focusIngredientIndex,field:'quantity'}:null);
  const steps = value.recipeSteps;
  const ingredients = value.recipeIngredients;
  const equivalences = collectRecipeEquivalences(meals);
  const completedIngredients = completeIngredientReferences(ingredients, stock, meals, storageVersion);
  const canComplete = completedIngredients.some((item, index) => item !== ingredients[index]);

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

  function assignIngredient(index, stockId) {
    const reference = selectionReference(stock.find(item => item.id === stockId), { storageVersion });
    // Fresh explicit assignments, including accepted suggestions, are
    // reusable by default. Existing links remain unchanged until edited.
    changeIngredient(index, { stockId: '', productId: '', productEan: '', catalogProductId: '',
      reuseMapping: Boolean(reference.stockId), ...reference });
  }

  function renameIngredient(index,name) {
    const ingredient=ingredients[index];
    if(normalizeIngredientName(name)===normalizeIngredientName(ingredient.name)){
      changeIngredient(index,{name});return;
    }
    const cleared={name,stockId:'',productId:'',productEan:'',catalogProductId:'',reuseMapping:false};
    const reference=automaticIngredientReference(cleared,stock,equivalences,storageVersion);
    changeIngredient(index,{...cleared,...reference});
  }
  function removeIngredient(index) {
    setOpenIndex(previous=>previous===index?null:previous!==null&&previous>index?previous-1:previous);
    change({recipeIngredients:ingredients.filter((_,i)=>i!==index)});
  }
  function addIngredient() {
    if(compact){setOpenIndex(ingredients.length);setFocusRequest({index:ingredients.length,field:'name'});}
    else setDetailed(true);
    change({ recipeIngredients: [...ingredients, { name: '', qty: '', unit: '',
      ...(storageVersion === 2 ? { shoppingIngredientId: crypto.randomUUID() } : {}) }] });
  }

  return (
    <section className="structured-recipe-editor" aria-label={t('recipes.editor.heading')}>
      <h3>{t('recipes.editor.heading')}</h3>
      <FormField label={t('recipes.editor.servings')} type="number" min="1" step="1"
        value={value.recipeServings} onChange={event => changeServings(event.target.value)}
        hint={t('recipes.editor.servingsHint')}/>
      <h4>{t('recipes.editor.ingredients')}</h4>
      <p className="muted">{t('recipes.editor.ingredientsHint')}</p>
      {compactInitially && <Button variant="secondary" aria-expanded={detailed}
        onClick={() => setDetailed(value => !value)}>{t(detailed ? 'recipes.match.hideSteps' : 'recipes.match.editSteps')}</Button>}
      {compact && ingredients.length > 0 && <Button variant="secondary" disabled={!canComplete}
        onClick={() => change({ recipeIngredients: completedIngredients })}>{t('recipes.match.complete')}</Button>}
      {compact && <CompactIngredientAssignments ingredients={ingredients} stock={stock} equivalences={equivalences} focusIngredientIndex={focusIngredientIndex} saveFocusedIngredient={saveFocusedIngredient} openIndex={openIndex} setOpenIndex={setOpenIndex} focusRequest={focusRequest}
        t={t} formats={formats} onAssign={assignIngredient} onReuse={(index, reuseMapping) => changeIngredient(index, { reuseMapping })}
        onIgnoreCost={(index, ignoreCost) => changeIngredient(index, { ignoreCost })}
        onQuantity={(index,patch)=>changeIngredient(index,patch)} onRename={renameIngredient} onRemove={removeIngredient}/>}
      {!compact && detailed && ingredients.map((ingredient, index) => (
        <div className="structured-recipe-row" key={index}>
          <FormField label={t('recipes.editor.ingredient', { index: count(index) })} required value={ingredient.name}
            onChange={event => renameIngredient(index,event.target.value)}/>
          <div className="structured-recipe-quantity">
            <FormField label={t('recipes.editor.qty', { index: count(index) })} value={ingredient.qty}
              placeholder={t('recipes.editor.qtyPlaceholder')} onChange={event => changeIngredient(index, { qty: event.target.value })}/>
            <FormField label={t('recipes.editor.unit', { index: count(index) })} value={ingredient.unit}
              placeholder={t('recipes.editor.unitPlaceholder')} onChange={event => changeIngredient(index, { unit: event.target.value })}/>
          </div>
          <IngredientStockSelection t={t} formats={formats} ingredient={ingredient} index={index} stock={stock}
            equivalences={equivalences}
            onChange={stockId => assignIngredient(index, stockId)}
            onReuse={reuseMapping => changeIngredient(index, { reuseMapping })}/>
          <IngredientCostExclusion ingredient={ingredient} index={index} t={t} formats={formats}
            onChange={ignoreCost => changeIngredient(index,{ignoreCost})}/>
          <Button variant="secondary" onClick={()=>removeIngredient(index)}>
            {t('recipes.editor.removeIngredient', { index: count(index) })}
          </Button>
        </div>
      ))}
      <Button variant="outline" onClick={addIngredient}>
        {t('recipes.editor.addIngredient')}
      </Button>
      {!compact && detailed && ingredients.length > 0 && <Button variant="secondary" disabled={!canComplete}
        onClick={() => change({ recipeIngredients: completedIngredients })}>{t('recipes.match.complete')}</Button>}
      {detailed && <><h4>{t('recipes.editor.steps')}</h4>
      {steps.map((step, index) => (
        <div className="structured-recipe-row" key={index}>
          <FormField as="textarea" rows={3} label={t('recipes.editor.step', { index: count(index) })} required value={step}
            onChange={event => change({ recipeSteps: steps.map((item, i) => i === index ? event.target.value : item) })}/>
          <div className="structured-recipe-step-actions">
            <Button variant="secondary" disabled={index === 0} onClick={() => moveStep(index, -1)}
              aria-label={t('recipes.editor.moveUp', { index: count(index) })}>↑</Button>
            <Button variant="secondary" disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)}
              aria-label={t('recipes.editor.moveDown', { index: count(index) })}>↓</Button>
            <Button variant="secondary" onClick={() => change({ recipeSteps: steps.filter((_, i) => i !== index) })}>
              {t('recipes.editor.removeStep', { index: count(index) })}
            </Button>
          </div>
        </div>
      ))}
      <Button variant="outline" onClick={() => change({ recipeSteps: [...steps, ''] })}>{t('recipes.editor.addStep')}</Button></>}
    </section>
  );
}
