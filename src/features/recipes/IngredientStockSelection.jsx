import { useRef } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { FormField } from '../../components/ui/FormField.jsx';
import { matchesProductReference } from './recipeEquivalences.js';
import { ingredientStockOrder } from './ingredientStockOrder.js';
import { matchRecipeIngredient, normalizeIngredientName } from './ingredientMatching.js';

export function IngredientStockSelection({ ingredient, index, stock, onChange, equivalences = [], onReuse, t: translator, formats: formatters }) {
  const { t, formats, locale } = useAppLocale(translator, formatters);
  const selectRef = useRef(null);
  const selected = ingredient.stockId || '';
  const match = matchRecipeIngredient(ingredient, stock, equivalences);
  const confirmed = match.candidates.length === 1 && equivalences.some(item =>
    normalizeIngredientName(item.ingredientName) === normalizeIngredientName(ingredient.name) &&
    matchesProductReference(item, match.candidates[0]));
  const missing = selected && !stock.some(item => item.id === selected);
  const hint = selected ? (missing ? t('recipes.match.removed') : t('recipes.match.saved'))
    : match.candidates.length === 1 ? (confirmed ? t('recipes.match.known', { name: match.candidates[0].name }) : t('recipes.match.suggested', { name: match.candidates[0].name }))
      : match.candidates.length > 1 ? t('recipes.match.multiple') : t('recipes.match.none');
  const suggestion = !selected && match.candidates.length === 1 ? match.candidates[0] : null;
  return <><FormField ref={selectRef} as="select" label={t('recipes.match.product', { index: formats.formatNumber(index + 1, { useGrouping: false }) })} value={selected}
    hint={hint} onChange={event => onChange(event.target.value)}>
    <option value="">{t('recipes.match.noneSelected')}</option>
    {missing && <option value={selected}>{t('recipes.match.notAvailable')}</option>}
    {stock.filter(item => item.id).sort(ingredientStockOrder(locale)).map(item => <option key={item.id} value={item.id}>
      {item.packSize && item.packUnit ? t('recipes.match.sizedOption', { name: item.name, location: item.displayLocation ?? item.location ?? '', size: item.packSize, unit: item.packUnit }) : t('recipes.match.option', { name: item.name, location: item.displayLocation ?? item.location ?? '' })}
    </option>)}
  </FormField>
    {suggestion && <label className="structured-recipe-reuse">
      <input type="checkbox" checked={false}
        aria-label={t('recipes.match.acceptSuggestionIndexed', { index: formats.formatNumber(index + 1, { useGrouping: false }), name: suggestion.name })}
        onChange={event => {
          if (event.target.checked) {
            selectRef.current?.focus();
            onChange(suggestion.id);
          }
        }}/>{t('recipes.match.acceptSuggestion')}
    </label>}
    {selected && !missing && <label className="structured-recipe-reuse">
      <input type="checkbox" aria-label={t('recipes.match.reuseIndexed', { index: formats.formatNumber(index + 1, { useGrouping: false }) })}
        checked={ingredient.reuseMapping === true} onChange={event => onReuse(event.target.checked)}/> {t('recipes.match.reuse')}
    </label>}
  </>;
}
