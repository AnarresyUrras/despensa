import { freezerQuantity, useFreezerLocale } from './freezerLocale.js';
import { Fragment, useSyncExternalStore } from 'react';
import { ChevronDown, CookingPot, Package, Snowflake } from 'lucide-react';
import { filterFreezerInventory, projectFreezerInventory } from './freezerInventoryProjection.js';
import { freezerStockAmount, freezerStockCountLabel, freezerStockPackageCount } from './freezerStockPresentation.js';

const mobileQuery = '(max-width: 767px)';
function isMobileInventory() {
  return globalThis.matchMedia?.(mobileQuery).matches ?? false;
}
function subscribeMobileInventory(notify) {
  const query = globalThis.matchMedia?.(mobileQuery);
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
}
const desktopSnapshot = () => false;

const columnHasItems = column => column.entries.length > 0 || column.stock.length > 0;

function FrozenIngredientCard({ product, boxName }) {
  const local = useFreezerLocale();
  const { t } = local;
  const metadata = [t('freezer.item.ingredient'), freezerStockAmount(product, local), boxName].filter(Boolean).join(' · ');
  return <div className="meal-card freezer-compact-meal freezer-compact-stock">
    <div className="freezer-compact-name">
      <Package size={16} className="freezer-compact-placeholder" aria-hidden="true"/>
      <b className="plan-name">{product.name}</b>
    </div>
    <small className="freezer-compact-sizes">{metadata}</small>
    {freezerStockPackageCount(product) === 0 && <small className="freezer-empty-label">{t('freezer.item.empty')}</small>}
  </div>;
}

function InventoryColumn({ column, name, isEditing, renderMeal, revealMatches }) {
  const local = useFreezerLocale();
  const { t, formats } = local;
  const entries = column.entries.filter(entry => !isEditing(entry.meal.id));
  const empty = !columnHasItems(column);
  return <section className="freezer-inventory-column" data-empty={empty} aria-label={name}>
    <details open={(revealMatches && !empty) || column.stock.length > 0}>
      <summary className="freezer-inventory-level-heading">
        <h3>{name}</h3>
        <p className="freezer-inventory-count">{empty && <span className="freezer-level-empty-label">{t('freezer.item.emptyLowercase')}</span>}
          <span className={empty ? 'freezer-empty-count' : undefined}>{t('freezer.item.portionCount', { count: freezerQuantity(formats, column.portions) })}</span>{column.stock.length > 0 && ` · ${freezerStockCountLabel(column.stock.length, local)}`}</p>
        <ChevronDown size={16} aria-hidden="true"/>
      </summary>
      {empty ? <div className="freezer-level-placeholder"><Package size={18} aria-hidden="true"/><span>{t('freezer.item.noMeals')}</span></div> :
        <div className="freezer-level-meals">
          {entries.map(entry => <Fragment key={entry.meal.id}>{renderMeal(entry, column.id)}</Fragment>)}
          {column.stock.map(entry => <FrozenIngredientCard key={entry.product.id} {...entry}/>)}
        </div>}
    </details>
  </section>;
}

function FreezerSection({ freezer, mobile, isEditing, renderMeal, revealKey, revealMatches }) {
  const local = useFreezerLocale();
  const { t, formats } = local;
  const axisKey = freezer.axis === 'row' ? 'freezer.layout.rowNumber' : freezer.axis === 'column' ? 'freezer.layout.columnNumber' : 'freezer.layout.levelNumber';
  const occupiedCount = freezer.columns.filter(columnHasItems).length;
  return <section className="card freezer-inventory-section" data-empty={occupiedCount === 0}
    style={{ '--freezer-column-count': freezer.columns.length }} aria-label={freezer.name}>
    <details key={revealKey} open={revealMatches || freezer.stockCount > 0}>
      <summary className="freezer-inventory-heading">
        <Snowflake size={20} aria-hidden="true"/>
        <div>
          <h2>{freezer.name}</h2>
          <p>{t('freezer.layout.summary', { boxes: freezerQuantity(formats, freezer.compartmentCount), portions: freezerQuantity(formats, freezer.portions) })}{freezer.stockCount > 0 && ` · ${freezerStockCountLabel(freezer.stockCount, local)}`}</p>
          {freezer.preferred && <small className="muted">{t('freezer.layout.preferred')}</small>}
        </div>
        <ChevronDown size={18} className="freezer-section-chevron" aria-hidden="true"/>
      </summary>
      <div className="freezer-inventory-columns" data-single-occupied={occupiedCount === 1}
        role="group" aria-label={t('freezer.layout.stockNamed', { name: freezer.name })} tabIndex={mobile ? 0 : undefined}>
        {freezer.columns.map((column, index) => <InventoryColumn key={column.id} column={column}
          name={t(axisKey, { index: freezerQuantity(formats, index + 1) })}
          isEditing={isEditing} renderMeal={renderMeal} revealMatches={revealMatches}/>)}
      </div>
    </details>
  </section>;
}

