import { alphabetical } from '../../utils/alphabetical.js';
import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { shiftMonth, today } from '../../utils/dates.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { CategoryClassificationEditor, ExpenseBreakdown } from './ExpenseBreakdown.jsx';
import { estimateRecipeCost } from '../recipes/recipeCost.js';
import { useFoodBudgetSettings } from './useFoodBudgetSettings.js';
import {
  aggregateBudgetPurchases, basketComparison, basketEstimate, budgetCsv, budgetMonthRange,
  budgetProgress, hypotheticalAvoidedCost, inventoryEstimate, parseBudgetCents,
  recipeEstimate, recordedPriceIndex, validRange, wasteEstimate, spendingProjection
} from './budgetAnalytics.js';
import './foodBudget.css';

function costValue(formats, cents) {
  return Number.isSafeInteger(cents) ? formats.formatEur(cents / 100) : '–';
}

function CostSummary({ result, t, formats }) {
  return <div className="budget-cost">
    <strong>{costValue(formats, result.amountCents)}</strong>
    <small>{t('budget.coverage', { priced: result.priced, total: result.count, stale: result.stale })}</small>
    {result.partial > 0 && <small>{t('budget.partialQuantity')}</small>}
    {result.count > 0 && !result.complete && <small>{t('budget.partialValue')}</small>}
    {result.lines.some(line => line.status !== 'priced' || line.partial) && <details>
      <summary>{t('budget.missingDetails')}</summary><ul>
        {result.lines.filter(line => line.status !== 'priced' || line.partial).map((line, index) => <li key={index}>{line.name || '–'}: {t(line.status === 'stale' ? 'budget.stalePrice' : line.status === 'missing' ? 'budget.noPrice' : 'budget.partialQuantity')}</li>)}
      </ul>
    </details>}
  </div>;
}

function ProductEntry({ products, t, onAdd, waste, disabled, locale }) {
  const [id, setId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const product = products.find(x => x.id === id);
  const raw = amount.trim().replace(',', '.');
  const quantity = /^\d+(?:\.\d+)?$/u.test(raw) ? Number(raw) : NaN;
  const valid = product && quantity > 0 && quantity <= 1000000000 &&
    (product.packUnit !== 'pieces' || Number.isSafeInteger(quantity)) && (!waste || validRange(date, date));
  return <div className="budget-fields">
    <label>{t('budget.product')}<select value={id} onChange={event => { setId(event.target.value); setAmount(''); }}>
      <option value="">{t('budget.chooseProduct')}</option>
      {alphabetical(products, locale).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>{t('budget.quantity', { unit: product ? t('budget.unit.' + product.packUnit) : '–' })}
      <input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)}/>
    </label>
    {waste && <label>{t('budget.wasteDate')}<input type="date" value={date} onChange={event => setDate(event.target.value)}/></label>}
    <Button type="button" variant="outline" disabled={!valid || disabled} onClick={() => {
      onAdd({ productId: product.id, name: product.name.slice(0, 200), quantity, unit: product.packUnit,
        ...(waste ? { date, id: crypto.randomUUID() } : {}) });
      setAmount('');
      setId('');
    }}>{t(waste ? 'budget.addWaste' : 'budget.addBasket')}</Button>
  </div>;
}

