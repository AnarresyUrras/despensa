import { useState } from 'react';
import { NormalizedPurchaseForm } from './NormalizedPurchaseForm.jsx';
import { Plus, Wallet, Trash2, Camera, ChevronLeft, ChevronRight, CalendarDays, BarChart3, Coins, ShoppingCart } from 'lucide-react';
import { PURCHASE_SHOPS } from '../../constants/shops.js';
import { shiftMonth, monthLabel, monthShort, fmtDate, today } from '../../utils/dates.js';
import { euro } from '../../utils/prices.js';
import { shopKeys, shopColor } from '../../utils/shops.js';
import { badgeStyle } from '../../components/ui/presentation.js';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { spendingOverview } from './spendingOverview.js';
import './spending.css';

function PurchaseForm({ purchaseForm, setPurchaseForm, addPurchaseFree }) {
  const change = key => e => setPurchaseForm({ ...purchaseForm, [key]: e.target.value });
  return (
    <form className="form-card card" onSubmit={addPurchaseFree}>
      <h2><Plus size={18}/> Einkauf erfassen</h2>
      <div className="form-grid">
        <label>Datum<input type="date" value={purchaseForm.date} onChange={change('date')}/></label>
        <label>Supermarkt<select value={purchaseForm.shop} onChange={change('shop')}>{PURCHASE_SHOPS.map(sh => <option key={sh}>{sh}</option>)}</select></label>
        <label>Betrag (€)<input inputMode="decimal" placeholder="z. B. 54,30" value={purchaseForm.amount} onChange={change('amount')}/></label>
        <label>Notiz<input placeholder="z. B. Wocheneinkauf" value={purchaseForm.note} onChange={change('note')}/></label>
      </div>
      <Button type="submit"><Plus size={16}/> Einkauf speichern</Button>
    </form>
  );
}

function SpendingMetric({ label, value, icon: Icon, children, highlighted = false }) {
  return <div className="stat ux07-metric" data-highlighted={highlighted}>
    <span className="ux07-metric-icon"><Icon size={24} aria-hidden="true"/></span>
    <div><span>{label}</span><b>{Number.isFinite(value) ? euro(value) : '–'}</b>{children}</div>
  </div>;
}

function SpendingTrend({ last6, maxMonth, legendShops, spendMonth }) {
  const [byRetailer, setByRetailer] = useState(false);
  const valid = Number.isFinite(maxMonth) && maxMonth > 0 && last6.every(m => Number.isFinite(m.total) && m.total >= 0 && Object.values(m.byShop).every(v => Number.isFinite(v) && v >= 0));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, maxMonth) / 4));
  const step = Math.ceil(Math.max(1, maxMonth) / 4 / magnitude) * magnitude;
  const axisMax = step * 4;
  return (
    <section className="card ux07-trend">
      <div className="ux07-chart-heading"><h2>Ausgaben im Zeitverlauf</h2><Button variant="ghost" aria-pressed={byRetailer} onClick={() => setByRetailer(!byRetailer)}>Nach Märkten</Button></div>
      {!valid ? <p role="alert">Die Ausgaben können derzeit nicht als Diagramm angezeigt werden.</p> : !last6.some(m => m.total > 0) ? <p className="muted">Keine Ausgaben in diesem Zeitraum erfasst.</p> : <>
        <div className="ux07-chart-layout">
          <div className="ux07-chart-axis" aria-hidden="true">{[4,3,2,1,0].map(tick => <span key={tick}>{euro(tick * step)}</span>)}</div>
          <div className="ux07-chart" aria-label="Monatliche Ausgaben" role="group">
            {last6.map(mm => (
              <div className="ux07-chart-column" key={mm.ym}>
                <small className="ux07-chart-value">{euro(mm.total)}</small>
                <div className="ux07-chart-track">
                  <div className="ux07-chart-bar" data-current={mm.ym === spendMonth} data-retailers={byRetailer} style={{ height: `${Math.min(100, Math.max(0, mm.total / axisMax * 100))}%` }} title={Object.entries(mm.byShop).map(([sh,v]) => `${sh}: ${euro(v)}`).join('\n') || '–'}>
                    {byRetailer && shopKeys(mm.byShop).map(sh => <div key={sh} style={{ flex: mm.byShop[sh], background: shopColor(sh) }}/>) }
                  </div>
                </div>
                <small>{monthShort(mm.ym)}</small>
              </div>
            ))}
          </div>
        </div>
        {byRetailer && <div className="ux07-chart-legend">{legendShops.map(sh => <small key={sh}><span style={{ background: shopColor(sh) }}/>{sh}</small>)}</div>}
      </>}
    </section>
  );
}

