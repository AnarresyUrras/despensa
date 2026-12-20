import { useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { FormField } from '../../components/ui/FormField.jsx';
import { LEGACY_STORAGE_NAME_ALIASES, LOC_FREEZER, MEAL_LOCATIONS } from '../../constants/locations.js';

const normalizeSearch = (value = '') => String(value ?? '').toLocaleLowerCase('de-DE')
  .normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/gu, 'ss').trim();

const standardFreezers = [LOC_FREEZER, ...MEAL_LOCATIONS];
const searchGroups = ['Vorrat', 'TK'];

function getSearchLocation(item, freezerNames, layouts) {
  const stored = String(item.location ?? '').trim();
  const label = Object.hasOwn(LEGACY_STORAGE_NAME_ALIASES, stored) ? LEGACY_STORAGE_NAME_ALIASES[stored] : stored;
  const assigned = stockFreezerBox(layouts, item.freezerBoxId);
  if (assigned) return { stored, label: `${assigned.layout.name} · ${assigned.compartment.name}`, freezer: true };
  return { stored, label, freezer: freezerNames.has(normalizeSearch(label)) };
}

export function RecipeStockAssignment({ meal, index, stock, freezerLocations = [], onAssign, showRecipe = false, compact = false }) {
  const [expected, setExpected] = useState(null);
  const [stockId, setStockId] = useState('');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const trigger = useRef(null);
  const panelId = useId();
  const ingredient = meal.recipeIngredients[index];
  const words = normalizeSearch(query).split(/\s+/u).filter(Boolean);
  const layouts = freezerLocations.filter(location => Array.isArray(location?.compartments));
  const names = freezerLocations.map(location => typeof location === 'string' ? location : location?.name);
  const freezerNames = new Set([...standardFreezers, ...names].map(normalizeSearch).filter(Boolean));
  const options = stock.filter(item => item.id).map(item => {
    const { stored, label, freezer } = getSearchLocation(item, freezerNames, layouts);
    const group = freezer ? 'TK' : 'Vorrat';
    const keywords = freezer ? 'TK Tiefkühl Tiefkühlung tiefgekühlt Gefrierschrank' : 'Vorrat';
    const contents = normalizeSearch([item.name, stored, label, item.ean, keywords].filter(Boolean).join(' '));
    return { item, label, group, contents };
  });
  const results = options.filter(option => words.every(word => option.contents.includes(word)));
  const selectable = results.some(({ item }) => item.id === stockId);
  if (!options.length && !expected) return null;

  function close(restoreFocus) {
    setExpected(null);
    if (restoreFocus) trigger.current?.focus();
  }

  async function save() {
    if (busy.current || !expected || !selectable) return;
    busy.current = true;
    setSaving(true);
    try {
      if (await onAssign({ mealId: meal.id, index, expectedIngredients: expected, stockId })) close(false);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <div className="dashboard-recipe-stock-assignment">
    <Button ref={trigger} variant="ghost" className="recipe-stock-trigger" title={compact ? 'Vorrat zuordnen' : undefined} aria-expanded={Boolean(expected)} aria-controls={panelId}
      aria-label={`Aus Vorrat auswählen: ${ingredient.name} – ${meal.name}`} disabled={saving}
      onClick={() => {
        if (expected) return close(true);
        setQuery('');
        setStockId(ingredient.stockId || '');
        setExpected(structuredClone(meal.recipeIngredients));
      }}>
      <Search size={compact ? 19 : 15} aria-hidden="true"/>
      {!compact && `Vorrat zuordnen${showRecipe ? ` · ${meal.name}` : ''}`}
    </Button>
    <div id={panelId} hidden={!expected}>
      {expected && <>
        <FormField type="search" label="Vorrat und TK durchsuchen" value={query} disabled={saving}
          placeholder="z. B. TK Erbsen" onChange={event => setQuery(event.target.value)}/>
        {results.length === 0 && <small role="status">Keine Produkte gefunden.</small>}
        <FormField as="select" label="Vorratsprodukt" value={selectable ? stockId : ''} disabled={saving || !results.length}
          hint="Ändert nur diese Rezeptzutat, nicht die Vorratsmenge."
          onChange={event => setStockId(event.target.value)}>
          <option value="">Produkt auswählen</option>
          {searchGroups.map(group => {
            const matches = results.filter(option => option.group === group);
            return matches.length > 0 && <optgroup key={group} label={group}>
              {matches.map(({ item, label }) => <option key={item.id} value={item.id}>
                {[item.name, label, item.packSize && item.packUnit ? `${item.packSize} ${item.packUnit}` : ''].filter(Boolean).join(' · ')}
              </option>)}
            </optgroup>;
          })}
        </FormField>
        <div className="dashboard-recipe-stock-actions">
          <Button onClick={save} pending={saving} disabled={!selectable}>Zuordnung speichern</Button>
          <Button variant="secondary" disabled={saving} onClick={() => close(true)}>Abbrechen</Button>
        </div>
      </>}
    </div>
  </div>;
}
