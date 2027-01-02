import { alphabetical } from '../../utils/alphabetical.js';
import { useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { EXPENSE_GROUPS } from './budgetAnalytics.js';

const GROUPS = ['food', 'pets', 'household', 'other', 'unclassified', 'coupon'];

function groupOptions(t) {
  return ['unclassified', ...EXPENSE_GROUPS].map(group => <option key={group} value={group}>{t('budget.group.' + group)}</option>);
}

export function CategoryClassificationEditor({ categories, classification, setClassification, t, formats }) {
  return <details>
    <summary>{t('budget.classifyCategories')}</summary>
    <p className="muted">{t('budget.classifyHint')}</p>
    <div className="budget-fields">
      {alphabetical(categories, formats?.locale).map(category => <label key={category.id}>{category.name}
        <select value={classification.categories[category.id] ?? 'unclassified'} onChange={event => {
          const value = event.target.value;
          setClassification(previous => {
            const categories = { ...previous.categories };
            if (value === 'unclassified') delete categories[category.id];
            else categories[category.id] = value;
            return { ...previous, categories };
          });
        }}>{groupOptions(t)}</select>
      </label>)}
    </div>
  </details>;
}

export function ExpenseBreakdown({ report, snapshot, save, saving, t, formats }) {
  const [dimension, setDimension] = useState('categories');
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('');
  const entries = dimension === 'groups' ? GROUPS.map(id => report.groups.find(group => group.id === id) ?? { id, amountCents: 0 }) : report[dimension];
  const visible = selected === null ? [] : report.detailRows.filter(row =>
    (dimension === 'groups' ? row.group : dimension === 'shops' ? row.shop : dimension === 'products' ? row.productId : row.categoryId) === selected);
  const name = row => dimension === 'groups' ? t('budget.group.' + row.id) : row.label || t('budget.' + (row.id === 'coupon' ? 'coupon' : 'unclassified'));
  const max = Math.max(1, ...entries.map(row => Math.abs(row.amountCents)));
  async function classify(row, group) {
    if (saving || !row.canClassifyExpense) return;
    const previous = snapshot.settings.classification ?? { categories: {}, expenses: {} };
    const expenses = { ...previous.expenses };
    if (group === 'unclassified') delete expenses[row.key];
    else expenses[row.key] = group;
    setStatus(await save({ ...snapshot.settings, classification: { ...previous, expenses } }, snapshot.revision));
  }
  return <section className="budget-breakdown" aria-label={t('budget.breakdown')}>
    <h3>{t('budget.breakdown')}</h3>
    <div className="budget-filter-buttons" role="group" aria-label={t('budget.breakdown')}>
      {['groups', 'categories', 'shops', 'products'].map(key => <Button key={key} type="button" variant={dimension === key ? 'secondary' : 'outline'}
        aria-pressed={dimension === key} onClick={() => { setDimension(key); setSelected(null); }}>{t('budget.' + key)}</Button>)}
    </div>
    {entries.length === 0 && <p className="muted">{t('budget.noExpenses')}</p>}
    {entries.map(row => <button key={row.id} type="button" className="budget-breakdown-row" aria-pressed={selected === row.id}
      onClick={() => setSelected(selected === row.id ? null : row.id)}>
      <span>{name(row)}</span><strong>{formats.formatEur(row.amountCents / 100)}</strong>
      <span aria-hidden="true" className="budget-breakdown-track"><span style={{ width: Math.abs(row.amountCents) / max * 100 + '%' }}/></span>
    </button>)}
    {selected !== null && <section aria-label={t('budget.drilldown')}>
      <h3>{t('budget.drilldown')}</h3>
      {visible.length === 0 && <p className="muted">{t('budget.noExpenses')}</p>}
      <ul className="budget-items">
        {visible.map((row, i) => <li key={row.key + ':' + i}>
          <div><strong>{row.name || t('budget.' + (row.group === 'coupon' ? 'coupon' : 'unclassified'))}</strong>
            <small>{formats.formatDate(row.date)} · {row.shop || '–'} · {t('budget.group.' + row.group)}</small>
            {Number.isSafeInteger(row.packageCount) && row.packageCount > 0 && Number.isFinite(row.packSize) && row.packSize > 0 &&
              ['g', 'ml', 'pieces'].includes(row.packUnit) && <small>{formats.formatNumber(row.packageCount)} × {formats.formatNumber(row.packSize)} {t('budget.unit.' + row.packUnit)}</small>}</div>
          <strong>{formats.formatEur(row.amountCents / 100)}</strong>
          {row.canClassifyExpense && <label>{t('budget.classifyExpense')}
            <select aria-label={t('budget.classifyExpense') + ': ' + (row.name || row.date)} disabled={saving} value={row.group}
              onChange={event => void classify(row, event.target.value)}>{groupOptions(t)}</select>
          </label>}
        </li>)}
      </ul>
      {status && status !== 'saved' && <p role="alert">{t('budget.' + status)}</p>}
    </section>}
  </section>;
}
