import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { NormalizedPurchaseForm } from './NormalizedPurchaseForm.jsx';
import { PurchaseCorrectionForm, purchaseCorrectionStock } from './PurchaseCorrectionForm.jsx';
import { Plus, Wallet, Trash2, Camera, ChevronLeft, ChevronRight, CalendarDays, BarChart3, Coins, ShoppingCart } from 'lucide-react';
import { PURCHASE_SHOPS } from '../../constants/shops.js';
import { shiftMonth, today } from '../../utils/dates.js';
import { createSpendingPresentation } from './spendingPresentation.js';
import { shopKeys, shopColor } from '../../utils/shops.js';
import { badgeStyle } from '../../components/ui/presentation.js';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { ShoppingForecast } from '../shopping/ShoppingForecast.jsx';
import { FoodBudget } from './FoodBudget.jsx';
import { SpendingPriceTrends } from '../pricing/PriceAnalysis.jsx';
import { budgetMonthRange } from './budgetAnalytics.js';
import { confirmedSpendingSnapshot } from './spendingSelectors.js';
import { spendingOverview } from './spendingOverview.js';
import './spending.css';

function PurchaseForm({ purchaseForm, setPurchaseForm, addPurchaseFree, t, formats }) {
  const change = key => e => setPurchaseForm({ ...purchaseForm, [key]: e.target.value });
  return (
    <form className="form-card card" onSubmit={addPurchaseFree}>
      <h2><Plus size={18}/> {t('spending.form.heading')}</h2>
      <div className="form-grid">
        <label>{t('spending.field.date')}<input type="date" value={purchaseForm.date} onChange={change('date')}/></label>
        <label>{t('spending.field.supermarket')}<select value={purchaseForm.shop} onChange={change('shop')}>{alphabeticalLabels(PURCHASE_SHOPS, formats.locale).map(sh => <option key={sh}>{sh}</option>)}</select></label>
        <label>{t('spending.field.amount')}<input inputMode="decimal" placeholder={t('spending.field.amountExample', { amount: formats.formatNumber(54.3, { minimumFractionDigits: 2 }) })} value={purchaseForm.amount} onChange={change('amount')}/></label>
        <label>{t('spending.field.note')}<input placeholder={t('spending.field.noteExample')} value={purchaseForm.note} onChange={change('note')}/></label>
      </div>
      <Button type="submit"><Plus size={16}/> {t('spending.form.save')}</Button>
    </form>
  );
}

function SpendingMetric({ label, value, icon: Icon, children, highlighted = false, formats }) {
  return <div className="stat ux07-metric" data-highlighted={highlighted}>
    <span className="ux07-metric-icon"><Icon size={24} aria-hidden="true"/></span>
    <div><span>{label}</span><b>{Number.isFinite(value) ? formats.formatEur(value) : '–'}</b>{children}</div>
  </div>;
}

function SpendingTrend({ last6, maxMonth, legendShops, spendMonth, t, formats, display }) {
  const [byRetailer, setByRetailer] = useState(false);
  const valid = Number.isFinite(maxMonth) && maxMonth > 0 && last6.every(m => Number.isFinite(m.total) && m.total >= 0 && Object.values(m.byShop).every(v => Number.isFinite(v) && v >= 0));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, maxMonth) / 4));
  const step = Math.ceil(Math.max(1, maxMonth) / 4 / magnitude) * magnitude;
  const axisMax = step * 4;
  return (
    <section className="card ux07-trend">
      <div className="ux07-chart-heading"><h2>{t('spending.trend.heading')}</h2><Button variant="ghost" aria-pressed={byRetailer} onClick={() => setByRetailer(!byRetailer)}>{t('spending.trend.byRetailer')}</Button></div>
      {!valid ? <p role="alert">{t('spending.trend.invalid')}</p> : !last6.some(m => m.total > 0) ? <p className="muted">{t('spending.trend.empty')}</p> : <>
        <div className="ux07-chart-layout">
          <div className="ux07-chart-axis" aria-hidden="true">{[4,3,2,1,0].map(tick => <span key={tick}>{formats.formatEur(tick * step)}</span>)}</div>
          <div className="ux07-chart" aria-label={t('spending.trend.label')} role="group">
            {last6.map(mm => (
              <div className="ux07-chart-column" key={mm.ym}>
                <small className="ux07-chart-value">{formats.formatEur(mm.total)}</small>
                <div className="ux07-chart-track">
                  <div className="ux07-chart-bar" data-current={mm.ym === spendMonth} data-retailers={byRetailer} style={{ height: `${Math.min(100, Math.max(0, mm.total / axisMax * 100))}%` }} title={Object.entries(mm.byShop).map(([sh,v]) => t('spending.trend.retailerAmount', { shop: sh, amount: formats.formatEur(v) })).join('\n') || '–'}>
                    {byRetailer && shopKeys(mm.byShop).map(sh => <div key={sh} style={{ flex: mm.byShop[sh], background: shopColor(sh) }}/>) }
                  </div>
                </div>
                <small>{display.monthShort(mm.ym)}</small>
              </div>
            ))}
          </div>
        </div>
        {byRetailer && <div className="ux07-chart-legend">{legendShops.map(sh => <small key={sh}><span style={{ background: shopColor(sh) }}/>{sh}</small>)}</div>}
      </>}
    </section>
  );
}

