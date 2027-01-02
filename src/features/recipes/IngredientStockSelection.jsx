import { useRef, useState } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { FormField } from '../../components/ui/FormField.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { matchesProductReference } from './recipeEquivalences.js';
import { ingredientStockOrder } from './ingredientStockOrder.js';
import { matchRecipeIngredient, normalizeIngredientName } from './ingredientMatching.js';

export function IngredientStockSelection({ ingredient, index, stock, onChange, equivalences = [], onReuse, searchable = false, catalogMode = false, t: translator, formats: formatters }) {
  const { t, formats, locale } = useAppLocale(translator, formatters);
  const selectRef = useRef(null);
  const [query, setQuery] = useState('');
  const selected = (catalogMode ? ingredient.productId : ingredient.stockId) || '';
  const match = matchRecipeIngredient(ingredient, stock, equivalences);
  const confirmed = match.candidates.length === 1 && equivalences.some(item =>
    normalizeIngredientName(item.ingredientName) === normalizeIngredientName(ingredient.name) &&
    matchesProductReference(item, match.candidates[0]));
  const missing = selected && !stock.some(item => item.id === selected);
  const hint = selected ? (missing ? t(catalogMode ? 'recipeCost.catalogRemoved' : 'recipes.match.removed') : t('recipes.match.saved'))
    : match.candidates.length === 1 ? (confirmed ? t('recipes.match.known', { name: match.candidates[0].name }) : t('recipes.match.suggested', { name: match.candidates[0].name }))
      : match.candidates.length > 1 ? t('recipes.match.multiple') : t('recipes.match.none');
  const suggestion = !selected && match.candidates.length === 1 ? match.candidates[0] : null;
  const searchText = value => String(value ?? '').toLocaleLowerCase(locale).normalize('NFD').replace(/\p{M}/gu,'').replace(/ß/gu,'ss');
  const words = searchText(query).trim().split(/\s+/u).filter(Boolean);
  const options = stock.filter(item => item.id && (item.id === selected || !searchable ||
    words.every(word => searchText([item.name, item.displayLocation ?? item.location, item.ean].filter(Boolean).join(' ')).includes(word))))
    .sort(ingredientStockOrder(locale));
  const hits = searchable && words.length ? options.filter(item => item.id !== selected) : [];
  function optionLabel(item) {
    const location = item.displayLocation ?? item.location ?? '';
    if (catalogMode) return item.packSize && item.packUnit
      ? t('recipeCost.catalogSizedOption', { name: item.name, size: formats.formatNumber(item.packSize), unit: item.packUnit === 'pieces' ? t('recipeCost.catalogPieces') : item.packUnit })
      : item.name;
    return item.packSize && item.packUnit
      ? t('recipes.match.sizedOption', { name: item.name, location, size: item.packSize, unit: item.packUnit })
      : t('recipes.match.option', { name: item.name, location });
  }
  return <>{searchable && <FormField type="search" label={t(catalogMode ? 'recipeCost.catalogSearch' : 'recipes.match.searchStock')} value={query}
    onChange={event => setQuery(event.target.value)} placeholder={t(catalogMode ? 'recipeCost.catalogSearchPlaceholder' : 'recipes.match.searchPlaceholder')}/>}
  {searchable && words.length > 0 && !hits.length && <small role="status">{t('recipes.match.searchEmpty')}</small>}
  {hits.length > 0 && <div className="structured-recipe-search-hits" role="group" aria-label={t('recipes.match.searchResults')}>
    {hits.slice(0,8).map(item => {
      const label = optionLabel(item);
      return <Button key={item.id} variant="secondary" onClick={() => { selectRef.current?.focus(); onChange(item.id); setQuery(''); }}>{label}</Button>;
    })}
    {hits.length > 8 && <small>{t('recipes.match.refineSearch')}</small>}
  </div>}
  <FormField ref={selectRef} as="select" label={t(catalogMode ? 'recipeCost.catalogProduct' : 'recipes.match.product', { index: formats.formatNumber(index + 1, { useGrouping: false }) })} value={selected}
    hint={hint} onChange={event => onChange(event.target.value)}>
    <option value="">{t('recipes.match.noneSelected')}</option>
    {missing && <option value={selected}>{t('recipes.match.notAvailable')}</option>}
    {options.map(item => <option key={item.id} value={item.id}>
      {optionLabel(item)}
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
