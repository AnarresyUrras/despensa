// A private, fixed-recipient operational notice. No access to Resend inbox
// bodies, household data, attachments, or the database is required.
const bodyLimit = 128 * 1024;
const hour = 3600000;
const bucketHours = 4;
const maxAgeHours = 20; // bucket + age <= Resend's 24h idempotency retention
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const from = 'Squiroo <notifications@squiroo.app>';
const subject = 'Nuevo correo en el buzón de privacidad de Squiroo';
const text = 'Nuevo correo en el buzón de privacidad de Squiroo. Puedes revisarlo en Resend: https://resend.com/inboxes/privacy@squiroo.app';
const ok = () => new Response(null, {status:200});
const error = status => new Response(null, {status});

function base64(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Invalid base64');
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function readBounded(request) {
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > bodyLimit)) throw new Error('Too large');
  if (!request.body) throw new Error('Missing body');
  const reader = request.body.getReader();
  const output = new Uint8Array(bodyLimit);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return output.subarray(0, offset);
      if (offset + value.length > bodyLimit) { await reader.cancel(); throw new Error('Too large'); }
      output.set(value, offset);
      offset += value.length;
    }
  } finally { reader.releaseLock(); }
}

async function verify(request, body, key, now) {
  // Svix signs the literal bytes `${id}.${timestamp}.${rawBody}`. Enforce
  // the five-minute freshness window and verify each v1 candidate via WebCrypto.
  const id = request.headers.get('svix-id');
  const ts = request.headers.get('svix-timestamp');
  const supplied = request.headers.get('svix-signature');
  if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || !ts || !/^\d{1,12}$/.test(ts) || !supplied || supplied.length > 2048) return false;
  if (Math.abs(now - Number(ts) * 1000) > 300000) return false;
  const prefix = encoder.encode(`${id}.${ts}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix); signed.set(body, prefix.length);
  for (const candidate of supplied.split(' ')) {
    if (!candidate.startsWith('v1,')) continue;
    let signature;
    try { signature = base64(candidate.slice(3)); } catch { continue; }
    if (signature.length === 32 && await crypto.subtle.verify('HMAC', key, signature, signed)) return true;
  }
  return false;
}

export function createPrivacyInboxNotice({ inboxId, secret, apiKey, recipient, now = Date.now, fetcher = fetch } = {}) {
  let keyBytes;
  try { if (secret?.startsWith('whsec_')) keyBytes = base64(secret.slice(6)); } catch { /* fail closed */ }
  // Deployment configuration is separate from application authentication and never
  // derived from an event. The recipient cannot be overridden by inbound mail.
  const configured = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inboxId ?? '') && Boolean(keyBytes && keyBytes.length >= 16 && keyBytes.length <= 64) && /^re_\S+$/.test(apiKey ?? '') && /^[^\s@<>(),;]+@[^\s@<>(),;]+\.[^\s@<>(),;]+$/.test(recipient ?? '') && !recipient.toLowerCase().endsWith('@squiroo.app');
  return async request => {
    if (request.method !== 'POST') return error(405);
    if (!configured) return error(503);
    let raw;
    try { raw = await readBounded(request); } catch { return error(413); }
    const received = now();
    try {
      const key = await crypto.subtle.importKey('raw', keyBytes, {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
      if (!await verify(request, raw, key, received)) return error(401);
    } catch { return error(401); }
    let event;
    try { event = JSON.parse(decoder.decode(raw)); } catch { return error(400); }
    const d = event?.data;
    if (event?.type !== 'inbox.email.received' || d?.source !== 'system' || d?.inbox_id !== inboxId || d?.thread?.folder !== 'inbox' || !d?.email_id || d?.email?.id !== d.email_id || d.email.direction !== 'inbound' || d.email.read === true) return ok();
    const created = Date.parse(event.created_at);
    // Old manually replayed events cannot create repeated notices later. Use the
    // original event time, not the time of a retry, for a stable grouping key.
    if (!Number.isFinite(created) || created > received + 300000 || received - created >= maxAgeHours * hour) return ok();
    const bucket = Math.floor(created / (bucketHours * hour));
    try {
      const response = await fetcher('https://api.resend.com/emails', {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{ Authorization:`Bearer ${apiKey}`, 'Content-Type':'application/json', 'Idempotency-Key':`privacy-notice-v1-${inboxId}-${bucket}` },
        body: JSON.stringify({ from, to:[recipient], subject, text })
      });
      // Do not surface or log provider error bodies or event metadata.
      return response.ok ? ok() : error(503);
    } catch { return error(503); }
  };
}
