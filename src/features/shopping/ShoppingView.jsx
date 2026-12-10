import React from 'react';
import { Plus, Trash2, Check, Minus, Pencil } from 'lucide-react';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { badgeStyle } from '../../components/ui/presentation.js';

export function ShoppingView({
  items, shoppingName, setShoppingName, mutationBusy, addShopping, doneCount,
  clearDone, isEditing, fields, cancelEdit, saveShopping, toggleShopping,
  changeQty, startEdit, deleteItem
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

      {items.map(x => {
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
            className={'item-row card ' + (x.done ? 'completed' : '')}
            key={x.id}
          >
            <button className="check" onClick={() => toggleShopping(x.id)}>
              {x.done ? <Check size={17}/> : null}
            </button>

            <div className="item-main">
              <div>
                <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
                <small>
                  {x.done ? 'Gekauft' : 'Offen'}
                  {x.auto && (
                    <span style={badgeStyle('info')}>{x.note || 'automatisch'}</span>
                  )}
                </small>
              </div>
            </div>

            {!x.auto && !x.done && (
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