function LooseSection({ column, revealMatches, isEditing, renderMeal, revealKey }) {
  const local = useFreezerLocale();
  const { t, formats } = local;
  const empty = column.id === 'empty';
  const name = t(empty ? 'freezer.filter.emptyMeals' : 'freezer.location.unassigned');
  return <section className="card freezer-inventory-section freezer-inventory-loose" data-kind={column.id} aria-label={name}>
    <details key={revealKey} open={revealMatches || column.stock.length > 0}>
      <summary className="freezer-inventory-heading">
        {empty ? <CookingPot size={20} aria-hidden="true"/> : <Package size={20} aria-hidden="true"/>}
        <div>
          <h2>{name}</h2>
          {empty ? <span className="freezer-empty-recipe-count" aria-label={t('freezer.item.emptyCount', { count: freezerQuantity(formats, column.entries.length) })}>{freezerQuantity(formats, column.entries.length)}</span> :
            <p>{t('freezer.item.portionCount', { count: freezerQuantity(formats, column.portions) })}{column.stock.length > 0 && ` · ${freezerStockCountLabel(column.stock.length, local)}`}</p>}
        </div>
        <ChevronDown size={18} className="freezer-section-chevron" aria-hidden="true"/>
      </summary>
      <div className="freezer-inventory-loose-grid">
        {column.entries.filter(entry => !isEditing(entry.meal.id)).map(entry =>
          <Fragment key={entry.meal.id}>{renderMeal(entry, column.id)}</Fragment>)}
        {column.stock.map(entry => <FrozenIngredientCard key={entry.product.id} {...entry}/>)}
      </div>
    </details>
  </section>;
}

// A recipe may appear in several physical columns; an edit form must not.
// Keep the editor outside the projection and always pass the original record.
export function FreezerInventoryBoard({ layouts, meals, stock = [], isEditing, renderMeal, location = 'all', revealMatches = false, filterKey = 'all' }) {
  const { t } = useFreezerLocale();
  const mobile = useSyncExternalStore(subscribeMobileInventory, isMobileInventory, desktopSnapshot);
  const { freezers, loose } = filterFreezerInventory(projectFreezerInventory(layouts, meals, stock), location);
  // Reopen groups when the actual filter changes, even when every meal still
  // matches. Quantity updates do not reset manually folded groups.
  const revealKey = filterKey;
  const hasEntries = freezers.some(freezer => freezer.columns.some(columnHasItems)) || loose.length > 0;
  return <div className="meal-grid freezer-inventory-board" data-has-both={freezers.length > 0 && loose.length > 0}>
    {meals.filter(meal => isEditing(meal.id)).map(meal => <Fragment key={meal.id}>
      {renderMeal({ meal }, 'editing')}
    </Fragment>)}
    {freezers.length > 0 && <div className="freezer-inventory-primary">
      {freezers.map(freezer => <FreezerSection key={freezer.id} freezer={freezer} mobile={mobile} revealKey={revealKey}
        isEditing={isEditing} renderMeal={renderMeal} revealMatches={revealMatches}/>)}
    </div>}
    {loose.length > 0 && <div className="freezer-inventory-secondary">
      {loose.map(column => <LooseSection key={column.id} column={column} revealKey={revealKey} revealMatches={revealMatches}
        isEditing={isEditing} renderMeal={renderMeal}/>)}
    </div>}
    {!hasEntries && <p role="status" className="muted freezer-no-matches">{t('freezer.item.emptyFilter')}</p>}
  </div>;
}