function BudgetEditor({ snapshot, currentRevision, month, products, categories, saving, save, cancel, t, formats }) {
  const [monthly, setMonthly] = useState(() => Object.hasOwn(snapshot.settings.monthly, month) ? String(snapshot.settings.monthly[month] / 100) : '');
  const [meal, setMeal] = useState(() => snapshot.settings.mealCents === null ? '' : String(snapshot.settings.mealCents / 100));
  const [basket, setBasket] = useState(() => [...snapshot.settings.basket]);
  const [waste, setWaste] = useState(() => [...snapshot.settings.waste]);
  const [classification, setClassification] = useState(() => snapshot.settings.classification ?? { categories: {}, expenses: {} });
  const [error, setError] = useState('');
  const eligible = products.filter(x => ['g', 'ml', 'pieces'].includes(x.packUnit) && x.packSize > 0);
  const latest = currentRevision === snapshot.revision;
  async function submit(event) {
    event.preventDefault();
    let next;
    try {
      const amount = parseBudgetCents(monthly);
      const months = { ...snapshot.settings.monthly };
      if (amount === null) delete months[month];
      else months[month] = amount;
      next = { monthly: months, mealCents: parseBudgetCents(meal), basket, waste,
        ...((snapshot.settings.classification || Object.keys(classification.categories).length || Object.keys(classification.expenses).length) ? { classification } : {}) };
    } catch { setError('invalidMoney'); return; }
    const result = await save(next, snapshot.revision);
    if (result === 'saved') cancel();
    else setError(result);
  }
  return <form className="budget-editor" aria-label={t('budget.settings')} onSubmit={submit}>
    <fieldset disabled={saving}>
      <legend>{t('budget.settings')}</legend>
      <p className="muted">{t('budget.settingsHint')}</p>
      <label>{t('budget.monthlyAmount')}<input inputMode="decimal" value={monthly} onChange={event => setMonthly(event.target.value)}/></label>
      <label>{t('budget.comparableAmount')}<input inputMode="decimal" value={meal} onChange={event => setMeal(event.target.value)}/></label>
      <CategoryClassificationEditor categories={categories ?? []} classification={classification} setClassification={setClassification} t={t} formats={formats}/>
      <h3>{t('budget.basket')}</h3>
      <p className="muted">{t('budget.basketHint')}</p>
      <ul className="budget-list">
        {basket.map(entry => <li key={entry.productId}><span>{entry.name} · {formats.formatNumber(entry.quantity)} {t('budget.unit.' + entry.unit)}</span>
          <Button type="button" variant="ghost" onClick={() => setBasket(previous => previous.filter(x => x.productId !== entry.productId))}>{t('budget.remove', { name: entry.name })}</Button></li>)}
      </ul>
      <ProductEntry locale={formats.locale} products={eligible.filter(x => !basket.some(entry => entry.productId === x.id))} t={t} disabled={basket.length >= 30}
        onAdd={entry => setBasket(previous => [...previous, entry])}/>
      <h3>{t('budget.waste')}</h3>
      <p className="muted">{t('budget.wasteHint')}</p>
      <ul className="budget-list">
        {waste.map(entry => <li key={entry.id}><span>{formats.formatDate(entry.date)} · {entry.name} · {formats.formatNumber(entry.quantity)} {t('budget.unit.' + entry.unit)}</span>
          <Button type="button" variant="ghost" onClick={() => setWaste(previous => previous.filter(x => x.id !== entry.id))}>{t('budget.remove', { name: entry.name })}</Button></li>)}
      </ul>
      <ProductEntry locale={formats.locale} products={eligible} waste t={t} disabled={waste.length >= 500} onAdd={entry => setWaste(previous => [...previous, entry])}/>
    </fieldset>
    {(!latest || error) && <p role="alert">{t('budget.' + (!latest ? 'conflict' : error))}</p>}
    <div className="budget-actions">
      <Button type="submit" disabled={!latest || saving}>{t(saving ? 'common.actions.saving' : 'common.actions.save')}</Button>
      <Button type="button" variant="secondary" disabled={saving} onClick={cancel}>{t('common.actions.cancel')}</Button>
    </div>
  </form>;
}

