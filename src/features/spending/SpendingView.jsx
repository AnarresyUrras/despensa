import { Plus, Wallet, Trash2 } from 'lucide-react';
import { PURCHASE_SHOPS } from '../../constants/shops.js';
import { shiftMonth, monthLabel, monthShort, fmtDate } from '../../utils/dates.js';
import { euro } from '../../utils/prices.js';
import { shopKeys, shopColor } from '../../utils/shops.js';
import { purchaseTotal } from './spendingSelectors.js';
import { badgeStyle } from '../../components/ui/presentation.js';

export function SpendingView({
  spendMonth, setSpendMonth, spendTotal, saveTotal, monthPurchases,
  last6, maxMonth, legendShops, spendByShop, purchaseForm, setPurchaseForm,
  addPurchaseFree, deletePurchase, readOnly = false
}) {
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">BUDGET</p>
          <h1>Ausgaben und Ersparnis</h1>
          <p>
            {readOnly ? 'Gespeicherte Einkäufe und Auswertungen. Änderungen sind in dieser Ansicht noch gesperrt.' :
              'Erfasst werden Einkäufe über „Gekauft“ in der Preistabelle (mit Ersparnis gegenüber dem üblichen Preis) oder als freier Betrag.'}
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <button type="button" className="secondary" onClick={() => setSpendMonth(shiftMonth(spendMonth, -1))}>‹</button>
        <b style={{ minWidth: 140, textAlign: 'center' }}>{monthLabel(spendMonth)}</b>
        <button type="button" className="secondary" onClick={() => setSpendMonth(shiftMonth(spendMonth, 1))}>›</button>
      </div>

      <div className="stats">
        <div className="stat">
          <span>Ausgaben</span>
          <b>{euro(spendTotal)}</b>
          <small>{monthPurchases.length} Einkäufe</small>
        </div>
        <div className="stat">
          <span>Ersparnis</span>
          <b style={{ color: '#2e7d32' }}>{euro(saveTotal)}</b>
          <small>gegenüber dem üblichen Preis</small>
        </div>
      </div>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>Letzte 6 Monate</h2>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 130 }}>
          {last6.map(mm => (
            <div key={mm.ym} style={{ flex: 1, textAlign: 'center' }}>
              <small style={{ display: 'block' }}>{mm.total ? euro(mm.total) : ''}</small>
              <div
                title={
                  Object.entries(mm.byShop)
                    .map(([sh, v]) => `${sh}: ${euro(v)}`)
                    .join('\n') || '–'
                }
                style={{
                  height: Math.max(3, (mm.total / maxMonth) * 80),
                  borderRadius: 6,
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column-reverse',
                  background: '#e6e8e0',
                  outline: mm.ym === spendMonth ? '2px solid #2f6f4f' : 'none',
                  outlineOffset: 2
                }}
              >
                {shopKeys(mm.byShop).map(sh => (
                  <div
                    key={sh}
                    style={{ flex: mm.byShop[sh], background: shopColor(sh) }}
                  />
                ))}
              </div>
              <small>{monthShort(mm.ym)}</small>
            </div>
          ))}
        </div>

        {legendShops.length > 0 && (
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
            {legendShops.map(sh => (
              <small key={sh} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span
                  style={{
                    width: 12, height: 12, borderRadius: 3,
                    display: 'inline-block', background: shopColor(sh)
                  }}
                />
                {sh}
              </small>
            ))}
          </div>
        )}

        {spendByShop.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <b style={{ fontSize: 14 }}>Nach Supermarkt</b>
            {spendByShop.map(([shop, total]) => (
              <div key={shop} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      width: 12, height: 12, borderRadius: 3,
                      display: 'inline-block', background: shopColor(shop)
                    }}
                  />
                  {shop}
                </span>
                <span>{euro(total)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {!readOnly && <form className="form-card card" onSubmit={addPurchaseFree}>
        <h2><Plus size={18}/> Einkauf erfassen</h2>

        <div className="form-grid">
          <label>
            Datum
            <input
              type="date"
              value={purchaseForm.date}
              onChange={e => setPurchaseForm({ ...purchaseForm, date: e.target.value })}
            />
          </label>

          <label>
            Supermarkt
            <select
              value={purchaseForm.shop}
              onChange={e => setPurchaseForm({ ...purchaseForm, shop: e.target.value })}
            >
              {PURCHASE_SHOPS.map(sh => <option key={sh}>{sh}</option>)}
            </select>
          </label>

          <label>
            Betrag (€)
            <input
              inputMode="decimal"
              placeholder="z. B. 54,30"
              value={purchaseForm.amount}
              onChange={e => setPurchaseForm({ ...purchaseForm, amount: e.target.value })}
            />
          </label>

          <label>
            Notiz
            <input
              placeholder="z. B. Wocheneinkauf"
              value={purchaseForm.note}
              onChange={e => setPurchaseForm({ ...purchaseForm, note: e.target.value })}
            />
          </label>
        </div>

        <button className="primary">
          <Plus size={16}/> Einkauf speichern
        </button>
      </form>}

      <div className="list-head">
        <h2>Einkäufe im {monthLabel(spendMonth)} ({monthPurchases.length})</h2>
      </div>

      {!monthPurchases.length && (
        <p className="muted">In diesem Monat wurde noch nichts erfasst.</p>
      )}

      {monthPurchases.map(x => (
        <div
          className="item-row card"
          key={x.id}
          style={{ borderLeft: '6px solid ' + shopColor(x.shop) }}
        >
          <div className="item-main">
            <Wallet/>
            <div>
              <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
              <small>
                {fmtDate(x.date)} · {x.shop}
                {x.saving > 0 && (
                  <span style={badgeStyle('info')}>spart {euro(x.saving)}</span>
                )}
              </small>
            </div>
          </div>

          <div className="portion">
            <b>{euro(purchaseTotal(x))}</b>
          </div>

          {!readOnly && <button
            className="danger-icon"
            title="Löschen"
            onClick={() => deletePurchase(x.id)}
          >
            <Trash2 size={16}/>
          </button>}
        </div>
      ))}
    </>
  );
}
