import { canConfirmNormalizedRecipePurchase } from '../../domain/normalizedRecipePurchase.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { Plus, Trash2, Check, Minus, Search, X, Sparkles, EyeOff, Undo2 } from 'lucide-react';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { isShoppingCompleted } from './shoppingRequirements.js';
import { ShoppingProgress } from './ShoppingProgress.jsx';
import { ShoppingReceiptEntry } from './ShoppingReceiptEntry.jsx';
import { ShoppingRowMenu } from './ShoppingRowMenu.jsx';
import { ReviewedPurchaseForm } from './ReviewedPurchaseForm.jsx';
import { canReviewShoppingPurchase } from '../../domain/reviewedShoppingPurchase.js';
import './shopping.css';

export function ShoppingView({
  items, shoppingName, setShoppingName, mutationBusy, addShopping, doneCount,
  clearDone, isEditing, fields, cancelEdit, saveShopping, toggleShopping,
  changeQty, startEdit, deleteItem, dismissedItems = [], restoreItem,
  onScanReceipt, receiptDisabled, physicalShortages = [], stock = [], locations = [], purchaseData,
  registerReviewedShoppingPurchase, reviewDisabled = false
}) {
  const [query, setQuery] = useState('');
  const canReviewPurchase = purchaseData?.storageVersion === 2
    ? canConfirmNormalizedRecipePurchase : canReviewShoppingPurchase;
  const [reviewItem, setReviewItem] = useState(null);
  const searchRef = useRef(null);
  const searchTerm = query.trim().toLocaleLowerCase('de-DE');
  // An active editor stays mounted, even if its original name does not match.
  const visibleItems = searchTerm ? items.filter(item =>
    isEditing(item.id) || item.name.toLocaleLowerCase('de-DE').includes(searchTerm)
  ) : items;
  const openItems = visibleItems.filter(item => !isShoppingCompleted(item));
  const completedItems = visibleItems.filter(isShoppingCompleted);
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
      if (active === document.body && pending.element.isConnected && !pending.element.matches(':disabled')) {
        pending.element.focus();
      }
      focusedToggle.current = null;
    } else if (!mutationBusy) {
      focusedToggle.current = null;
    }
  }, [items, mutationBusy]);

  // One flat keyed sibling list preserves row identity across completion changes.
  function renderRow(x) {
    const completed = isShoppingCompleted(x);
    const canAdjustQuantity = !x.auto && !completed;
    if (isEditing(x.id)) {
      return (
        <EditForm
          key={'item:' + x.id}
          fields={fields}
          initial={x}
          onCancel={cancelEdit}
          onSave={f => saveShopping(x.id, f)}
        />
      );
    }

    return (
      <div
        className={'item-row card shopping-row' + (completed ? ' completed' : '') + (canAdjustQuantity ? ' shopping-row--manual-open' : '')}
        key={'item:' + x.id}
      >
        <button
          type="button"
          className="check"
          aria-label={x.name + (completed ? " abhaken aufheben" : " abhaken")}
          aria-pressed={completed}
          disabled={mutationBusy || (x.done && !!x.stockId)}
          onClick={event => {
            focusedToggle.current = document.activeElement === event.currentTarget
              ? { id: x.id, completed, element: event.currentTarget }
              : null;
            toggleShopping(x.id);
          }}
        >
          {completed ? <Check size={19} aria-hidden="true"/> : null}
        </button>

        <div className="item-main">
          <div>
            <b>{!canAdjustQuantity && x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
            <small className="shopping-row-meta">
              <span>{x.done && x.stockId ? 'Gekauft' : completed ? 'Abgehakt' : 'Offen'}</span>
              {x.unit && <span className="shopping-unit">{x.unit}</span>}
              <span className={'shopping-origin' + (x.auto ? ' shopping-origin--automatic' : '')}>
                {x.auto && <Sparkles size={14} aria-hidden="true"/>}
                {x.auto ? 'Automatisch' : 'Manuell'}
              </span>
            </small>
            {x.auto && x.note && <span className="shopping-reason">{x.note}</span>}
            {completed && ((x.stockId && !x.done) || (registerReviewedShoppingPurchase && canReviewPurchase(x))) && (
              <small className="shopping-confirmation-hint">Kauf noch nicht bestätigt.</small>
            )}
          </div>
        </div>

        {canAdjustQuantity && (
          <div className="actions shopping-row-actions" role="group" aria-label={x.name + ' Menge'}>
            <button type="button" title="Weniger" aria-label={x.name + ' Menge verringern'} disabled={mutationBusy || Number(x.qty) <= 1} onClick={() => changeQty(x.id, -1)}>
              <Minus size={16}/>
            </button>
            <span className="shopping-row-quantity">{x.qty}</span>
            <button type="button" title="Mehr" aria-label={x.name + ' Menge erhöhen'} disabled={mutationBusy} onClick={() => changeQty(x.id, 1)}>
              <Plus size={16}/>
            </button>
          </div>
        )}

        {registerReviewedShoppingPurchase && canReviewPurchase(x) && (
          <button type="button" className="secondary shopping-row-purchase" disabled={mutationBusy || reviewDisabled || !!reviewItem || (x.stockId && x.purchaseReady === false)}
            title={x.stockId && x.purchaseReady === false ? 'Bitte Eintrag und Bestandseinheit prüfen.' : undefined}
            onClick={() => setReviewItem(x)}>Kauf erfassen</button>
        )}

        <ShoppingRowMenu
          item={x} canEdit={canAdjustQuantity} disabled={mutationBusy}
          onEdit={() => startEdit(x.id)} onRemove={() => deleteItem(x.id)}
        />
      </div>
    );
  }

  return (
    <>
      <div className="page-title shopping-page-title">
        <div>
          <p className="eyebrow">PLANUNG</p>
          <h1>Einkaufsliste</h1>
          <p>
            Gemeinsame Liste mit automatischem Bedarf aus Rezepten und Mindestbeständen.
          </p>
        </div>
      </div>

      <div className="shopping-page">
        <div className="shopping-layout">
          <ShoppingProgress totalCount={items.length} doneCount={doneCount}/>
          {reviewItem && <ReviewedPurchaseForm key={reviewItem.id} item={reviewItem} stock={stock} locations={locations}
            purchaseData={purchaseData} disabled={reviewDisabled || mutationBusy} onCancel={() => setReviewItem(null)}
            onConfirm={(payload, operationId) => registerReviewedShoppingPurchase(payload, operationId, () => setReviewItem(null))}/>}
          {physicalShortages.length > 0 && (
            <section className="card" aria-label="Fehlende Rezeptzutaten">
              <h2 className="shopping-group-heading">Fehlende Rezeptzutaten</h2>
              <p className="muted">Berechneter Bedarf, der noch nicht auf die Einkaufsliste übernommen wurde.</p>
              <ul>
                {physicalShortages.map(item => (
                  <li key={JSON.stringify([item.name, item.unit])}>
                    <b>{item.name}</b> <span>{item.qty} {item.unit}</span>
                    <small className="shopping-reason">Rezept: {item.recipes.join(', ')}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <form className="shopping-add shopping-add-panel" onSubmit={addShopping}>
            <label className="shopping-input-label">
              <span className="shopping-field-caption">Produkt hinzufügen</span>
              <input
                placeholder="Produkt hinzufügen…"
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
              <span className="shopping-add-button-label">{mutationBusy ? 'Wird gespeichert…' : 'Hinzufügen'}</span>
            </button>
          </form>
          <div className="shopping-list-panel">
            <div className="shopping-search-panel">
              <label className="shopping-input-label">
                <span className="shopping-field-caption">Liste durchsuchen</span>
                <span className="shopping-search-field">
                  <Search size={18} aria-hidden="true"/>
                  <input ref={searchRef} type="search" placeholder="Produkt suchen…"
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
                aria-label="Suche zurücksetzen" onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}><X size={18} aria-hidden="true"/></button>}
              {searchTerm && <p className="shopping-search-summary" role="status">
                {visibleItems.length} von {items.length} Produkten angezeigt
              </p>}
            </div>

            {searchTerm && !visibleItems.length && <p className="shopping-search-empty muted">Keine passenden Produkte gefunden.</p>}
            <div className="shopping-list-groups">
              {[
                <h2 key="heading:open" className="shopping-group-heading">Noch zu kaufen <span>{openItems.length}</span></h2>,
                ...(openItems.length ? openItems.map(renderRow) : [
                  <p key="empty:open" className="shopping-group-empty muted">
                    {searchTerm ? 'Keine passenden offenen Produkte.' : 'Keine offenen Produkte.'}
                  </p>
                ]),
                ...(completedItems.length ? [
                  <h2 key="heading:completed" className="shopping-group-heading shopping-group-heading--completed">
                    Erledigt <span>{completedItems.length}</span>
                  </h2>,
                  ...completedItems.map(renderRow),
                  ...(!searchTerm ? [<button key="action:clear" type="button" className="secondary shopping-clear-done"
                    disabled={mutationBusy} onClick={clearDone}>
                    <Trash2 size={15}/> Erledigtes aufräumen ({doneCount})
                  </button>] : [])
                ] : [])
              ]}
            </div>

            {dismissedItems.length > 0 && (
              <details className="shopping-dismissed">
                <summary>
                  <EyeOff size={18} aria-hidden="true"/> Ausgeblendete Produkte ({dismissedItems.length})
                </summary>
                <p>Automatische Einträge werden für 24 Stunden ausgeblendet.</p>
                <p>Beim Wiederherstellen wird der aktuelle Bedarf neu berechnet.</p>
                <ul className="shopping-dismissed-list">
                  {dismissedItems.map(item => (
                    <li key={item.id}>
                      <b>{item.name}</b>
                      <button
                        type="button"
                        className="secondary"
                        disabled={mutationBusy}
                        aria-label={item.name + ' wiederherstellen'}
                        onClick={() => restoreItem(item.id)}
                      >
                        <Undo2 size={16} aria-hidden="true"/> Wiederherstellen
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <ShoppingReceiptEntry disabled={mutationBusy || receiptDisabled || !!reviewItem} onScanReceipt={onScanReceipt}/>
        </div>
      </div>
    </>
  );
}
