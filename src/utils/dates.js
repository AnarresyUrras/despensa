const today = () => {
  const n = new Date();
  return new Date(n.getTime() - n.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10);
};
const daysSince = d => Math.floor(
  (Date.now() - new Date(d + 'T00:00:00').getTime()) / 86400000
);
const daysUntil = d => Math.round(
  (new Date(d + 'T00:00:00').getTime() -
    new Date(today() + 'T00:00:00').getTime()) / 86400000
);
const fmtDate = d =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('de-DE') : '';
const fmtDateTime = iso =>
  new Date(iso).toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });

const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10);
};
const localDay = iso => {
  const t = new Date(iso);
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10);
};

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const dayLabel = iso => {
  const d = new Date(iso + 'T00:00:00');
  return `${WEEKDAYS[d.getDay()]}, ${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}`;
};
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = ym => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
};
const monthShort = ym => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'short' });
};

export { today, daysSince, daysUntil, fmtDate, fmtDateTime, addDays, localDay, dayLabel, shiftMonth, monthLabel, monthShort };
