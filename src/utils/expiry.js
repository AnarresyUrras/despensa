import { daysSince, daysUntil } from './dates.js';

const ageKey = d => {
  const n = daysSince(d);
  return n > 180 ? 'old' : n > 90 ? 'mid' : 'new';
};

const expiryInfo = d => {
  if (!d) return null;
  const n = daysUntil(d);
  if (n < 0) return { kind: 'bad', text: `abgelaufen (${-n} T.)` };
  if (n === 0) return { kind: 'bad', text: 'läuft heute ab' };
  if (n <= 3) return { kind: 'bad', text: `noch ${n} T.` };
  if (n <= 14) return { kind: 'warn', text: `noch ${n} T.` };
  return null;
};

export { ageKey, expiryInfo };