function SpendingByShop({ spendByShop, t, formats, display }) {
  const total = spendByShop.reduce((sum, [, value]) => sum + value, 0);
  const valid = Number.isFinite(total) && spendByShop.every(([, value]) => Number.isFinite(value) && value >= 0);
  const segments = valid && total > 0 ? spendByShop.map(([shop, amount], index) => {
    const start = spendByShop.slice(0, index).reduce((sum, [, value]) => sum + value, 0) / total * 100;
    return `${shopColor(shop)} ${start}% ${start + amount / total * 100}%`;
  }).join(', ') : '';
  return <section className="card ux07-shop-summary">
    <h2>{t('spending.distribution.heading')}</h2>
    <p className="muted ux07-shop-caption">{t('spending.distribution.description')}</p>
    {!valid ? <p role="alert">{t('spending.distribution.invalid')}</p> : total <= 0 ? <p className="muted">{t('spending.distribution.empty')}</p> : <div className="ux07-distribution">
      <div className="ux07-donut" style={{ background: `conic-gradient(${segments})` }} aria-hidden="true"><div><small>{t('spending.header.title')}</small><strong>{formats.formatEur(total)}</strong></div></div>
      <div className="ux07-distribution-legend">{spendByShop.map(([shop, amount]) => <div key={shop} className="ux07-shop-line">
        <span className="ux07-shop-dot" style={{ background: shopColor(shop) }}/><span>{shop}</span><b>{formats.formatEur(amount)}</b><small>{t('spending.distribution.percent', { amount: display.percent(amount / total * 100) })}</small>
      </div>)}</div>
    </div>}
  </section>;
}

