import { FormField } from '../../components/ui/FormField.jsx';
import { matchesProductReference } from './recipeEquivalences.js';
import { matchRecipeIngredient, normalizeIngredientName } from './ingredientMatching.js';

export function IngredientStockSelection({ ingredient, index, stock, onChange, equivalences = [], onReuse }) {
  const selected = ingredient.stockId || '';
  const match = matchRecipeIngredient(ingredient, stock, equivalences);
  const confirmed = match.candidates.length === 1 && equivalences.some(item =>
    normalizeIngredientName(item.ingredientName) === normalizeIngredientName(ingredient.name) &&
    matchesProductReference(item, match.candidates[0]));
  const missing = selected && !stock.some(item => item.id === selected);
  const hint = selected ? (missing ? 'Produkt nicht mehr im Vorrat. Bitte neu zuordnen.' : 'Zuordnung gespeichert beim Speichern des Rezepts.')
    : match.candidates.length === 1 ? `${confirmed ? 'Bekannte Zuordnung' : 'Vorschlag'}: ${match.candidates[0].name}`
      : match.candidates.length > 1 ? 'Mehrere passende Produkte. Bitte auswählen.' : 'Kein eindeutiger Vorschlag. Produkt manuell auswählen.';
  return <><FormField as="select" label={`Vorratsprodukt ${index + 1}`} value={selected}
    hint={hint} onChange={event => onChange(event.target.value)}>
    <option value="">Nicht zugeordnet</option>
    {missing && <option value={selected}>Nicht mehr verfügbar</option>}
    {stock.filter(item => item.id).map(item => <option key={item.id} value={item.id}>
      {item.name} · {item.location}{item.packSize && item.packUnit ? ` · ${item.packSize} ${item.packUnit}` : ''}
    </option>)}
  </FormField>
    {selected && !missing && <label className="structured-recipe-reuse">
      <input type="checkbox" aria-label={`Zuordnung wiederverwenden ${index + 1}`}
        checked={ingredient.reuseMapping === true} onChange={event => onReuse(event.target.checked)}/> Zuordnung wiederverwenden
    </label>}
  </>;
}