function SpendingByShop({ spendByShop }) {
  const total = spendByShop.reduce((sum, [, value]) => sum + value, 0);
  const valid = Number.isFinite(total) && spendByShop.every(([, value]) => Number.isFinite(value) && value >= 0);
  const segments = valid && total > 0 ? spendByShop.map(([shop, amount], index) => {
    const start = spendByShop.slice(0, index).reduce((sum, [, value]) => sum + value, 0) / total * 100;
    return `${shopColor(shop)} ${start}% ${start + amount / total * 100}%`;
  }).join(', ') : '';
  return <section className="card ux07-shop-summary">
    <h2>Nach Supermarkt</h2>
    <p className="muted ux07-shop-caption">Anteile der erfassten Ausgaben im ausgewählten Monat</p>
    {!valid ? <p role="alert">Die Verteilung kann derzeit nicht angezeigt werden.</p> : total <= 0 ? <p className="muted">Keine Einkäufe in diesem Monat.</p> : <div className="ux07-distribution">
      <div className="ux07-donut" style={{ background: `conic-gradient(${segments})` }} aria-hidden="true"><div><small>Ausgaben</small><strong>{euro(total)}</strong></div></div>
      <div className="ux07-distribution-legend">{spendByShop.map(([shop, amount]) => <div key={shop} className="ux07-shop-line">
        <span className="ux07-shop-dot" style={{ background: shopColor(shop) }}/><span>{shop}</span><b>{euro(amount)}</b><small>{(amount / total * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %</small>
      </div>)}</div>
    </div>}
  </section>;
}

function PurchaseHistory({ monthPurchases, spendMonth, deletePurchase, retailers: retailerRecords = [] }) {
  const [retailer, setRetailer] = useState('');
  const retailerNames = new Map(retailerRecords.map(record => [record.id, record.name]));
  monthPurchases = monthPurchases.map(purchase => Number.isSafeInteger(purchase.totalCents) ? {
    ...purchase,
    normalized: true,
    shop: retailerNames.get(purchase.retailerId) ?? (purchase.store || 'Andere'),
    name: purchase.description || 'Einkauf',
    qty: 1,
    price: purchase.totalCents / 100,
    saving: (purchase.lines ?? []).reduce((sum, line) => sum + (line.savingsCents ?? 0), 0) / 100
  } : purchase);
  const retailers = [...new Set(monthPurchases.map(p => p.shop))];
  const selectedRetailer = retailers.includes(retailer) ? retailer : '';
  const visible = selectedRetailer ? monthPurchases.filter(p => p.shop === selectedRetailer) : monthPurchases;
  return <section className="card ux07-purchases">
    <div className="ux07-history-header"><h2>Einkäufe im {monthLabel(spendMonth)} ({monthPurchases.length})</h2>
      <label className="ux07-history-filter">Markt<select value={selectedRetailer} onChange={e => setRetailer(e.target.value)}><option value="">Alle Märkte</option>{retailers.map(shop => <option key={shop}>{shop}</option>)}</select></label>
    </div>
    {!monthPurchases.length ? <p className="muted">In diesem Monat wurde noch nichts erfasst.</p> : <table className="ux07-purchase-table" aria-label="Erfasste Einkäufe" role="table">
      <thead><tr><th scope="col">Datum ↓</th><th scope="col">Beschreibung</th><th scope="col">Markt</th><th scope="col">Betrag</th><th scope="col">Aktionen</th></tr></thead>
      <tbody>{visible.map(x => <tr key={x.id}>
        <td data-label="Datum">{fmtDate(x.date)}</td>
        <th scope="row"><div className="ux07-purchase-name"><Wallet size={19} aria-hidden="true"/><span>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}{x.saving > 0 && <small style={badgeStyle('info')}>spart {euro(x.saving)}</small>}</span></div></th>
        <td data-label="Markt"><span className="ux07-retailer-tag"><span style={{ background: shopColor(x.shop) }}/>{x.shop}</span></td>
        <td data-label="Betrag"><b>{euro(x.price * x.qty)}</b></td>
        <td>{!x.normalized && <IconButton label="Löschen" onClick={() => deletePurchase(x.id)}><Trash2 size={16}/></IconButton>}</td>
      </tr>)}</tbody>
    </table>}
  </section>;
}

export function SpendingView({ spendMonth, setSpendMonth, spendTotal, saveTotal, monthPurchases, purchases,
  last6, maxMonth, legendShops, spendByShop, purchaseForm, setPurchaseForm,
  addPurchaseFree, deletePurchase, onScanReceipt, receiptDisabled, retailers = [], onNormalizedPurchase, normalizedData }) {
  const normalized = normalizedData?.storageVersion === 2 || Boolean(onNormalizedPurchase) || purchases.some(purchase => Number.isSafeInteger(purchase.totalCents));
  const [normalizedFormOpen, setNormalizedFormOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(() => Boolean(purchaseForm.amount || purchaseForm.note));
  const { previousTotal, comparison, year, days, weeklyAverage, yearTotal } = spendingOverview({ spendMonth, spendTotal, last6, purchases, currentDate: today() });
  return (
    <div className="ux07-spending">
      <div className="page-title ux07-spending-title">
        <div><p className="eyebrow">AUSGABEN IM BLICK</p><h1>Ausgaben</h1><p>Einkäufe erfassen, Ausgaben analysieren und Sparpotenziale erkennen.</p></div>
        <div className="ux07-spending-actions">
          <Button aria-expanded={normalized ? normalizedFormOpen : formOpen} disabled={normalized && (!onNormalizedPurchase || !normalizedData)} onClick={() => normalized ? setNormalizedFormOpen(!normalizedFormOpen) : setFormOpen(!formOpen)}><Plus size={16}/> Einkauf erfassen</Button>
          <Button variant="outline" disabled={receiptDisabled} onClick={onScanReceipt}><Camera size={17}/> Kassenbon scannen</Button>
        </div>
      </div>
      {normalized && normalizedFormOpen && normalizedData && onNormalizedPurchase && <NormalizedPurchaseForm
        data={normalizedData}
        onCancel={() => setNormalizedFormOpen(false)}
        onSubmit={async request => {
          const accepted = await onNormalizedPurchase(request);
          if (accepted === false) throw new Error('Einkauf konnte nicht gespeichert werden.');
          setNormalizedFormOpen(false);
        }}/>}
      {!normalized && formOpen && <PurchaseForm purchaseForm={purchaseForm} setPurchaseForm={setPurchaseForm} addPurchaseFree={addPurchaseFree}/>}
      <div className="ux07-month">
        <IconButton label="Vorheriger Monat" onClick={() => setSpendMonth(shiftMonth(spendMonth, -1))}><ChevronLeft size={18}/></IconButton>
        <b aria-live="polite">{monthLabel(spendMonth)}</b>
        <IconButton label="Nächster Monat" onClick={() => setSpendMonth(shiftMonth(spendMonth, 1))}><ChevronRight size={18}/></IconButton>
      </div>
      <div className="stats ux07-spending-stats">
        <SpendingMetric label="Ausgaben im Monat" value={spendTotal} icon={ShoppingCart} highlighted>
          <small>{monthPurchases.length} Einkäufe</small>
          {Number.isFinite(comparison) && <small className="ux07-month-comparison" title="Vergleich der erfassten Ausgaben mit dem Vormonat; der laufende Monat kann unvollständig sein">{comparison > 0 ? '+' : ''}{comparison.toLocaleString('de-DE', { maximumFractionDigits: 1 })} % zum Vormonat</small>}
        </SpendingMetric>
        <SpendingMetric label="Letzter Monat" value={previousTotal} icon={CalendarDays}/>
        <SpendingMetric label="Ø pro Woche" value={weeklyAverage} icon={BarChart3}><small>{days} Tage · auf 7 Tage gerechnet</small></SpendingMetric>
        <SpendingMetric label={`Jahr ${year}`} value={yearTotal} icon={Coins}/>
        <div className="ux07-savings"><span>Ersparnis gegenüber dem üblichen Preis</span><strong>{euro(saveTotal)}</strong></div>
      </div>
      <div className="ux07-spending-grid">
        <SpendingTrend last6={last6} maxMonth={maxMonth} legendShops={legendShops} spendMonth={spendMonth}/>
        <SpendingByShop spendByShop={spendByShop}/>
      </div>
      <PurchaseHistory monthPurchases={monthPurchases} spendMonth={spendMonth} deletePurchase={deletePurchase} retailers={retailers}/>
    </div>
  );
}