function PurchaseHistory({ monthPurchases, spendMonth, deletePurchase, onVoidExpense, voidedExpenses, isV2 = false, retailers: retailerRecords = [], t, formats, display }) {
  const [retailer, setRetailer] = useState('');
  const retailerNames = new Map(retailerRecords.map(record => [record.id, record.name]));
  monthPurchases = monthPurchases.map(purchase => Number.isSafeInteger(purchase.totalCents) ? {
    ...purchase,
    normalized: true,
    shop: retailerNames.get(purchase.retailerId) ?? (purchase.store || 'Andere'),
    name: purchase.description || t('spending.history.unnamed'),
    displayShop: retailerNames.get(purchase.retailerId) ?? (purchase.store || t('spending.history.unknownMarket')),
    qty: 1,
    price: purchase.totalCents / 100,
    saving: (purchase.lines ?? []).reduce((sum, line) => sum + (line.savingsCents ?? 0), 0) / 100
  } : purchase);
  const retailers = [...new Set(monthPurchases.map(p => p.shop))];
  const selectedRetailer = retailers.includes(retailer) ? retailer : '';
  const visible = selectedRetailer ? monthPurchases.filter(p => p.shop === selectedRetailer) : monthPurchases;
  return <section className="card ux07-purchases">
    <div className="ux07-history-header"><h2>{t('spending.history.heading', { month: display.monthLong(spendMonth), count: display.number(monthPurchases.length) })}</h2>
      <label className="ux07-history-filter">{t('spending.history.market')}<select value={selectedRetailer} onChange={e => setRetailer(e.target.value)}><option value="">{t('spending.history.allMarkets')}</option>{alphabeticalLabels(retailers, formats.locale, shop => monthPurchases.find(purchase => purchase.shop === shop)?.displayShop ?? shop).map(shop => <option key={shop} value={shop}>{monthPurchases.find(purchase => purchase.shop === shop)?.displayShop ?? shop}</option>)}</select></label>
    </div>
    {!monthPurchases.length ? <p role="status" className="muted">{t('spending.history.empty')}</p> : <table className="ux07-purchase-table" aria-label={t('spending.history.label')} role="table">
      <thead><tr><th scope="col">{t('spending.history.dateSort')}</th><th scope="col">{t('spending.field.description')}</th><th scope="col">{t('spending.history.market')}</th><th scope="col">{t('spending.history.amount')}</th><th scope="col">{t('spending.history.actions')}</th></tr></thead>
      <tbody>{visible.map(x => <tr key={x.id}>
        <td data-label={t('spending.field.date')}>{formats.formatDate(x.date)}</td>
        <th scope="row"><div className="ux07-purchase-name"><Wallet size={19} aria-hidden="true"/><span>{x.qty > 1 ? t('spending.history.quantityName', { count: display.number(x.qty), name: x.name }) : x.name}{x.saving > 0 && <small style={badgeStyle('info')}>{t('spending.history.saved', { amount: formats.formatEur(x.saving) })}</small>}</span></div></th>
        <td data-label={t('spending.history.market')}><span className="ux07-retailer-tag"><span style={{ background: shopColor(x.shop) }}/>{x.displayShop ?? x.shop}</span></td>
        <td data-label={t('spending.history.amount')}><b>{formats.formatEur(x.price * x.qty)}</b>{x.invoice && <small className="muted" style={{display:'block'}}>{t('receipts.invoice.paymentSplit',{bonus:formats.formatEur(x.invoice.bonusCents/100),card:formats.formatEur(x.invoice.cardCents/100)})}</small>}</td>
        <td>{x.normalized && voidedExpenses?.has(x.id)
          ? <small role="status">{t('spending.correction.voided')}</small>
          : x.normalized && onVoidExpense && Array.isArray(x.lines)
            ? <IconButton label={t('spending.correction.title')} onClick={() => onVoidExpense(x.id)}><Trash2 size={16}/></IconButton>
            : null}
          {!isV2 && !x.normalized && <IconButton label={t('spending.history.delete')} onClick={() => deletePurchase(x.id)}><Trash2 size={16}/></IconButton>}</td>
      </tr>)}</tbody>
    </table>}
  </section>;
}

