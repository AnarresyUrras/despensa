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
  const metadata = ['Zutat', freezerStockAmount(product), boxName].filter(Boolean).join(' · ');
  return <div className="meal-card freezer-compact-meal freezer-compact-stock">
    <div className="freezer-compact-name">
      <Package size={16} className="freezer-compact-placeholder" aria-hidden="true"/>
      <b className="plan-name">{product.name}</b>
    </div>
    <small className="freezer-compact-sizes">{metadata}</small>
    {freezerStockPackageCount(product) === 0 && <small className="freezer-empty-label">Leer</small>}
  </div>;
}

function InventoryColumn({ column, isEditing, renderMeal, revealMatches }) {
  const entries = column.entries.filter(entry => !isEditing(entry.meal.id));
  const empty = !columnHasItems(column);
  return <section className="freezer-inventory-column" data-empty={empty} aria-label={column.name}>
    <details open={(revealMatches && !empty) || column.stock.length > 0}>
      <summary className="freezer-inventory-level-heading">
        <h3>{column.name}</h3>
        <p className="freezer-inventory-count">{empty && <span className="freezer-level-empty-label">leer</span>}
          <span className={empty ? 'freezer-empty-count' : undefined}>{column.portions} Portionen</span>{column.stock.length > 0 && ` · ${freezerStockCountLabel(column.stock.length)}`}</p>
        <ChevronDown size={16} aria-hidden="true"/>
      </summary>
      {empty ? <div className="freezer-level-placeholder"><Package size={18} aria-hidden="true"/><span>Keine Gerichte</span></div> :
        <div className="freezer-level-meals">
          {entries.map(entry => <Fragment key={entry.meal.id}>{renderMeal(entry, column.id)}</Fragment>)}
          {column.stock.map(entry => <FrozenIngredientCard key={entry.product.id} {...entry}/>)}
        </div>}
    </details>
  </section>;
}

function FreezerSection({ freezer, mobile, isEditing, renderMeal, revealKey, revealMatches }) {
  const occupiedCount = freezer.columns.filter(columnHasItems).length;
  return <section className="card freezer-inventory-section" data-empty={occupiedCount === 0}
    style={{ '--freezer-column-count': freezer.columns.length }} aria-label={freezer.name}>
    <details key={revealKey} open={revealMatches || freezer.stockCount > 0}>
      <summary className="freezer-inventory-heading">
        <Snowflake size={20} aria-hidden="true"/>
        <div>
          <h2>{freezer.name}</h2>
          <p>{freezer.compartmentCount} Boxen · {freezer.portions} Portionen{freezer.stockCount > 0 && ` · ${freezerStockCountLabel(freezer.stockCount)}`}</p>
          {freezer.preferred && <small className="muted">Bevorzugter Gefrierschrank</small>}
        </div>
        <ChevronDown size={18} className="freezer-section-chevron" aria-hidden="true"/>
      </summary>
      <div className="freezer-inventory-columns" data-single-occupied={occupiedCount === 1}
        role="group" aria-label={`Bestand – ${freezer.name}`} tabIndex={mobile ? 0 : undefined}>
        {freezer.columns.map(column => <InventoryColumn key={column.id} column={column}
          isEditing={isEditing} renderMeal={renderMeal} revealMatches={revealMatches}/>)}
      </div>
    </details>
  </section>;
}

function LooseSection({ column, revealMatches, isEditing, renderMeal, revealKey }) {
  const empty = column.id === 'empty';
  return <section className="card freezer-inventory-section freezer-inventory-loose" data-kind={column.id} aria-label={column.name}>
    <details key={revealKey} open={revealMatches || column.stock.length > 0}>
      <summary className="freezer-inventory-heading">
        {empty ? <CookingPot size={20} aria-hidden="true"/> : <Package size={20} aria-hidden="true"/>}
        <div>
          <h2>{column.name}</h2>
          {empty ? <span className="freezer-empty-recipe-count" aria-label={`${column.entries.length} leere Gerichte`}>{column.entries.length}</span> :
            <p>{column.portions} Portionen{column.stock.length > 0 && ` · ${freezerStockCountLabel(column.stock.length)}`}</p>}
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
    {!hasEntries && <p className="muted freezer-no-matches">Keine passenden Gerichte.</p>}
  </div>;
}
