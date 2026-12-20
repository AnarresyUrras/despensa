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
const initialResultsPerGroup = 4;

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
  const [showAll, setShowAll] = useState(false);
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
  const groups = searchGroups.map(group => {
    const matches = results.filter(option => option.group === group);
    const initial = matches.slice(0, initialResultsPerGroup);
    const selected = matches.find(option => option.item.id === stockId);
    // Keep an existing visible selection available when collapsing a long list.
    if (selected && !initial.includes(selected)) initial[initial.length - 1] = selected;
    return { group, matches, initial };
  }).filter(({ matches }) => matches.length > 0);
  const moreCount = groups.reduce((total, { matches, initial }) => total + matches.length - initial.length, 0);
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
        setShowAll(false);
        setStockId(ingredient.stockId || '');
        setExpected(structuredClone(meal.recipeIngredients));
      }}>
      <Search size={compact ? 19 : 15} aria-hidden="true"/>
      {!compact && `Vorrat zuordnen${showRecipe ? ` · ${meal.name}` : ''}`}
    </Button>
    <div id={panelId} hidden={!expected}>
      {expected && <>
        <FormField type="search" label="Vorrat und TK durchsuchen" value={query} disabled={saving}
          placeholder="z. B. TK Erbsen" onChange={event => {
            setQuery(event.target.value);
            setShowAll(false);
          }}/>
        <small className="recipe-stock-hint" role="status">{results.length === 0
          ? 'Keine Produkte gefunden.'
          : `${results.length} Treffer`}</small>
        {results.length > 0 && <>
          <fieldset id={`${panelId}-results`} className="recipe-stock-results" aria-label="Passende Produkte" disabled={saving}>
            {groups.map(({ group, matches, initial }) => (
              <div className="recipe-stock-group" key={group} role="group" aria-label={group}>
                <span aria-hidden="true" className="recipe-stock-group-title">{group}</span>
                <ul role="list">
                  {(showAll ? matches : initial).map(({ item, label }) => (
                    <li key={item.id}>
                      <label className="recipe-stock-hit" data-selected={stockId === item.id}>
                        <input type="radio" name={`${panelId}-stock`} value={item.id}
                          checked={stockId === item.id} onChange={() => setStockId(item.id)}/>
                        <span className="recipe-stock-hit-text">
                          <strong>{item.name}</strong>
                          <small>{[label, item.packSize && item.packUnit ? `${item.packSize} ${item.packUnit}` : ''].filter(Boolean).join(' · ')}</small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </fieldset>
          {moreCount > 0 && <Button variant="ghost" className="recipe-stock-more"
            aria-controls={`${panelId}-results`} aria-expanded={showAll} disabled={saving}
            onClick={() => setShowAll(previous => !previous)}>
            {showAll ? 'Weniger Treffer anzeigen' : `Weitere Treffer anzeigen (${moreCount})`}
          </Button>}
          <small className="recipe-stock-hint">Ändert nur diese Rezeptzutat, nicht die Vorratsmenge.</small>
        </>}
        <div className="dashboard-recipe-stock-actions">
          <Button onClick={save} pending={saving} disabled={!selectable}>Zuordnung speichern</Button>
          <Button variant="secondary" disabled={saving} onClick={() => close(true)}>Abbrechen</Button>
        </div>
      </>}
    </div>
  </div>;
}
