import { Plus, Trash2, Check, Minus, Pencil, Camera } from 'lucide-react';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { badgeStyle } from '../../components/ui/presentation.js';
import { isShoppingCompleted } from './shoppingRequirements.js';

export function ShoppingView({
  items, shoppingName, setShoppingName, mutationBusy, addShopping, doneCount,
  clearDone, isEditing, fields, cancelEdit, saveShopping, toggleShopping,
  changeQty, startEdit, deleteItem, dismissedItems = [], restoreItem, registerShoppingPurchase,
  onScanReceipt
}) {
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">PLANUNG</p>
          <h1>Einkaufsliste</h1>
          <p>
            Gemeinsame Liste, damit nichts doppelt gekauft wird.
            Wird automatisch aus den Rezepten der Woche und den Mindestbeständen befüllt.
          </p>
        </div>
      </div>

      <button type="button" className="secondary" disabled={mutationBusy} onClick={onScanReceipt}>
        <Camera size={17}/> Kassenbon scannen
      </button>

      <form className="shopping-add" onSubmit={addShopping}>
        <input
          placeholder="Produkt hinzufügen…"
          value={shoppingName}
          disabled={mutationBusy}
          onChange={e => setShoppingName(e.target.value)}
        />

        <button
          className="primary"
          disabled={mutationBusy}
        >
          <Plus size={17}/>
          {mutationBusy ? 'Wird gespeichert…' : 'Hinzufügen'}
        </button>
      </form>

      {doneCount > 0 && (
        <div style={{ margin: '8px 0 12px' }}>
          <button type="button" className="secondary" onClick={clearDone}>
            <Trash2 size={15}/> Erledigtes aufräumen ({doneCount})
          </button>
        </div>
      )}

      {dismissedItems.length > 0 && (
        <details style={{ margin: '8px 0 12px' }}>
          <summary>
            Ausgeblendete Produkte ({dismissedItems.length})
          </summary>

          <p>Automatische Einträge werden für 24 Stunden ausgeblendet.</p>

          {dismissedItems.map(item => (
            <div className="card" key={item.id}>
              <b>{item.name}</b>
              <button
                type="button"
                className="secondary"
                disabled={mutationBusy}
                aria-label={item.name + ' wiederherstellen'}
                onClick={() => restoreItem(item.id)}
              >
                Wiederherstellen
              </button>
            </div>
          ))}
        </details>
      )}

      {items.map(x => {
        const completed = isShoppingCompleted(x);
        if (isEditing(x.id)) {
          return (
            <EditForm
              key={x.id}
              fields={fields}
              initial={x}
              onCancel={cancelEdit}
              onSave={f => saveShopping(x.id, f)}
            />
          );
        }

        return (
          <div
            className={'item-row card ' + (completed ? 'completed' : '')}
            key={x.id}
          >
            <button
              type="button"
              className="check"
              aria-label={x.name + (completed ? " abhaken aufheben" : " abhaken")}
              aria-pressed={completed}
              disabled={mutationBusy || (x.done && !!x.stockId)}
              onClick={() => toggleShopping(x.id)}
            >
              {completed ? <Check size={17}/> : null}
            </button>

            <div className="item-main">
              <div>
                <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
                <small>
                  {x.done && x.stockId ? 'Gekauft' : completed ? 'Abgehakt' : 'Offen'}
                  {x.unit && (
                    <span style={badgeStyle('info')}>{x.unit}</span>
                  )}
                  {x.auto && (
                    <span style={badgeStyle('info')}>{x.note || 'automatisch'}</span>
                  )}
                </small>
              </div>
            </div>

            {!x.auto && !completed && (
              <div className="actions">
                <button title="Weniger" onClick={() => changeQty(x.id, -1)}>
                  <Minus size={16}/>
                </button>
                <button title="Mehr" onClick={() => changeQty(x.id, 1)}>
                  <Plus size={16}/>
                </button>
                <button title="Bearbeiten" onClick={() => startEdit(x.id)}>
                  <Pencil size={16}/>
                </button>
              </div>
            )}

            {x.stockId && !x.done && (
              <button
                type="button"
                className="secondary"
                disabled={mutationBusy || x.purchaseReady === false}
                title={x.purchaseReady === false
                  ? 'Bitte Eintrag aktualisieren.'
                  : undefined}
                onClick={() => registerShoppingPurchase(x.id)}
              >
                Einkauf bestätigen
              </button>
            )}

            <button
              className="danger-icon"
              title="Löschen"
              onClick={() => deleteItem(x.id)}
            >
              <Trash2 size={16}/>
            </button>
          </div>
        );
      })}
    </>
  );
}
