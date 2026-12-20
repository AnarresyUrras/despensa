import { daysSince, daysUntil } from './dates.js';

const ageKey = d => {
  const n = daysSince(d);
  return n > 180 ? 'old' : n > 90 ? 'mid' : 'new';
};

const expiryStatus = d => {
  if (!d) return null;
  const days = daysUntil(d);
  return days <= 14 ? { kind: days <= 3 ? 'bad' : 'warn', days } : null;
};

// Keep legacy German consumers unchanged until their own UI is migrated.
const expiryInfo = d => {
  const status = expiryStatus(d);
  if (!status) return null;
  const { kind, days } = status;
  const text = days < 0 ? `abgelaufen (${-days} T.)`
    : days === 0 ? 'läuft heute ab' : `noch ${days} T.`;
  return { kind, text };
};

export { ageKey, expiryInfo, expiryStatus };
