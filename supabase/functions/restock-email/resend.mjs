// Keep the exact request and database key for every attempt. Never reclaim
// unfinished reservations on later invocations, including after a crash.
export async function dispatch(digest, {
  apiKey, rpc, send = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
}) {
  const body = JSON.stringify({
    from: 'Squiroo <notifications@squiroo.app>', to: [digest.email],
    subject: digest.subject, html: digest.htmlBody, text: digest.body
  });
  let ambiguous = false;
  let providerId = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let delay = 1000 * (2 ** attempt);
    try {
      const response = await send('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), body,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json',
          'Idempotency-Key': digest.reservationId }
      });
      if (response.ok) {
        const { id } = await response.json();
        if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) providerId = id;
        else ambiguous = true;
        break;
      }
      const { status } = response;
      await response.body?.cancel();
      if (status === 409 || status < 400) {
        ambiguous = true;
        break;
      }
      if (status !== 429) {
        if (status < 500 && status !== 408) break;
        ambiguous = true;
      }
      const retry = response.headers.get('Retry-After');
      if (retry) {
        const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        if (!Number.isFinite(ms) || ms > 5000) break;
        delay = Math.max(delay, ms);
      }
    } catch {
      ambiguous = true;
    }
    if (attempt < 2) await sleep(delay);
  }
  const outcome = providerId ? 'accepted' : ambiguous ? 'uncertain' : 'rejected';
  const count = await rpc('finish_resend_restock', {
    p_reservation_id: digest.reservationId, p_outcome: outcome, p_provider_id: providerId
  });
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Unrecorded receipt');
  return outcome;
}
