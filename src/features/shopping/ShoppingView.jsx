import { alphabetical } from '../../utils/alphabetical.js';
import { useShoppingRecommendations } from './useShoppingRecommendations.js';
import { ShoppingOptimizer, ShoppingRecommendationNote } from './ShoppingOptimizer.jsx';
import { ShoppingForecast } from './ShoppingForecast.jsx';
import { visibleShoppingRecommendation, shoppingRecommendationSourceCurrent } from '../../domain/shoppingOptimizer.js';
import { isNormalizedRestockItem, normalizedRestockTarget, normalizedRestockUnit } from '../../domain/normalizedRestockShopping.js';
import { clearableShoppingBatch, isClearableShoppingItem } from '../../domain/normalizedShoppingCleanup.js';
import { isRemovableRecipeShortage } from '../../domain/normalizedManualShoppingEdit.js';
import { isManualShoppingCheckable } from '../../domain/normalizedManualShoppingCheck.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { canConfirmNormalizedRecipePurchase } from '../../domain/normalizedRecipePurchase.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { Plus, Trash2, Check, Minus, Search, X, Sparkles, EyeOff, Undo2, ChevronDown } from 'lucide-react';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { isShoppingCompleted } from './shoppingRequirements.js';
import { ShoppingProgress } from './ShoppingProgress.jsx';
import { ShoppingReceiptEntry } from './ShoppingReceiptEntry.jsx';
import { ShoppingRowMenu } from './ShoppingRowMenu.jsx';
import { ReviewedPurchaseForm } from './ReviewedPurchaseForm.jsx';
import { canReviewShoppingPurchase } from '../../domain/reviewedShoppingPurchase.js';
import { shoppingFields } from './formFields.js';
import { shoppingNumber } from './shoppingPresentation.js';
import { canHideShoppingSuggestion } from '../../domain/normalizedShoppingVisibility.js';
import './shopping.css';

