import React from 'react';
import { ScanLine, Plus, X, Trash2, Minus, Pencil } from 'lucide-react';
import { STOCK_UNITS } from '../../constants/units.js';
import { expiryInfo } from '../../utils/expiry.js';
import { fmtDate } from '../../utils/dates.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { badgeStyle } from '../../components/ui/presentation.js';
import { ActivityView } from '../activity/ActivityView.jsx';

export function InventoryView({
  stockView, viewControl, onScan, showStockForm, setShowStockForm,
  effCat, setStockCat, catNames, scanned, saveScanned, scanQty, setScanQty, setScanned,
  stockForm, setStockForm, addStock, stockCount, searchBox, addCategory,
  stockGroups, deleteCategory, isEditing, fields, cancelEdit, saveStock,
  consumeStock, startEdit, deleteStock, stockLog
}) {
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">BESTAND</p>
          <h1>Vorrat</h1>
          <p>
            Produkte nach Kategorien: geschlossene und geöffnete Packungen.
          </p>
        </div>
      </div>

      {viewControl}

      {stockView === 'stock' && (
        <>
          <section className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="primary"
                onClick={onScan}
              >
                <ScanLine size={16}/> Barcode scannen
              </button>

              <button
                type="button"
                className="secondary"
                onClick={() => setShowStockForm(true)}
              >
                <Plus size={16}/> Manuell hinzufügen
              </button>

              <select
                value={effCat}
                onChange={e => setStockCat(e.target.value)}
                style={{ width: 'auto' }}
                title="Kategorie"
              >
                {catNames.map(n => <option key={n}>{n}</option>)}
              </select>

              <button
                type="button"
                className="secondary"
                disabled={!scanned}
                onClick={saveScanned}
              >
                <Plus size={16}/> Im Bestand speichern
              </button>
            </div>

            {scanned && (
              <div
                style={{
                  marginTop: 10, display: 'flex', gap: 10,
                  alignItems: 'center', flexWrap: 'wrap'
                }}
              >
                <span>
                  <b>{scanned.name}</b>{' '}
                  <small className="muted">EAN {scanned.ean}</small>
                  {scanned.knownId && (
                    <span style={badgeStyle('info')}>bereits im Vorrat</span>
                  )}
                </span>

                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  Anzahl
                  <input
                    type="number"
                    min="1"
                    style={{ width: 70 }}
                    value={scanQty}
                    onChange={e => setScanQty(e.target.value)}
                  />
                </label>

                <button
                  type="button"
                  className="icon-btn"
                  title="Verwerfen"
                  onClick={() => setScanned(null)}
                >
                  <X size={16}/>
                </button>
              </div>
            )}
          </section>

          {showStockForm && (
            <form className="form-card card" onSubmit={addStock}>
              <h2><Plus size={18}/> Produkt manuell hinzufügen</h2>

              <div className="form-grid">
                <label>
                  Produkt
                  <input
                    required
                    placeholder="z. B. Basmatireis"
                    value={stockForm.name}
                    onChange={e =>
                      setStockForm({ ...stockForm, name: e.target.value })
                    }
                  />
                </label>

                <label>
                  Kategorie
                  <select
                    value={stockForm.location}
                    onChange={e =>
                      setStockForm({ ...stockForm, location: e.target.value })
                    }
                  >
                    {catNames.map(l => <option key={l}>{l}</option>)}
                  </select>
                </label>

                <label>
                  Geschlossene Packungen
                  <input
                    type="number"
                    min="0"
                    value={stockForm.closed}
                    onChange={e =>
                      setStockForm({ ...stockForm, closed: e.target.value })
                    }
                  />
                </label>

                <label>
                  Geöffnete Packungen
                  <input
                    type="number"
                    min="0"
                    value={stockForm.opened}
                    onChange={e =>
                      setStockForm({ ...stockForm, opened: e.target.value })
                    }
                  />
                </label>

                <label>
                  Einheit
                  <select
                    value={stockForm.unit}
                    onChange={e =>
                      setStockForm({ ...stockForm, unit: e.target.value })
                    }
                  >
                    {STOCK_UNITS.map(u => <option key={u}>{u}</option>)}
                  </select>
                </label>

                <label>
                  MHD (optional)
                  <input
                    type="date"
                    value={stockForm.expiry}
                    onChange={e =>
                      setStockForm({ ...stockForm, expiry: e.target.value })
                    }
                  />
                </label>

                <label>
                  Mindestbestand (0 = aus)
                  <input
                    type="number"
                    min="0"
                    value={stockForm.min}
                    onChange={e =>
                      setStockForm({ ...stockForm, min: e.target.value })
                    }
                  />
                </label>
              </div>

              {stockForm.ean && (
                <small className="muted">Barcode: {stockForm.ean}</small>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="primary">
                  <Plus size={16}/> Im Bestand speichern
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setShowStockForm(false)}
                >
                  <X size={16}/> Schließen
                </button>
              </div>
            </form>
          )}

          <div className="list-head">
            <h2>Das ist zu Hause ({stockCount})</h2>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {searchBox('Produkt suchen…')}
              <button type="button" className="secondary" onClick={addCategory}>
                <Plus size={15}/> Kategorie hinzufügen
              </button>
            </div>
          </div>

          {stockGroups.map(({ cat, items, virtual }) => (
            <section key={cat.id} style={{ marginBottom: 20 }}>
              <div
                style={{
                  display: 'flex', alignItems: 'center',
                  justifyContent: 'space-between', gap: 8, margin: '8px 0'
                }}
              >
                <h3 style={{ margin: 0 }}>
                  {cat.name}{' '}
                  <small className="muted">({items.length})</small>
                </h3>

                {!virtual && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="secondary"
                      title="Produkt in dieser Kategorie scannen"
                      onClick={() => {
                        setStockCat(cat.name);
                        onScan();
                      }}
                    >
                      <Plus size={14}/> Produkt
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Kategorie löschen"
                      onClick={() => deleteCategory(cat)}
                    >
                      <Trash2 size={15}/>
                    </button>
                  </div>
                )}
              </div>

              {!items.length ? (
                <p className="muted">Noch keine Produkte.</p>
              ) : (
                <div className="stock-grid">
                  {items.map(x => {
                    if (isEditing(x.id)) {
                      return (
                        <div key={x.id} style={{ gridColumn: '1 / -1' }}>
                          <EditForm
                            fields={fields}
                            initial={x}
                            onCancel={cancelEdit}
                            onSave={f => saveStock(x.id, f)}
                          />
                        </div>
                      );
                    }

                    const exp = expiryInfo(x.expiry);
                    const low = x.min > 0 && x.closed + x.opened < x.min;

                    return (
                      <div className="stock-card" key={x.id}>
                        <b className="sc-name">{x.name}</b>

                        {virtual && <small className="muted">{x.location}</small>}

                        {(exp || low) && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {exp && (
                              <span style={{ ...badgeStyle(exp.kind), marginLeft: 0 }}>
                                {exp.text}
                              </span>
                            )}
                            {low && (
                              <span style={{ ...badgeStyle('warn'), marginLeft: 0 }}>
                                unter Min.
                              </span>
                            )}
                          </div>
                        )}

                        <div className="sc-row">
                          <span><b>{x.closed}</b> geschlossen</span>
                          <button
                            type="button"
                            title="Geschlossene Packung verbrauchen"
                            disabled={x.closed <= 0}
                            onClick={() => consumeStock(x.id, 'closed')}
                          >
                            <Minus size={14}/>
                          </button>
                        </div>

                        <div className="sc-row">
                          <span><b>{x.opened}</b> geöffnet</span>
                          <button
                            type="button"
                            title="Geöffnete Packung verbrauchen"
                            disabled={x.opened <= 0}
                            onClick={() => consumeStock(x.id, 'opened')}
                          >
                            <Minus size={14}/>
                          </button>
                        </div>

                        {x.expiry && !exp && (
                          <small className="muted">MHD {fmtDate(x.expiry)}</small>
                        )}

                        <div className="sc-actions">
                          <button
                            type="button"
                            title="Bearbeiten"
                            onClick={() => startEdit(x.id)}
                          >
                            <Pencil size={14}/>
                          </button>
                          <button
                            type="button"
                            className="danger-icon"
                            title="Löschen"
                            onClick={() => deleteStock(x)}
                          >
                            <Trash2 size={14}/>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </>
      )}

      {stockView === 'log' && (
        <ActivityView
          entries={stockLog}
          searchControl={searchBox('Produkt suchen…')}
          empty="Noch keine Bewegungen. Jedes Hinzufügen oder Verbrauchen wird hier automatisch protokolliert."
        />
      )}
    </>
  );
}
