import { SlidersHorizontal } from 'lucide-react';
import { MEAL_CATS } from '../../constants/mealPlanning.js';
import { AGE_COLOR } from '../../components/ui/presentation.js';
import { freezerStockPackageCount } from './freezerStockPresentation.js';

export function FreezerInventoryFilters({ meals, stock = [], layouts, searchControl, mealStatus, setMealStatus,
  mealCat, setMealCat, mealSort, setMealSort, location, setLocation }) {
  const active = Number(Boolean(mealCat)) + Number(location !== 'all');
  const categories = MEAL_CATS.filter(category => category === mealCat || meals.some(meal => meal.category === category));
  return <section className="freezer-inventory-filters" aria-label="Bestand filtern">
    <div className="list-head freezer-filter-search">
      <h2>Bestand ({meals.length + stock.length})</h2>
      {searchControl}
    </div>
    <div className="freezer-status-filter" role="group" aria-label="Bestandsstatus">
      {[
        ['all', 'Alle'], ['in', 'Vorrätig'], ['empty', `Leer (${meals.filter(meal => meal.portions <= 0).length + stock.filter(item => freezerStockPackageCount(item) <= 0).length})`]
      ].map(([value, label]) => <button key={value} type="button" className="secondary"
        aria-pressed={mealStatus === value} onClick={() => setMealStatus(value)}>{label}</button>)}
    </div>
    <details className="freezer-filter-options">
      <summary title="Filter und Sortierung"><SlidersHorizontal size={18} aria-hidden="true"/>
        <span className="freezer-filter-label">Filter und Sortierung{active > 0 ? ` (${active})` : ''}</span>
        {active > 0 && <span className="freezer-filter-count" aria-hidden="true">{active}</span>}
      </summary>
      <div className="freezer-filter-fields">
        <label>Lagerort filtern
          <select value={location} onChange={event => setLocation(event.target.value)}>
            <option value="all">Alle Lagerorte</option>
            {layouts.map(layout => <option key={layout.id} value={`freezer:${layout.id}`}>{layout.name}</option>)}
            <option value="unassigned">Nicht zugeordnet</option>
            <option value="empty">Leere Gerichte</option>
          </select>
        </label>
        <label>Kategorie filtern
          <select value={mealCat} onChange={event => setMealCat(event.target.value)}>
            <option value="">Alle Kategorien</option>
            {categories.map(category => <option key={category} value={category}>{category}</option>)}
          </select>
        </label>
        <label>Sortierung
          <select value={mealSort} onChange={event => setMealSort(event.target.value)}>
            <option value="age">Älteste zuerst</option>
            <option value="name">Name A–Z</option>
            <option value="cat">Nach Kategorie</option>
          </select>
        </label>
      </div>
      {active > 0 && <button type="button" className="secondary freezer-reset-filters"
        onClick={() => { setLocation('all'); setMealCat(''); }}>Lagerort und Kategorie zurücksetzen</button>}
      <p className="muted freezer-age-legend">
        <span style={{ color: AGE_COLOR.new }}>●</span> unter 3 Monate ·{' '}
        <span style={{ color: AGE_COLOR.mid }}>●</span> über 3 Monate ·{' '}
        <span style={{ color: AGE_COLOR.old }}>●</span> über 6 Monate
      </p>
    </details>
  </section>;
}
