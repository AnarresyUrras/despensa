import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { freezerQuantity, useFreezerLocale } from './freezerLocale.js';
import { SlidersHorizontal } from 'lucide-react';
import { MEAL_CATS } from '../../constants/mealPlanning.js';
import { AGE_COLOR } from '../../components/ui/presentation.js';
import { freezerStockPackageCount } from './freezerStockPresentation.js';

export function FreezerInventoryFilters({ meals, stock = [], layouts, searchControl, mealStatus, setMealStatus,
  mealCat, setMealCat, mealSort, setMealSort, location, setLocation }) {
  const { t, formats } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  const active = Number(Boolean(mealCat)) + Number(location !== 'all');
  const categories = MEAL_CATS.filter(category => category === mealCat || meals.some(meal => meal.category === category));
  return <section className="freezer-inventory-filters" aria-label={t('freezer.filter.label')}>
    <div className="list-head freezer-filter-search">
      <h2>{t('freezer.filter.stockCount', { count: quantity(meals.length + stock.length) })}</h2>
      {searchControl}
    </div>
    <div className="freezer-status-filter" role="group" aria-label={t('freezer.filter.status')}>
      {[
        ['all', t('freezer.filter.all')], ['in', t('freezer.filter.inStock')], ['empty', t('freezer.filter.emptyCount', { count: quantity(meals.filter(meal => meal.portions <= 0).length + stock.filter(item => freezerStockPackageCount(item) <= 0).length) })]
      ].map(([value, label]) => <button key={value} type="button" className="secondary"
        aria-pressed={mealStatus === value} onClick={() => setMealStatus(value)}>{label}</button>)}
    </div>
    <details className="freezer-filter-options">
      <summary title={t('freezer.filter.sortAndFilter')}><SlidersHorizontal size={18} aria-hidden="true"/>
        <span className="freezer-filter-label">{active > 0 ? t('freezer.filter.sortAndFilterActive', { count: quantity(active) }) : t('freezer.filter.sortAndFilter')}</span>
        {active > 0 && <span className="freezer-filter-count" aria-hidden="true">{quantity(active)}</span>}
      </summary>
      <div className="freezer-filter-fields">
        <label>{t('freezer.filter.location')}
          <select value={location} onChange={event => setLocation(event.target.value)}>
            <option value="all">{t('freezer.filter.allLocations')}</option>
            {alphabetical(layouts, formats.locale).map(layout => <option key={layout.id} value={`freezer:${layout.id}`}>{layout.name}</option>)}
            <option value="unassigned">{t('freezer.location.unassigned')}</option>
            <option value="empty">{t('freezer.filter.emptyMeals')}</option>
          </select>
        </label>
        <label>{t('freezer.filter.category')}
          <select value={mealCat} onChange={event => setMealCat(event.target.value)}>
            <option value="">{t('freezer.filter.allCategories')}</option>
            {alphabeticalLabels(categories, formats.locale).map(category => <option key={category} value={category}>{category}</option>)}
          </select>
        </label>
        <label>{t('freezer.filter.sort')}
          <select value={mealSort} onChange={event => setMealSort(event.target.value)}>
            <option value="age">{t('freezer.filter.olderFirst')}</option>
            <option value="name">{t('freezer.filter.nameSort')}</option>
            <option value="cat">{t('freezer.filter.categorySort')}</option>
          </select>
        </label>
      </div>
      {active > 0 && <button type="button" className="secondary freezer-reset-filters"
        onClick={() => { setLocation('all'); setMealCat(''); }}>{t('freezer.filter.reset')}</button>}
      <p className="muted freezer-age-legend">
        <span style={{ color: AGE_COLOR.new }}>●</span> {t('freezer.age.underThree')} ·{' '}
        <span style={{ color: AGE_COLOR.mid }}>●</span> {t('freezer.age.overThree')} ·{' '}
        <span style={{ color: AGE_COLOR.old }}>●</span> {t('freezer.age.overSix')}
      </p>
    </details>
  </section>;
}
