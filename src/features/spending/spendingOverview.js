import { shiftMonth } from '../../utils/dates.js';

// Presentation summaries of recorded transactions, not estimates of future spending.
export function spendingOverview({ spendMonth, spendTotal, last6, purchases, currentDate }) {
  const previousTotal = last6.find(m => m.ym === shiftMonth(spendMonth, -1))?.total;
  const comparison = previousTotal > 0 && Number.isFinite(previousTotal) && Number.isFinite(spendTotal)
    ? (spendTotal - previousTotal) / previousTotal * 100 : null;
  const [year, month] = spendMonth.split('-').map(Number);
  const days = currentDate.slice(0, 7) === spendMonth
    ? Number(currentDate.slice(8, 10)) : new Date(year, month, 0).getDate();
  const weeklyAverage = spendTotal / days * 7;
  const yearTotal = purchases.filter(p => p.date.slice(0, 4) === String(year))
    .reduce((sum, p) => sum + (Number.isSafeInteger(p.totalCents) ? p.totalCents / 100 : p.price * p.qty), 0);
  return { previousTotal, comparison, year, days, weeklyAverage, yearTotal };
}