export function ShoppingView({
  items, shoppingName, setShoppingName, mutationBusy, addShopping, doneCount,
  clearDone, isEditing, cancelEdit, saveShopping, toggleShopping,
  changeQty, startEdit, deleteItem, dismissedItems = [], restoreItem,
  onScanReceipt, receiptDisabled, physicalShortages = [], stock = [], locations = [], purchaseData,
  registerReviewedShoppingPurchase, reviewDisabled = false, optimizerContext, forecastData, forecastContext, forecastItems, forecastPurchases, onNavigateSpending,
  t: translator, formats: formatters
}) {
  const { t, formats } = useAppLocale(translator, formatters);
  const [query, setQuery] = useState('');
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const completedDisclosure = useRef(null);
  const normalized = purchaseData?.storageVersion === 2;
  const recommendationRead = useShoppingRecommendations(optimizerContext);

  const canReviewPurchase = normalized
    ? item => canConfirmNormalizedRecipePurchase(item) || isNormalizedRestockItem(item) : canReviewShoppingPurchase;
  const v2Checkable = purchaseData?.storageVersion === 2
    ? new Set((purchaseData.shopping ?? []).filter(item => isManualShoppingCheckable(item) || isRemovableRecipeShortage(item)).map(item => item.id)) : null;
  const v2RecipeShortages = new Set(purchaseData?.storageVersion === 2
    ? (purchaseData.shopping ?? []).filter(isRemovableRecipeShortage).map(item => item.id) : []);
  const [reviewItem, setReviewItem] = useState(null);
  const searchRef = useRef(null);
  const searchTerm = query.trim().toLocaleLowerCase('de-DE');
  // An active editor stays mounted, even if its original name does not match.
  const visibleItems = searchTerm ? items.filter(item =>
    isEditing(item.id) || item.name.toLocaleLowerCase('de-DE').includes(searchTerm)
  ) : items;
  const openItems = alphabetical(visibleItems.filter(item => !isShoppingCompleted(item)), formats.locale);
  const completedItems = alphabetical(visibleItems.filter(isShoppingCompleted), formats.locale);
  // Search results and active editors must never disappear into a collapsed group.
  const forceCompletedOpen = Boolean(searchTerm) || completedItems.some(item => isEditing(item.id));
  const completedVisible = completedExpanded || forceCompletedOpen;
  const clearableCount = v2Checkable === null ? doneCount : clearableShoppingBatch(purchaseData.shopping ?? []).length;
  const hasProtectedCompletions = v2Checkable !== null && completedItems.length >
    (purchaseData.shopping ?? []).filter(isClearableShoppingItem).length;
  const focusedToggle = useRef(null);

  // Keep the focused checkbox usable when its keyed row moves between groups.
  useLayoutEffect(() => {
    const pending = focusedToggle.current;
    if (!pending) return;
    const item = items.find(entry => entry.id === pending.id);
    const active = document.activeElement;
    if (!item || (active !== document.body && active !== pending.element)) {
      focusedToggle.current = null;
      return;
    }
    if (isShoppingCompleted(item) !== pending.completed) {
      if (mutationBusy && pending.element.matches(':disabled')) return;
      if (isShoppingCompleted(item) && !completedVisible) {
        // A collapsed group removes the completed control from the tab order.
        // Continue at the next visible pending item (or the disclosure) without scrolling.
        const next = pending.neighbours.find(element => element.isConnected && !element.disabled && !element.closest('[hidden]'));
        (next ?? completedDisclosure.current)?.focus({ preventScroll: true });
      } else if (active === document.body && pending.element.isConnected && !pending.element.matches(':disabled')) {
        // Restoring keyboard focus must not scroll to the distant completion group.
        pending.element.focus({ preventScroll: true });
      }
      focusedToggle.current = null;
    } else if (!mutationBusy) {
      focusedToggle.current = null;
    }
  }, [items, mutationBusy, completedVisible]);

  // One flat keyed sibling list preserves row identity across completion changes.
  function renderRow(x) {
    const completed = isShoppingCompleted(x);
    const restock = normalized && isNormalizedRestockItem(x);
    const restockReady = restock && Boolean(normalizedRestockTarget(purchaseData, x));
    const purchaseUnavailable = restock ? !restockReady : Boolean(x.stockId && x.purchaseReady === false);
    const checkRestricted = v2Checkable !== null && !v2Checkable.has(x.id) && !restockReady;
    const measured = !restock && /^(g|kg|ml|l|stk\.?|stück)$/iu.test(x.unit) && x.qty > 0;
    const unit = /^stk\.?$|^stück$/iu.test(x.unit) ? t('shopping.row.pieces') : x.unit;
    const isRecipeShortage = v2RecipeShortages.has(x.id);
    const expected = purchaseData?.shopping?.find(item => item.id === x.id);
    const recommendation = visibleShoppingRecommendation(x, expected, recommendationRead.plans?.get(x.id));
    const canAdjustQuantity = !restock && !x.auto && !completed && !checkRestricted && !isRecipeShortage;
    const unitLabel = restock ? t('spending.unit.' + normalizedRestockUnit(x.unit)) : x.unit;
    if (isEditing(x.id)) {
      return (
        <EditForm
          key={'item:' + x.id}
          fields={shoppingFields(t)}
          t={t}
          initial={x}
          busy={mutationBusy}
          onCancel={cancelEdit}
          onSave={f => saveShopping(x.id, f)}
        />
      );
    }

    return (
      <div
        className={'item-row card shopping-row' + (completed ? ' completed' : '') + (canAdjustQuantity ? ' shopping-row--manual-open' : '')}
        key={'item:' + x.id}
        hidden={completed && !completedVisible}
      >
        <button
          type="button"
          className="check"
          aria-label={completed ? t('shopping.row.uncheck', { name: x.name }) : t('shopping.row.check', { name: x.name })}
          aria-pressed={completed}
          title={checkRestricted ? t('shopping.row.checkManualOnly') : undefined}
          disabled={mutationBusy || checkRestricted || (restock && reviewDisabled) || (x.done && !!x.stockId)}
          onClick={event => {
            const element = event.currentTarget;
            const openButtons = [...element.closest('.shopping-list-groups').querySelectorAll('.shopping-row:not(.completed) .check')];
            const index = openButtons.indexOf(element);
            focusedToggle.current = document.activeElement === element
              ? { id: x.id, completed, element, neighbours: index < 0 ? [] : [...openButtons.slice(index + 1), ...openButtons.slice(0, index).reverse()] }
              : null;
            toggleShopping(x.id);
          }}
        >
          {completed ? <Check size={19} aria-hidden="true"/> : null}
        </button>

        <div className="item-main">
          <div>
            <b>{measured ? [shoppingNumber(formats, x.qty), unit, x.name].join(' ')
              : !canAdjustQuantity && x.qty > 1 ? t('shopping.row.quantityName', { count: shoppingNumber(formats, x.qty), name: x.name }) : x.name}</b>
            <small className="shopping-row-meta">
              <span>{x.done && x.stockId ? t('shopping.row.bought') : completed ? t(isRecipeShortage ? 'shopping.row.inCart' : 'shopping.row.checked') : t('shopping.row.open')}</span>
              {unitLabel && !measured && <span className="shopping-unit">{unitLabel}</span>}
              <span className={'shopping-origin' + (x.auto ? ' shopping-origin--automatic' : '')}>
                {x.auto && <Sparkles size={14} aria-hidden="true"/>}
                {x.auto ? t('shopping.row.automatic') : t(isRecipeShortage ? 'shopping.row.fromRecipe' : 'shopping.row.manual')}
              </span>
            </small>
            {recommendation && <ShoppingRecommendationNote plan={recommendation} t={t} formats={formats}
              disabled={mutationBusy || reviewDisabled || !recommendationRead.ready}
              sourceCurrent={shoppingRecommendationSourceCurrent(recommendation, optimizerContext?.confirmedData, optimizerContext?.voidsReady ? optimizerContext.voided : null)}
              onRemove={() => optimizerContext?.onApply?.({ entries: [{ id: x.id, expected, expectedPlan: recommendation, plan: null }] },
                recommendationRead.refresh)}/>}
            {x.recipeLink && <small>{x.recipeLink.recipeName} · {t(x.recipeLink.sourceId.startsWith('cook:') ? 'shopping.row.linkedCooking' : 'shopping.row.linkedRecommendation', {count:x.recipeLink.targetServings ?? '–'})}</small>}
             {x.auto && x.note && <span className="shopping-reason">{x.note}</span>}
            {x.id.startsWith('offer-shopping:') && x.note && <span className="shopping-reason">{t('promotions.shoppingRetailer',{shop:x.note})}</span>}
            {completed && ((x.stockId && !x.done) || (registerReviewedShoppingPurchase && canReviewPurchase(x))) && (
              <small className="shopping-confirmation-hint">{t('shopping.row.notConfirmed')}</small>
            )}
          </div>
        </div>

        {canAdjustQuantity && (
          <div className="actions shopping-row-actions" role="group" aria-label={t('shopping.row.quantity', { name: x.name })}>
            <button type="button" title={t('shopping.row.decrementShort')} aria-label={t('shopping.row.decrement', { name: x.name })} disabled={mutationBusy || Number(x.qty) <= 1} onClick={() => changeQty(x.id, -1)}>
              <Minus size={16}/>
            </button>
            <span className="shopping-row-quantity">{shoppingNumber(formats, x.qty)}</span>
            <button type="button" title={t('shopping.row.incrementShort')} aria-label={t('shopping.row.increment', { name: x.name })} disabled={mutationBusy} onClick={() => changeQty(x.id, 1)}>
              <Plus size={16}/>
            </button>
          </div>
        )}

        {registerReviewedShoppingPurchase && canReviewPurchase(x) && (
          <button type="button" className="secondary shopping-row-purchase" disabled={mutationBusy || reviewDisabled || !!reviewItem || purchaseUnavailable}
            title={purchaseUnavailable ? t('shopping.row.checkStock') : undefined}
            onClick={() => setReviewItem(x)}>{t('shopping.row.register')}</button>
        )}

        <ShoppingRowMenu
          item={x} t={t} canEdit={canAdjustQuantity} canRemove={!restock && (!checkRestricted || isRecipeShortage || canHideShoppingSuggestion(x))}
          labelAsHide={checkRestricted && canHideShoppingSuggestion(x)} disabled={mutationBusy}
          onEdit={() => startEdit(x.id)} onRemove={() => deleteItem(x.id)}
        />
      </div>
    );
  }

  return (
    <>
      <div className="page-title shopping-page-title">
        <div>
          <p className="eyebrow">{t('shopping.header.eyebrow')}</p>
          <h1>{t('shopping.header.title')}</h1>
          <p>
            {t('shopping.header.description')}
          </p>
        </div>
      </div>

      <div className="shopping-page">
        <ShoppingReceiptEntry t={t} pdfAvailable={normalized} disabled={mutationBusy || receiptDisabled || !!reviewItem} onScanReceipt={onScanReceipt}/>
        {reviewItem && <ReviewedPurchaseForm key={reviewItem.id} item={reviewItem} stock={stock} locations={locations}
          purchaseData={purchaseData} t={t} formats={formats} disabled={reviewDisabled || mutationBusy} onCancel={() => setReviewItem(null)}
          onConfirm={(payload, operationId) => registerReviewedShoppingPurchase(payload, operationId, () => setReviewItem(null))}/>}
        {physicalShortages.length > 0 && (
          <section className="card shopping-shortages" aria-label={t('shopping.shortages.heading')}>
            <h2 className="shopping-group-heading">{t('shopping.shortages.heading')}</h2>
            <p className="muted">{t('shopping.shortages.description')}</p>
            <ul>
              {physicalShortages.map(item => (
                <li key={JSON.stringify([item.name, item.unit])}>
                  <b>{item.name}</b> <span>{t('shopping.shortages.amount', { count: shoppingNumber(formats, item.qty), unit: item.unit || '' })}</span>
                  <small className="shopping-reason">{t('shopping.shortages.recipe', { name: item.recipes.join(', ') })}</small>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="shopping-layout">
          <ShoppingProgress totalCount={items.length} doneCount={doneCount} t={t} formats={formats}/>
          <form className="shopping-add shopping-add-panel" onSubmit={addShopping}>
            <label className="shopping-input-label">
              <span className="shopping-field-caption">{t('shopping.add.label')}</span>
              <input
                placeholder={t('shopping.add.placeholder')}
                value={shoppingName}
                disabled={mutationBusy}
                onChange={e => setShoppingName(e.target.value)}
              />
            </label>

            <button
              type="submit"
              className="primary"
              disabled={mutationBusy}
            >
              <Plus size={17} aria-hidden="true"/>
              <span className="shopping-add-button-label">{mutationBusy ? t('shopping.add.saving') : t('shopping.add.submit')}</span>
            </button>
          </form>
          <div className="shopping-list-panel">
            {normalized && (forecastContext || optimizerContext) && <details className="shopping-plan">
              <summary>{t('shopping.plan.heading')}</summary>
              {forecastContext && <ShoppingForecast key={forecastContext.userId + ":" + forecastContext.householdId + ":" + forecastContext.enabled} data={forecastData} items={forecastItems}
                context={forecastContext} purchases={forecastPurchases} onNavigate={onNavigateSpending} t={t} formats={formats}/>}
              {optimizerContext && <ShoppingOptimizer data={purchaseData} items={items}
                context={optimizerContext} recommendationRead={recommendationRead}
                disabled={mutationBusy || reviewDisabled || !!reviewItem} t={t} formats={formats}/>}
            </details>}
            <div className="shopping-search-panel">
              <label className="shopping-input-label">
                <span className="shopping-field-caption">{t('shopping.search.label')}</span>
                <span className="shopping-search-field">
                  <Search size={18} aria-hidden="true"/>
                  <input ref={searchRef} type="search" placeholder={t('shopping.search.placeholder')}
                    value={query} onChange={event => setQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape' && query) {
                        event.preventDefault();
                        setQuery('');
                      }
                    }}/>
                </span>
              </label>
              {query && <button type="button" className="secondary shopping-search-clear"
                aria-label={t('shopping.search.reset')} onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}><X size={18} aria-hidden="true"/></button>}
              {searchTerm && <p className="shopping-search-summary" role="status">
                {t('shopping.search.summary', { shown: shoppingNumber(formats, visibleItems.length), total: shoppingNumber(formats, items.length) })}
              </p>}
            </div>

            {searchTerm && !visibleItems.length && <p className="shopping-search-empty muted">{t('shopping.search.empty')}</p>}
            <div className="shopping-list-groups">
              {[
                <h2 key="heading:open" className="shopping-group-heading">{t('shopping.group.open')} <span>{shoppingNumber(formats, openItems.length)}</span></h2>,
                ...(openItems.length ? openItems.map(renderRow) : [
                  <p key="empty:open" className="shopping-group-empty muted">
                    {searchTerm ? t('shopping.group.noMatchingOpen') : t('shopping.group.noOpen')}
                  </p>
                ]),
                ...(completedItems.length ? [
                  <h2 key="heading:completed" className="shopping-group-heading shopping-group-heading--completed">
                    <button ref={completedDisclosure} type="button" className="shopping-completed-toggle"
                      aria-expanded={completedVisible} disabled={forceCompletedOpen}
                      onClick={() => setCompletedExpanded(previous => !previous)}>
                      {t('shopping.group.completed')} <span>{shoppingNumber(formats, completedItems.length)}</span>
                      <ChevronDown size={18} aria-hidden="true"/>
                    </button>
                  </h2>,
                  ...(!completedVisible && completedItems.some(item => !item.done || !item.stockId) ? [
                    <p key="hint:checked" className="shopping-completed-hint muted">{t('shopping.group.checkedNotBought')}</p>
                  ] : []),
                  ...completedItems.map(renderRow),
                  ...(!searchTerm && clearableCount > 0 ? [<button key="action:clear" type="button" className="secondary shopping-clear-done" hidden={!completedVisible}
                    disabled={mutationBusy} onClick={clearDone}>
                    <Trash2 size={15}/> {t('shopping.group.clear', { count: shoppingNumber(formats, clearableCount) })}
                  </button>] : []),
                  ...(!searchTerm && hasProtectedCompletions ? [
                    <p key="hint:protected" className="shopping-completed-hint muted">{t('shopping.cleanup.protected')}</p>
                  ] : [])
                ] : [])
              ]}
            </div>

            {dismissedItems.length > 0 && (
              <details className="shopping-dismissed">
                <summary>
                  <EyeOff size={18} aria-hidden="true"/> {t('shopping.dismissed.heading', { count: shoppingNumber(formats, dismissedItems.length) })}
                </summary>
                <p>{t('shopping.dismissed.duration')}</p>
                <p>{t('shopping.dismissed.restoreHint')}</p>
                <ul className="shopping-dismissed-list">
                  {alphabetical(dismissedItems, formats.locale).map(item => (
                    <li key={item.id}>
                      <b>{item.name}</b>
                      <button
                        type="button"
                        className="secondary"
                        disabled={mutationBusy}
                        aria-label={t('shopping.dismissed.restoreItem', { name: item.name })}
                        onClick={() => restoreItem(item.id)}
                      >
                        <Undo2 size={16} aria-hidden="true"/> {t('shopping.dismissed.restore')}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