export function SpendingView({ spendMonth, setSpendMonth, spendTotal, saveTotal, monthPurchases, purchases,
  last6, maxMonth, legendShops, spendByShop, purchaseForm, setPurchaseForm,
  addPurchaseFree, deletePurchase, onScanReceipt, receiptDisabled, retailers = [], onNormalizedPurchase, normalizedData, onVoidExpense, voidedExpenses,
  budgetClient, budgetScope, expensesConfirmed, confirmedSpendingData, priceHistory, recipeCostContext, forecastData, forecastContext, forecastItems, forecastPurchases, onNavigateShopping, viewMode, onViewModeChange, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const display = createSpendingPresentation(formats);
  const [localMode, setLocalMode] = useState('purchases');
  const mode = viewMode ?? localMode;
  const setMode = onViewModeChange ?? setLocalMode;
  const normalized = normalizedData?.storageVersion === 2 || Boolean(onNormalizedPurchase) || purchases.some(purchase => Number.isSafeInteger(purchase.totalCents));
  const supportsInvoice = normalizedData?.storageVersion === 2;
  const [normalizedFormOpen, setNormalizedFormOpen] = useState(false);
  const [correction, setCorrection] = useState(null);
  const [formOpen, setFormOpen] = useState(() => Boolean(purchaseForm.amount || purchaseForm.note));
  const confirmedView = normalizedData?.storageVersion === 2 && confirmedSpendingData !== undefined;
  const confirmedLedger = confirmedView ? confirmedSpendingSnapshot(confirmedSpendingData, normalizedData.householdId,
    voidedExpenses, expensesConfirmed, spendMonth) : null;
  // Do not display optimistic pending V2 rows as money already spent.
  if (confirmedView) {
    ({ spendTotal, saveTotal, monthPurchases, purchases, last6, maxMonth, legendShops, spendByShop } =
      confirmedLedger ?? { spendTotal: NaN, saveTotal: NaN, monthPurchases: [], purchases: [], last6: [], maxMonth: 1, legendShops: [], spendByShop: [] });
  }
  const { previousTotal, comparison, year, days, weeklyAverage, yearTotal } = spendingOverview({ spendMonth, spendTotal, last6, purchases, currentDate: today() });
  const purchaseCount = monthPurchases.filter(purchase => !voidedExpenses?.has(purchase.id)).length;
  function toggleRegister() {
    setMode('purchases');
    if (normalized) setNormalizedFormOpen(!normalizedFormOpen);
    else setFormOpen(!formOpen);
  }
  return (
    <div className="ux07-spending">
      <div className="page-title ux07-spending-title">
        <div><p className="eyebrow">{t('spending.header.eyebrow')}</p><h1>{t('spending.header.title')}</h1></div>
        <div className="ux07-spending-actions">
          <Button disabled={receiptDisabled} onClick={onScanReceipt} aria-describedby={supportsInvoice ? 'spending-receipt-hint' : undefined}><Camera size={17} aria-hidden="true"/> {t('spending.header.scan')}</Button>
          <Button variant="outline" aria-expanded={normalized ? normalizedFormOpen : formOpen} disabled={normalized && (!onNormalizedPurchase || !normalizedData)} onClick={toggleRegister}><Plus size={16} aria-hidden="true"/> {t('spending.form.heading')}</Button>
          {supportsInvoice && <small className="muted ux07-receipt-hint" id="spending-receipt-hint">{t('spending.view.receiptHint')}</small>}
        </div>
      </div>
      <div className="ux07-spending-modes" role="group" aria-label={t('spending.view.label')}>
        <Button type="button" variant="outline" aria-pressed={mode === 'purchases'} onClick={() => setMode('purchases')}>
          <ShoppingCart size={17} aria-hidden="true"/>{t('spending.view.purchases')}
        </Button>
        <Button type="button" variant="outline" aria-pressed={mode === 'analysis'} onClick={() => setMode('analysis')}>
          <BarChart3 size={17} aria-hidden="true"/>{t('spending.view.analysis')}
        </Button>
      </div>
      {normalized && normalizedFormOpen && normalizedData && onNormalizedPurchase && <NormalizedPurchaseForm
        t={t} formats={formats} data={normalizedData}
        onCancel={() => setNormalizedFormOpen(false)}
        onSubmit={async request => {
          const accepted = await onNormalizedPurchase(request);
          if (accepted === false) throw new Error(t('spending.validation.failed'));
          setNormalizedFormOpen(false);
        }}/>}
      {!normalized && formOpen && <PurchaseForm t={t} formats={formats} purchaseForm={purchaseForm} setPurchaseForm={setPurchaseForm} addPurchaseFree={addPurchaseFree}/>}
      {correction && normalizedData?.householdId === correction.householdId && onVoidExpense && !voidedExpenses?.has(correction.purchase.id) &&
        <PurchaseCorrectionForm key={correction.purchase.id} t={t} formats={formats}
          purchase={correction.purchase} rows={correction.rows} onCancel={() => setCorrection(null)}
          onSubmit={async request => {
            const accepted = await onVoidExpense(request);
            if (accepted) setCorrection(null);
            return accepted;
          }}/>}
      <div className="ux07-month-strip">
      <div className="ux07-month">
        <IconButton label={t('spending.month.previous')} onClick={() => setSpendMonth(shiftMonth(spendMonth, -1))}><ChevronLeft size={18}/></IconButton>
        <b aria-live="polite">{display.monthWithYear(spendMonth)}</b>
        <IconButton label={t('spending.month.next')} onClick={() => setSpendMonth(shiftMonth(spendMonth, 1))}><ChevronRight size={18}/></IconButton>
      </div>
      {mode === 'purchases' && (!confirmedView || confirmedLedger) && <div className="ux07-purchase-overview">
        <div><small>{t('spending.overview.current')}</small>
          <strong>{Number.isFinite(spendTotal) ? formats.formatEur(spendTotal) : '–'}</strong></div>
        <small>{t('spending.overview.purchases', { count: display.number(purchaseCount) })}</small>
      </div>}
      </div>
      <section className="ux07-view-panel" hidden={mode !== 'analysis'} aria-label={t('spending.view.analysis')}>
      {confirmedView && !confirmedLedger && !(supportsInvoice && budgetClient && budgetScope) && <p role="status">{t('budget.loading')}</p>}
      {normalizedData?.storageVersion === 2 && budgetClient && budgetScope && <FoodBudget key={budgetScope} client={budgetClient}
        data={confirmedLedger?.data ?? normalizedData} purchases={purchases} month={spendMonth} confirmed={confirmedView ? Boolean(confirmedLedger) : expensesConfirmed} recipeCostContext={recipeCostContext} t={t} formats={formats}/>}
      {normalizedData?.storageVersion === 2 && forecastContext && budgetScope && <ShoppingForecast key={budgetScope + ":" + forecastContext.enabled}
        data={forecastData} items={forecastItems} context={forecastContext} purchases={forecastPurchases}
        budgetMonth={spendMonth} destination="shopping" onNavigate={onNavigateShopping} t={t} formats={formats}/>}
      {normalizedData?.storageVersion === 2 && priceHistory !== undefined && <SpendingPriceTrends
        observations={priceHistory} products={confirmedSpendingData?.products ?? []}
        end={spendMonth >= today().slice(0, 7) ? today() : budgetMonthRange(spendMonth).to} t={t} formats={formats}/>}
      {(!confirmedView || confirmedLedger) && <>
      <div className="stats ux07-spending-stats">
        <SpendingMetric formats={formats} label={t('spending.overview.current')} value={spendTotal} icon={ShoppingCart} highlighted>
          <small>{t('spending.overview.purchases', { count: display.number(purchaseCount) })}</small>
          {Number.isFinite(comparison) && <small className="ux07-month-comparison" title={t('spending.overview.comparisonHint')}>{t('spending.overview.comparison', { amount: display.percent(comparison, comparison > 0) })}</small>}
        </SpendingMetric>
        <SpendingMetric formats={formats} label={t('spending.overview.previous')} value={previousTotal} icon={CalendarDays}/>
        <SpendingMetric formats={formats} label={t('spending.overview.weekly')} value={weeklyAverage} icon={BarChart3}><small>{t('spending.overview.days', { count: display.number(days) })}</small></SpendingMetric>
        <SpendingMetric formats={formats} label={t('spending.overview.year', { year: display.number(year) })} value={yearTotal} icon={Coins}/>
        <div className="ux07-savings"><span>{t('spending.overview.saving')}</span><strong>{formats.formatEur(saveTotal)}</strong></div>
      </div>
      <div className="ux07-spending-grid">
        <SpendingTrend t={t} formats={formats} display={display} last6={last6} maxMonth={maxMonth} legendShops={legendShops} spendMonth={spendMonth}/>
        <SpendingByShop t={t} formats={formats} display={display} spendByShop={spendByShop}/>
      </div>
      </>}
      </section>
      <section className="ux07-view-panel" hidden={mode !== 'purchases'} aria-label={t('spending.view.purchases')}>
      {confirmedView && !confirmedLedger ? <p role="status">{t('budget.loading')}</p> : <PurchaseHistory isV2={normalizedData?.storageVersion === 2} onVoidExpense={onVoidExpense && normalizedData ? id => {
        const purchase = normalizedData.purchases.find(record => record.id === id);
        if (purchase && Array.isArray(purchase.lines)) setCorrection({
          householdId: normalizedData.householdId, purchase,
          rows: purchaseCorrectionStock(normalizedData, purchase, (key, values) =>
            t(key === 'locations.cabinet' ? 'spending.correction.cabinet' : 'spending.correction.refrigerator', values))
        });
      } : undefined} voidedExpenses={voidedExpenses} t={t} formats={formats} display={display} monthPurchases={monthPurchases} spendMonth={spendMonth} deletePurchase={deletePurchase} retailers={retailers}/>}
      </section>
    </div>
  );
}
