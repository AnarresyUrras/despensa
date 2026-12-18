import { dispatch } from './resend.mjs';
import { renderRestockEmail } from './template.mjs';

// Server-only delivery protocol. No caller-supplied recipient or message.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[0-9a-f]{64}$/;
const emailPattern = /^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/;
const outcomes = new Set(['sent', 'rejected', 'uncertain']);
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

async function authorized(expected, provided) {
  if (!tokenPattern.test(expected ?? '') || !tokenPattern.test(provided ?? '')) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([expected, provided].map(async value =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const clean = (value, limit) => String(value ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, limit);
const number = value => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 }).format(value);

function formatDigest(digest, appUrl, fullHtml = false) {
  if (!digest || typeof digest.reservationId !== 'string' || !uuid.test(digest.reservationId) || typeof digest.email !== 'string' ||
      digest.email.length > 254 || !emailPattern.test(digest.email) ||
      !Array.isArray(digest.items) || !digest.items.length || digest.items.length > 100) throw new Error('Invalid digest');
  const items = digest.items.map(item => {
    if (!item || !clean(item.name, 200) || !Number.isFinite(item.stock) || item.stock < 0 ||
        !['threshold', 'soon'].includes(item.reason) ||
        !(item.remainingDays === null || (Number.isSafeInteger(item.remainingDays) && item.remainingDays >= 0))) throw new Error('Invalid item');
    const remainingLabel = item.remainingDays === null ? 'Nicht berechenbar' :
      `${number(item.remainingDays)} ${item.remainingDays === 1 ? 'Tag' : 'Tage'}`;
    return { name: clean(item.name, 200), stockLabel: `${number(item.stock)} ${clean(item.unit, 40)}`.trim(),
      remainingLabel, reason: item.reason };
  });
  const lines = items.map(item => `• ${item.name}: ${item.stockLabel} · Reicht noch: ${item.remainingLabel}`);
  const htmlBody = renderRestockEmail(items, appUrl);
  // Avoid clipped or oversized messages: keep every product in the plain-text
  // digest if an unusually large HTML digest exceeds the conservative budget.
  const htmlFits = new TextEncoder().encode(htmlBody).length <= 80000;
  return { reservationId: digest.reservationId, email: digest.email,
    subject: 'Squiroo – Nachkaufhinweise',
    body: ['Diese Produkte sollten nachgekauft werden:', '', ...lines, '',
      `Squiroo öffnen: ${appUrl}`, '',
      'E-Mail-Hinweise kannst du in den Einstellungen deaktivieren.'].join('\n'),
    ...(fullHtml || htmlFits ? { htmlBody } : {}) };
}

// rpc is injected to keep tests entirely local and independent of credentials.
export function createRestockEmailHandler({ token, appUrl, rpc, provider = 'relay', apiKey, send, sleep }) {
  const resend = provider === 'resend';
  if (resend) appUrl = 'https://www.squiroo.app/';
  let link;
  try { const url = new URL(appUrl); if (url.protocol === 'https:' && !url.username && !url.password) link = url.href; } catch { /* fail closed */ }
  return async request => {
    try {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      if (!(await authorized(token, request.headers.get('x-restock-worker-token')))) return json({ error: 'unauthorized' }, 401);
      if ((resend ? !apiKey?.trim() : provider !== 'relay') || !link || typeof rpc !== 'function') return json({ error: 'configuration' }, 503);
      // A tiny authenticated command, not a generic RPC proxy.
      const raw = await request.text();
      if (raw.length > 1024) return json({ error: 'invalid' }, 400);
      let body;
      try { body = JSON.parse(raw); } catch { return json({ error: 'invalid' }, 400); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'invalid' }, 400);
      if (body.action === 'health' && Object.keys(body).length === 1) return json({ status: 'ready' });
      if (body.action === (resend ? 'dispatch' : 'claim') && Object.keys(body).length === 1) {
        const candidates = await rpc('list_restock_email_candidates', { p_limit: 50 });
        if (!Array.isArray(candidates) || candidates.length > 50) throw new Error('Invalid candidate list');
        for (const candidate of candidates) {
          if (!uuid.test(candidate.household_id ?? '') || !uuid.test(candidate.user_id ?? '')) throw new Error('Invalid candidate');
          // This RPC commits its reservation and rechecks the verified address,
          // membership, consent, active episode and current stock before return.
          const digest = await rpc('reserve_restock_email', {
            p_household_id: candidate.household_id, p_user_id: candidate.user_id
          });
          if (digest === null) continue;
          if (resend) {
            const status = await dispatch(formatDigest(digest, link, true), { apiKey, send, sleep, rpc });
            return json({ status }, status === 'accepted' ? 200 : 502);
          }
          return json({ status: 'reserved', digest: formatDigest(digest, link) });
        }
        return json({ status: 'empty' });
      }
      if (!resend && body.action === 'finish' && Object.keys(body).length === 3 &&
          typeof body.reservationId === 'string' && uuid.test(body.reservationId) && outcomes.has(body.outcome)) {
        const changed = await rpc('finish_restock_email', { p_reservation_id: body.reservationId, p_outcome: body.outcome });
        if (!Number.isSafeInteger(changed) || changed < 0) throw new Error('Invalid receipt');
        return json({ status: 'recorded', changed });
      }
      return json({ error: 'invalid' }, 400);
    } catch {
      // Do not expose RPC messages, reservation contents or addresses.
      return json({ error: 'worker_failed' }, 503);
    }
  };
}