function exportReport({ range, report, waste, formats, t }) {
  const money = cents => cents / 100;
  // Amount is numeric text generated internally; user-provided data is escaped
  // by budgetCsv. Keep labels and selected dates in the exported summary.
  const rows = [[t('budget.csvType'), t('budget.csvDate'), t('budget.csvShop'), t('budget.csvDescription'), t('budget.csvAmount')],
    [t('budget.range'), range.from, '', range.to, ''],
    [t('budget.cashTotal'), '', '', '', money(report.totalCents)],
    [t('budget.recordedSavings'), '', '', '', money(report.savingsCents)],
    ...report.rows.map(row => [t(row.itemized ? 'budget.itemized' : 'budget.unclassified'), row.date, row.shop, row.description, money(row.totalCents)]),
    ...report.categories.map(row => [t('budget.categories'), '', '', row.label || t(row.id === 'coupon' ? 'budget.coupon' : 'budget.unclassified'), money(row.amountCents)]),
    ...report.groups.map(row => [t('budget.groups'), '', '', t('budget.group.' + row.id), money(row.amountCents)]),
    ...report.products.map(row => [t('budget.products'), '', '', row.label || t('budget.' + (row.id === 'coupon' ? 'coupon' : 'unclassified')), money(row.amountCents)]),
    ...report.shops.map(row => [t('budget.shops'), '', row.label || t('budget.unclassified'), '', money(row.amountCents)]),
    ...waste.lines.map(row => [t('budget.waste'), row.date, '', row.name, row.amountCents === null ? t('budget.noPrice') : money(row.amountCents)])];
  const url = URL.createObjectURL(new Blob([budgetCsv(rows, formats.locale)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'squiroo-budget-' + range.from + '-' + range.to + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser time to initiate the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FoodBudget({ client, data, purchases, month, confirmed, recipeCostContext, t, formats }) {
  const { snapshot, problem, saving, save, retry } = useFoodBudgetSettings(client, data.householdId);
  const [editing, setEditing] = useState(null);
  const [customRange, setCustomRange] = useState(null);
  const [recipeId, setRecipeId] = useState('');
  const [servingInput, setServingInput] = useState('');
  const index = useMemo(() => recordedPriceIndex(purchases), [purchases]);
  const now = today();
  if (!snapshot || problem || !confirmed) return <section className="card food-budget">
    <h2>{t('budget.heading')}</h2>
    <p role={problem ? 'alert' : 'status'}>{t(problem ? 'budget.unavailable' : 'budget.loading')}</p>
    {problem && <Button variant="outline" onClick={retry}>{t('budget.retry')}</Button>}
  </section>;

  const settings = snapshot.settings;
  const defaultRange = budgetMonthRange(month);
  const range = customRange ?? defaultRange;
  const monthlyReport = aggregateBudgetPurchases(data, purchases, defaultRange.from, defaultRange.to, settings.classification);
  const budget = settings.monthly[month] ?? null;
  const progress = budgetProgress(monthlyReport?.foodTotalCents, budget);
  const report = aggregateBudgetPurchases(data, purchases, range.from, range.to, settings.classification);
  const monthFormat = new Intl.DateTimeFormat(formats.locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const projection = spendingProjection(monthlyReport, month, now);
  const comparisonTo = now.slice(0, 7) === month ? now : defaultRange.to;
  const previousMonth = budgetMonthRange(shiftMonth(month, -1));
  const previousYear = budgetMonthRange(shiftMonth(month, -12));
  const sameDay = period => month < now.slice(0, 7) ? period.to : period.from.slice(0, 7) + '-' + String(Math.min(Number(comparisonTo.slice(-2)), Number(period.to.slice(-2)))).padStart(2, '0');
  const comparable = aggregateBudgetPurchases(data, purchases, defaultRange.from, comparisonTo, settings.classification);
  const previousComparable = aggregateBudgetPurchases(data, purchases, previousMonth.from, sameDay(previousMonth), settings.classification);
  const yearComparable = aggregateBudgetPurchases(data, purchases, previousYear.from, sameDay(previousYear), settings.classification);
  const yearStart = month.slice(0, 4) + '-01-01';
  const prevYearStart = previousYear.from.slice(0, 4) + '-01-01';
  const annual = aggregateBudgetPurchases(data, purchases, yearStart, comparisonTo, settings.classification);
  const previousAnnual = aggregateBudgetPurchases(data, purchases, prevYearStart, sameDay(previousYear), settings.classification);
  const diff = (a, b) => month <= now.slice(0, 7) && a && b && !a.incomplete && !b.incomplete &&
    a.rows.length && b.rows.length && Number.isSafeInteger(a.totalCents - b.totalCents) ? a.totalCents - b.totalCents : null;
  const historical = Array.from({ length: 6 }, (_, index) => {
    const ym = shiftMonth(month, index - 5);
    const dates = budgetMonthRange(ym);
    return { ym, total: aggregateBudgetPurchases(data, purchases, dates.from, dates.to, settings.classification)?.foodTotalCents,
      budget: settings.monthly[ym] ?? null };
  });
  const inventory = inventoryEstimate(data, index, now);
  const waste = report ? wasteEstimate(settings.waste, index, range.from, range.to) : null;
  const basketRows = historical.map(({ ym }) => ({ ym, result: basketEstimate(settings.basket, index,
    ym === now.slice(0, 7) ? now : budgetMonthRange(ym).to) })).filter(row => row.ym <= now.slice(0, 7));
  const comparison = basketRows.length > 1 ? basketComparison(basketRows.at(-1).result, basketRows.at(-2).result) : null;
  const recipes = data.freezerMeals.filter(meal => !isFreezerIngredient(meal));
  const recipe = recipes.find(meal => meal.id === recipeId);
  const servings = servingInput ? Number(servingInput) : recipe?.recipeServings;
  const cost = recipe ? (recipeCostContext === undefined ? recipeEstimate(recipe, data, index, now, servings) :
    estimateRecipeCost(recipe, recipeCostContext, servings)) : null;
  return <section className="card food-budget" aria-label={t('budget.heading')}>
    <div className="budget-title"><h2>{t('budget.heading')}</h2>
      <Button variant="outline" onClick={() => setEditing(editing ? null : snapshot)} aria-expanded={Boolean(editing)} disabled={saving}>{t('budget.configure')}</Button>
    </div>
    {editing && <BudgetEditor key={month} snapshot={editing} currentRevision={snapshot.revision} month={month}
      products={data.products} categories={data.categories} saving={saving} t={t} formats={formats} save={save} cancel={() => setEditing(null)}/>}
    <p className="muted">{t('budget.allExpensesHint')}</p>
    <div className="budget-progress" data-over={Boolean(progress?.over)}>
      <span>{t('budget.monthlySpent')} <strong>{costValue(formats, monthlyReport?.totalCents)}</strong></span>
      <span>{t('budget.group.food')} <strong>{costValue(formats, monthlyReport?.foodTotalCents)}</strong></span>
      <span>{t('budget.group.unclassified')} <strong>{costValue(formats, monthlyReport?.unclassifiedCents)}</strong></span>
      {['pets', 'household', 'other'].map(group => <span key={group}>{t('budget.group.' + group)}
        <strong>{costValue(formats, monthlyReport && (monthlyReport.groups.find(row => row.id === group)?.amountCents ?? 0))}</strong></span>)}
      {month === now.slice(0, 7) && <span>{t('budget.projectedTotal')} <strong>{costValue(formats, projection)}</strong>
        <small>{t(projection === null ? 'budget.projectionUnavailable' : 'budget.projectionHint')}</small></span>}
      <span>{t('budget.monthlyBudget')} <strong>{costValue(formats, budget)}</strong></span>
      {progress ? <>
        <span className="budget-balance">{t(progress.over ? 'budget.over' : 'budget.remaining')} <strong>{costValue(formats, Math.abs(progress.remainingCents))}</strong></span>
        <progress value={Math.min(1, progress.fraction)} max="1" aria-label={t('budget.progress')}/>
      </> : <p className="muted">{t('budget.noBudget')}</p>}
    </div>
    {monthlyReport?.incomplete > 0 && <p role="alert">{t('budget.partialLedger')}</p>}
    {monthlyReport?.detailRows.some(row => row.group === 'unclassified' || row.group === 'coupon') &&
      <p className="muted" role="status">{t('budget.partialFoodBalance')}</p>}
    <details className="budget-detail">
      <summary>{t('budget.history')}</summary>
      <dl className="budget-values">
        <div><dt>{t('budget.compareMonth')}</dt><dd>{costValue(formats, diff(comparable, previousComparable))}</dd></div>
        <div><dt>{t('budget.compareYear')}</dt><dd>{costValue(formats, diff(comparable, yearComparable))}</dd></div>
        <div><dt>{t('budget.compareYearToDate')}</dt><dd>{costValue(formats, diff(annual, previousAnnual))}</dd></div>
      </dl>
      <dl className="budget-values">
        {historical.map(row => <div key={row.ym}><dt>{monthFormat.format(new Date(row.ym + '-01T00:00:00Z'))}</dt>
          <dd>{costValue(formats, row.total)} / {costValue(formats, row.budget)}</dd></div>)}
      </dl>
    </details>
    <details className="budget-detail">
      <summary>{t('budget.analysis')}</summary>
      <div className="budget-fields">
        <label>{t('budget.from')}<input type="date" value={range.from} onChange={event => setCustomRange({ ...range, from: event.target.value })}/></label>
        <label>{t('budget.to')}<input type="date" value={range.to} onChange={event => setCustomRange({ ...range, to: event.target.value })}/></label>
        <Button type="button" variant="outline" onClick={() => setCustomRange({ from: month.slice(0, 4) + '-01-01', to: month.slice(0, 4) + '-12-31' })}>{t('budget.selectedYear')}</Button>
        <Button type="button" variant="outline" onClick={() => setCustomRange(budgetMonthRange(shiftMonth(month, -1)))}>{t('budget.previousMonth')}</Button>
        <Button type="button" variant="ghost" onClick={() => setCustomRange(null)}>{t('budget.resetRange')}</Button>
      </div>
      {report ? <>
        <dl className="budget-values">
          <div><dt>{t('budget.cashTotal')}</dt><dd>{costValue(formats, report.totalCents)}</dd></div>
          <div><dt>{t('budget.recordedSavings')}</dt><dd>{costValue(formats, report.savingsCents)}</dd></div>
        </dl>
        {report.incomplete > 0 && <p role="alert">{t('budget.partialLedger')}</p>}
        <p className="muted">{t('budget.accountingHint')}</p>
        <ExpenseBreakdown key={range.from + ':' + range.to} report={report} snapshot={snapshot}
          save={save} saving={saving} t={t} formats={formats}/>
        <h3>{t('budget.waste')}</h3><CostSummary result={waste} t={t} formats={formats}/>
        <Button type="button" variant="outline" onClick={() => exportReport({ range, report, waste, formats, t })}>{t('budget.csv')}</Button>
      </> : <p role="alert">{t('budget.rangeError')}</p>}
    </details>
    <details className="budget-detail">
      <summary>{t('budget.costs')}</summary>
      <p className="muted">{t('budget.priceRule')}</p>
      <h3>{t('budget.inventory')}</h3>
      <CostSummary result={inventory} t={t} formats={formats}/>
      <p className="muted">{t('budget.inventoryHint')}</p>
      <h3>{t('budget.recipe')}</h3>
      <div className="budget-fields">
        <label>{t('budget.recipe')}<select value={recipeId} onChange={event => { setRecipeId(event.target.value); setServingInput(''); }}>
          <option value="">{t('budget.chooseRecipe')}</option>{alphabetical(recipes, formats.locale).map(meal => <option key={meal.id} value={meal.id}>{meal.name}</option>)}
        </select></label>
        {recipe && <label>{t('budget.servings')}<input type="number" min="1" step="1" value={servingInput || recipe.recipeServings || ''}
          onChange={event => setServingInput(event.target.value)}/></label>}
      </div>
      {cost && <>
        <p className="muted">{t('recipeCost.estimateHint')}</p>
        <CostSummary result={cost} t={t} formats={formats}/>
        {cost.usesRecipePackageMeasure && <small>{t(cost.usesApproximateRecipePackageMeasure?'recipeCost.approximatePackageMeasure':'recipeCost.recipePackageMeasure')}</small>}
        {cost.usesPreparedYield && <small>{t('recipeCost.preparedYield')}</small>}
        {cost.usesSpoonWeight && <small>{t('recipeCost.spoonWeight')}</small>}
        {cost.usesAverageItemWeight && <small>{t('recipeCost.averageItemWeight')}</small>}
        {cost.ignoredCount > 0 && <small>{t('recipeCost.excludedCount',{count:formats.formatNumber(cost.ignoredCount)})}</small>}
        <dl className="budget-values">
          <div><dt>{t('budget.perServing')}</dt><dd>{costValue(formats, cost.perServingCents)}</dd></div>
          <div><dt>{t('budget.avoided')}</dt><dd>{costValue(formats, hypotheticalAvoidedCost(cost, settings.mealCents))}</dd></div>
        </dl>
        <p className="muted">{t('budget.hypotheticalHint')}</p>
      </>}
      <h3>{t('budget.basket')}</h3>
      <p className="muted">{t('budget.basketHint')}</p>
      {settings.basket.length === 0 ? <p className="muted">{t('budget.noBasket')}</p> : <>
        <dl className="budget-values">
          {basketRows.map(row => <div key={row.ym}><dt>{row.ym}</dt><dd><CostSummary result={row.result} t={t} formats={formats}/></dd></div>)}
          <div><dt>{t('budget.priceChange')}</dt><dd>{costValue(formats, comparison)}</dd></div>
        </dl>
      </>}
    </details>
  </section>;
}
