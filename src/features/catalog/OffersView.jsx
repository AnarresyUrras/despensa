import React from 'react';
import { Plus, ScanLine, History, Pencil, Trash2, Check, ShoppingCart } from 'lucide-react';
import { CATALOG_UNITS } from '../../constants/units.js';
import { euro, fmtUnitPrice, parsePrice } from '../../utils/prices.js';
import { fmtDate } from '../../utils/dates.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { badgeStyle } from '../../components/ui/presentation.js';

export function OffersView({
  catalogForm, setCatalogForm, catNames, addCatalog, onScan, catalogCount,
  searchBox, catalogView, isEditing, fields, cancelEdit, saveCatalog,
  shopsOf, lastPrice, offerStock, addToStock, openHistory, setOpenHistory,
  startEdit, deleteCatalog, verdictFor, offerPrice, setOfferPrice, savePrice,
  buyProduct, deletePrice
}) {
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">BESSER EINKAUFEN</p>
          <h1>Angebote und Preise</h1>
          <p>
            Vergleiche ein Angebot mit eurem üblichen Preis
            und dem Zielpreis (standardmäßig −20 %).
          </p>
        </div>
      </div>

      <form className="form-card card" onSubmit={addCatalog}>
        <h2><Plus size={18}/> Neues Produkt beobachten</h2>

        <div className="form-grid">
          <label>
            Name
            <input
              required
              value={catalogForm.name}
              onChange={e =>
                setCatalogForm({ ...catalogForm, name: e.target.value })
              }
            />
          </label>

          <label>
            Packungsgröße
            <input
              type="number"
              min="1"
              value={catalogForm.size}
              onChange={e =>
                setCatalogForm({ ...catalogForm, size: e.target.value })
              }
            />
          </label>

          <label>
            Einheit
            <select
              value={catalogForm.unit}
              onChange={e =>
                setCatalogForm({ ...catalogForm, unit: e.target.value })
              }
            >
              {CATALOG_UNITS.map(u => <option key={u}>{u}</option>)}
            </select>
          </label>

          <label>
            Üblicher Preis (€)
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={catalogForm.usual}
              onChange={e =>
                setCatalogForm({ ...catalogForm, usual: e.target.value })
              }
            />
          </label>

          <label>
            Zielpreis (€)
            <input
              type="number"
              step="0.01"
              value={catalogForm.target}
              onChange={e =>
                setCatalogForm({ ...catalogForm, target: e.target.value })
              }
              placeholder="Automatisch: −20 %"
            />
          </label>

          <label>
            Üblicher Lagerort
            <select
              value={catalogForm.location}
              onChange={e =>
                setCatalogForm({ ...catalogForm, location: e.target.value })
              }
            >
              {catNames.map(l => <option key={l}>{l}</option>)}
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="primary">
            <Plus size={16}/> Zur Beobachtung hinzufügen
          </button>

          <button
            type="button"
            className="secondary"
            onClick={() => onScan()}
          >
            <ScanLine size={16}/> Barcode scannen
          </button>
        </div>

        {catalogForm.ean && (
          <small className="muted">Barcode: {catalogForm.ean}</small>
        )}
      </form>

      <div className="list-head">
        <h2>Beobachtete Produkte ({catalogCount})</h2>
        {searchBox('Produkt suchen…')}
      </div>

      {!catalogView.length && (
        <p className="muted">Keine Produkte gefunden.</p>
      )}

      <div className="catalog">
        {catalogView.map(p => {
          if (isEditing(p.id)) {
            return (
              <EditForm
                key={p.id}
                fields={fields}
                initial={p}
                onCancel={cancelEdit}
                onSave={f => saveCatalog(p.id, f)}
              />
            );
          }

          const shops = shopsOf(p);
          const rows = shops.map(shop => ({ shop, last: lastPrice(p, shop) }));
          const cheapest = Math.min(
            ...rows.filter(r => r.last).map(r => r.last.price / (r.last.size || p.packSize || 1)),
            Infinity
          );
          const history = [...(p.priceHistory || [])].reverse();

          return (
            <div className="card offer" key={p.id}>
              <div className="offer-grid">

                {/* Links: Produkt */}
                <div>
                  <b style={{ fontSize: 17 }}>{p.name}</b>

                  <small style={{ display: 'block', marginTop: 4 }}>
                    Üblich {euro(p.usualPrice)}
                    {' · '}Bester Preis {euro(p.bestPrice)}
                    {' · '}Ziel {euro(p.targetPrice)}
                  </small>

                  <small style={{ display: 'block' }}>
                    Grundpreis üblich: {fmtUnitPrice(p.usualPrice, p.packSize, p.unit)}
                  </small>

                  <div style={{ margin: '10px 0' }}>
                    <span className="stock-tag">{offerStock(p)} zu Hause</span>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => addToStock(p)}
                    >
                      <Plus size={15}/> 1 zum Vorrat
                    </button>

                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        setOpenHistory(o => ({ ...o, [p.id]: !o[p.id] }))
                      }
                    >
                      <History size={15}/> Preisverlauf ({history.length})
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      title="Bearbeiten"
                      onClick={() => startEdit(p.id)}
                    >
                      <Pencil size={15}/>
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      title="Löschen"
                      onClick={() => deleteCatalog(p)}
                    >
                      <Trash2 size={15}/>
                    </button>
                  </div>
                </div>

                {/* Rechts: Preise je Supermarkt */}
                <div style={{ overflowX: 'auto' }}>
                  <table className="price-table">
                    <thead>
                      <tr>
                        <th>Supermarkt</th>
                        <th>Letzter Preis</th>
                        <th>Grundpreis</th>
                        <th>Stand</th>
                        <th>Neuer Preis (€) · Gekauft</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ shop, last }) => {
                        const key = p.id + '|' + shop;
                        const size = last ? (last.size || p.packSize || 1) : 0;
                        const unitP = last ? last.price / size : 0;
                        const v = last ? verdictFor(p, last.price, size) : null;
                        const isBest = last && unitP === cheapest;
                        const typed = parsePrice(offerPrice[key]);

                        return (
                          <tr key={shop} className={isBest ? 'best' : ''}>
                            <td><b>{shop}</b></td>
                            <td>
                              {last ? (
                                <>
                                  {euro(last.price)}
                                  <span style={badgeStyle(
                                    v.kind === 'good' ? 'info' : v.kind === 'mid' ? 'warn' : 'bad'
                                  )}>
                                    {isBest ? '★ ' : ''}{v.label}
                                  </span>
                                </>
                              ) : <span className="muted">–</span>}
                            </td>
                            <td>
                              {last
                                ? fmtUnitPrice(last.price, size, p.unit)
                                : <span className="muted">–</span>}
                            </td>
                            <td>
                              {last ? fmtDate(last.date) : <span className="muted">–</span>}
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 4 }}>
                                <input
                                  inputMode="decimal"
                                  placeholder="0,89"
                                  style={{ width: 80 }}
                                  value={offerPrice[key] || ''}
                                  onChange={e =>
                                    setOfferPrice(o => ({ ...o, [key]: e.target.value }))
                                  }
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      savePrice(p, shop);
                                    }
                                  }}
                                />
                                <button
                                  type="button"
                                  className="secondary"
                                  title="Preis speichern"
                                  disabled={!typed}
                                  onClick={() => savePrice(p, shop)}
                                >
                                  <Check size={15}/>
                                </button>
                                <button
                                  type="button"
                                  className="secondary"
                                  title="Gekauft: Ausgabe erfassen und zum Vorrat hinzufügen (letzter Preis)"
                                  disabled={!last}
                                  onClick={() => buyProduct(p, shop, last)}
                                >
                                  <ShoppingCart size={15}/>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Preisverlauf */}
              {openHistory[p.id] && (
                <div style={{ marginTop: 12, overflowX: 'auto' }}>
                  <h3 style={{ margin: '0 0 6px' }}>Preisverlauf</h3>

                  {!history.length && (
                    <p className="muted">
                      Noch keine Preise gespeichert. Trage rechts einen Preis ein
                      und bestätige mit ✓ oder Enter.
                    </p>
                  )}

                  {history.length > 0 && (
                    <table className="price-table">
                      <thead>
                        <tr>
                          <th>Datum</th>
                          <th>Supermarkt</th>
                          <th>Preis</th>
                          <th>Grundpreis</th>
                          <th>Bewertung</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.map((h, i) => {
                          const size = h.size || p.packSize || 1;
                          const v = verdictFor(p, h.price, size);
                          return (
                            <tr key={i}>
                              <td>{fmtDate(h.date)}</td>
                              <td>{h.shop || '–'}</td>
                              <td>{euro(h.price)}</td>
                              <td>{fmtUnitPrice(h.price, size, p.unit)}</td>
                              <td>
                                <span style={badgeStyle(
                                  v.kind === 'good' ? 'info' : v.kind === 'mid' ? 'warn' : 'bad'
                                )}>
                                  {v.label}
                                </span>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="Eintrag löschen"
                                  onClick={() => deletePrice(p, h)}
                                >
                                  <Trash2 size={14}/>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
