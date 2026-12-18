import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRestockEmailHandler } from '../../supabase/functions/restock-email/worker.mjs';

const token = 'a'.repeat(64);
const household = '00000000-0000-4000-8000-000000000001';
const user = '00000000-0000-4000-8000-000000000002';
const reservationId = '00000000-0000-4000-8000-000000000003';
const digest = { reservationId, email: 'fictional@example.invalid', items: [{ name: 'Fictional food', stock: 12, unit: 'Dosen', reason: 'threshold', remainingDays: 6 }] };
const endpoint = 'https://fictional.supabase.co/functions/v1/restock-email';
const request = (body, provided = token) => new Request(endpoint, { method: 'POST', headers: { 'x-restock-worker-token': provided }, body: JSON.stringify(body) });
function handler(rpc, options = {}) { return createRestockEmailHandler({ token, appUrl: 'https://app.example.invalid/', rpc, ...options }); }

test('unauthorized calls cannot access any RPC', async () => {
  const h = handler(() => assert.fail('Unexpected RPC'));
  assert.equal((await h(request({ action: 'claim' }, 'b'.repeat(64)))).status, 401);
  assert.equal((await h(request({ action: 'claim' }, ''))).status, 401);
  assert.equal((await handler(() => assert.fail(), { token: undefined })(request({ action: 'claim' }))).status, 401);
});
test('health and invalid commands do not reserve or allow recipient injection', async () => {
  const h = handler(() => assert.fail('Unexpected RPC'));
  assert.deepEqual(await (await h(request({ action: 'health' }))).json(), { status: 'ready' });
  for (const body of [{ action: 'claim', email: 'other@example.invalid' }, { action: 'finish', reservationId, outcome: 'retry' }, { action: 'health', user }, null]) {
    assert.equal((await h(request(body))).status, 400);
  }
  assert.equal((await handler(() => assert.fail(), { appUrl: 'http://example.invalid' })(request({ action: 'claim' }))).status, 503);
});
test('claim uses only database-selected members and formats a German digest', async () => {
  const calls = [];
  const h = handler((name, args) => { calls.push([name, args]); return name === 'list_restock_email_candidates' ? [{ household_id: household, user_id: user }] : digest; });
  const result = await (await h(request({ action: 'claim' }))).json();
  assert.equal(result.status, 'reserved');
  assert.equal(result.digest.email, digest.email);
  assert.match(result.digest.body, /12 Dosen · Reicht noch: 6 Tage/);
  assert.match(result.digest.body, /https:\/\/app\.example\.invalid\//);
  assert.match(result.digest.htmlBody, /src="https:\/\/app\.example\.invalid\/icon-192\.png"/);
  assert.match(result.digest.htmlBody, /href="https:\/\/app\.example\.invalid\/"/);
  assert.match(result.digest.htmlBody, /#244e3d/);
  assert.match(result.digest.htmlBody, /Manrope/);
  assert.match(result.digest.htmlBody, /DM Sans/);
  assert.match(result.digest.htmlBody, /12 Dosen/);
  assert.match(result.digest.htmlBody, /6 Tage/);
  assert.match(result.digest.htmlBody, /Jetzt/);
  assert.match(result.digest.htmlBody, /Dieses Produkt solltest du bald nachkaufen/);
  assert.deepEqual(calls, [['list_restock_email_candidates', { p_limit: 50 }], ['reserve_restock_email', { p_household_id: household, p_user_id: user }]]);
});
test('HTML digest escapes product names, units and URL attributes and shows multiple products', async () => {
  const items = [
    { name: '<img src=x onerror="bad"> & \'name\'', stock: 1.5, unit: '<unit>', reason: 'threshold', remainingDays: 1 },
    { name: 'Fictional litter', stock: 0, unit: 'kg', reason: 'soon', remainingDays: null },
    { name: 'Fictional dry food', stock: 0, unit: 'kg', reason: 'threshold', remainingDays: 0 }
  ];
  const h = handler(name => name === 'list_restock_email_candidates' ? [{ household_id: household, user_id: user }] : { ...digest, items },
    { appUrl: 'https://app.example.invalid/?a=1&b=2' });
  const { digest: result } = await (await h(request({ action: 'claim' }))).json();
  assert.match(result.htmlBody, /&lt;img src=x onerror=&quot;bad&quot;&gt; &amp; &#39;name&#39;/);
  assert.doesNotMatch(result.htmlBody, /<img src=x/);
  assert.match(result.htmlBody, /1,5 &lt;unit&gt;/);
  assert.match(result.htmlBody, /1 Tag<\//);
  assert.match(result.htmlBody, /0 Tage<\//);
  assert.match(result.htmlBody, /Nicht berechenbar/);
  assert.match(result.htmlBody, /In Kürze/);
  assert.match(result.htmlBody, /Diese Produkte solltest du bald nachkaufen/);
  assert.match(result.htmlBody, /href="https:\/\/app\.example\.invalid\/\?a=1&amp;b=2"/);
  assert.match(result.htmlBody, /src="https:\/\/app\.example\.invalid\/icon-192\.png"/);
  assert.match(result.body, /Fictional litter/);
  assert.match(result.body, /Fictional dry food/);
});
test('oversized HTML digest retains every product in the plain-text fallback', async () => {
  const items = Array.from({ length: 100 }, (_, i) => ({ ...digest.items[0], name: `Product ${i} ${'&'.repeat(175)}` }));
  const h = handler(name => name === 'list_restock_email_candidates' ? [{ household_id: household, user_id: user }] : { ...digest, items });
  const { digest: result } = await (await h(request({ action: 'claim' }))).json();
  assert.equal(result.htmlBody, undefined);
  assert.equal(result.body.split('\n').filter(line => line.startsWith('• ')).length, 100);
  assert.match(result.body, /Product 99 /);
});
test('members who lost eligibility are skipped and errors contain no private information', async () => {
  const h = handler(name => name === 'list_restock_email_candidates' ? [{ household_id: household, user_id: user }] : null);
  assert.deepEqual(await (await h(request({ action: 'claim' }))).json(), { status: 'empty' });
  const response = await handler(() => { throw new Error(digest.email); })(request({ action: 'claim' }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'worker_failed' });
});
test('acknowledges only a terminal outcome, including idempotent repeats', async () => {
  const h = handler((name, args) => {
    assert.equal(name, 'finish_restock_email');
    assert.deepEqual(args, { p_reservation_id: reservationId, p_outcome: 'uncertain' });
    return 0;
  });
  assert.deepEqual(await (await h(request({ action: 'finish', reservationId, outcome: 'uncertain' }))).json(), { status: 'recorded', changed: 0 });
});

const brandedHtml = '<img src="https://app.example.invalid/icon-192.png" alt="" width="44" height="44" style="display:block;border:0;border-radius:10px"><p>Vorratsmanager</p>';
const script = readFileSync(new URL('../../supabase/operations/restock-email-relay/Code.gs', import.meta.url), 'utf8');
function relay({ quota = () => 10, sendError = false, finishError = false, locked = false, htmlBody = '<p>Fictional HTML digest</p>', logoStatus = 200, logoType = 'image/png', logoThrows = false, logoBytes = [137, 80, 78, 71, 13, 10, 26, 10, 0], digestCount = 1 } = {}) {
  const calls = []; const mails = []; let reserved = 0; let sent = 0; let released = 0; let logoRequests = 0;
  const logo = { getContentType: () => logoType, getBytes: () => logoBytes, setName: () => logo };
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => key === 'RESTOCK_WORKER_TOKEN' ? token : endpoint }) },
    UrlFetchApp: { fetch: (url, options) => {
      if (url !== endpoint) {
        assert.equal(url, 'https://despensa-teal.vercel.app/icon-192.png');
        assert.equal(options.method, 'get');
        assert.equal(options.headers, undefined);
        assert.equal(options.followRedirects, false);
        logoRequests++;
        if (logoThrows) throw new Error('Logo unavailable');
        return { getResponseCode: () => logoStatus, getBlob: () => logo };
      }
      assert.equal(options.headers['x-restock-worker-token'], token);
      assert.equal(options.followRedirects, false);
      const body = JSON.parse(options.payload); calls.push(body);
      let result;
      if (body.action === 'health') result = { status: 'ready' };
      if (body.action === 'claim') {
        result = reserved >= digestCount ? { status: 'empty' } : { status: 'reserved', digest: { reservationId, email: digest.email, subject: 'Test', body: 'Fictional digest', htmlBody } };
        reserved++;
      }
      if (body.action === 'finish') { if (finishError) throw new Error('Lost acknowledgement'); result = { status: 'recorded', changed: 1 }; }
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(result) };
    } },
    LockService: { getScriptLock: () => ({ tryLock: () => !locked, releaseLock: () => { released++; } }) },
    MailApp: { getRemainingDailyQuota: quota, sendEmail: mail => { sent++; mails.push(mail); assert.equal(mail.to, digest.email); if (sendError) throw new Error('Ambiguous provider response'); } },
    console: { log: () => {} }
  });
  vm.runInContext(script, ctx);
  return { calls, mails, logo, get logoRequests() { return logoRequests; }, run: () => vm.runInContext('deliverRestockEmails()', ctx), health: () => vm.runInContext('checkRestockEmailConnection()', ctx), get sent() { return sent; }, get released() { return released; } };
}
test('relay health check sends no mail; overlapping run and exhausted quota reserve nothing', () => {
  const health = relay(); health.health(); assert.equal(health.sent, 0); assert.deepEqual(health.calls, [{ action: 'health' }]);
  for (const options of [{ quota: () => 0 }, { locked: true }]) { const r = relay(options); r.run(); assert.equal(r.calls.length, 0); assert.equal(r.sent, 0); }
});
test('relay sends once and records the outcome; later runs cannot resend the reservation', () => {
  const r = relay(); r.run(); r.run(); assert.equal(r.sent, 1);
  assert.deepEqual(r.calls.filter(x => x.action === 'finish'), [{ action: 'finish', reservationId, outcome: 'sent' }]);
  assert.equal(r.released, 2);
  assert.equal(r.mails[0].htmlBody, '<p>Fictional HTML digest</p>');
  assert.equal(r.mails[0].body, 'Fictional digest');
});
test('relay can still send plain text from older workers or oversized digests', () => {
  for (const htmlBody of [null, '', 123, 'x'.repeat(80001)]) {
    const r = relay({ htmlBody }); r.run();
    assert.equal(r.sent, 1);
    assert.equal(r.mails[0].body, 'Fictional digest');
    assert.equal(r.mails[0].htmlBody, undefined);
  }
});
test('relay embeds the fixed PNG once per run and replaces the remote image with a CID', () => {
  const r = relay({ htmlBody: brandedHtml, digestCount: 2 });
  r.run();
  assert.equal(r.sent, 2);
  assert.equal(r.logoRequests, 1);
  for (const mail of r.mails) {
    assert.match(mail.htmlBody, /src="cid:restockLogo"/);
    assert.doesNotMatch(mail.htmlBody, /app\.example\.invalid/);
    assert.equal(mail.inlineImages.restockLogo, r.logo);
    assert.equal(mail.body, 'Fictional digest');
  }
});
test('unavailable or invalid logo does not prevent delivery or retry the asset', () => {
  for (const options of [{ logoStatus: 404 }, { logoType: 'text/html' }, { logoThrows: true }, { logoBytes: [1, 2, 3] }]) {
    const r = relay({ htmlBody: brandedHtml, digestCount: 2, ...options });
    r.run();
    assert.equal(r.sent, 2);
    assert.equal(r.logoRequests, 1);
    for (const mail of r.mails) {
      assert.equal(mail.htmlBody, '<p>Vorratsmanager</p>');
      assert.equal(mail.inlineImages, undefined);
    }
    assert.equal(r.calls.filter(x => x.action === 'finish' && x.outcome === 'sent').length, 2);
  }
});
test('health and legacy mail do not request the logo', () => {
  const r = relay(); r.health(); r.run(); assert.equal(r.logoRequests, 0);
});
test('quota lost after reservation rejects without sending', () => {
  let checks = 0; const r = relay({ quota: () => checks++ === 0 ? 1 : 0 });
  assert.throws(r.run, /review delivery ledger/); assert.equal(r.sent, 0);
  assert.deepEqual(r.calls.at(-1), { action: 'finish', reservationId, outcome: 'rejected' });
});
test('ambiguous provider response is not retried', () => {
  const r = relay({ sendError: true }); assert.throws(r.run, /review delivery ledger/); r.run();
  assert.equal(r.sent, 1); assert.equal(r.calls.find(x => x.action === 'finish').outcome, 'uncertain');
});
test('lost acknowledgement does not cause a second send', () => {
  const r = relay({ finishError: true }); assert.throws(r.run, /review delivery ledger/); r.run();
  assert.equal(r.sent, 1); assert.equal(r.released, 2);
});

function resendFixture(send, reserve = () => digest) {
  const receipts = [];
  const run = handler((name, args) => {
    if (name === 'list_restock_email_candidates') return [{ household_id: household, user_id: user }];
    if (name === 'reserve_restock_email') return reserve(args);
    assert.equal(name, 'finish_resend_restock');
    receipts.push(args);
    return 1;
  }, { provider: 'resend', apiKey: 'fixture', send, sleep: async () => {} });
  return { receipts, invoke: async (action = 'dispatch') => (await run(request({ action }))).json() };
}

test('Resend retries a lost acceptance with identical content and one persisted reservation', async () => {
  const calls = [];
  const fixture = resendFixture(async (url, options) => {
    calls.push([url, options]);
    if (calls.length === 1) throw new Error('timeout');
    return Response.json({ id: user });
  });
  assert.equal((await fixture.invoke('claim')).error, 'invalid');
  assert.equal((await fixture.invoke()).status, 'accepted');
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'https://api.resend.com/emails');
  for (const [, options] of calls) {
    assert.equal(options.headers['Idempotency-Key'], reservationId);
    assert.equal(options.body, calls[0][1].body);
    const mail = JSON.parse(options.body);
    assert.equal(mail.from, 'Squiroo <notifications@squiroo.app>');
    assert.deepEqual(mail.to, [digest.email]);
    for (const part of [mail.html, mail.text]) {
      assert.ok(part.includes('https://www.squiroo.app'));
      assert.ok(part.includes('12 Dosen'));
    }
  }
  assert.deepEqual(fixture.receipts, [{ p_reservation_id: reservationId, p_outcome: 'accepted', p_provider_id: user }]);
});

test('Resend bounds retries and never hides an ambiguous attempt behind a rejection', async () => {
  for (const [statuses, expected] of [[[429, 200], 'accepted'], [[422], 'rejected'], [[503, 400], 'uncertain'],
    [[408, 408, 408], 'uncertain'], [[429, 429, 429], 'rejected'], [[409], 'uncertain']]) {
    let calls = 0;
    const fixture = resendFixture(async () => Response.json({ id: user }, { status: statuses[calls++] }));
    assert.equal((await fixture.invoke()).status, expected);
    assert.equal(calls, statuses.length);
    assert.equal(fixture.receipts[0].p_outcome, expected);
  }
});

test('concurrent dispatchers respect the single database winner', async () => {
  let claimed = false;
  let sent = 0;
  const fixture = resendFixture(async () => { sent++; return Response.json({ id: user }); }, args => {
    assert.deepEqual(args, { p_household_id: household, p_user_id: user });
    if (claimed) return null;
    claimed = true;
    return digest;
  });
  const results = await Promise.all([fixture.invoke(), fixture.invoke()]);
  assert.deepEqual(results.map(r => r.status).sort(), ['accepted', 'empty']);
  assert.equal(sent, 1);
});

test('long rate limits stop immediately and lost receipts never trigger another send', async () => {
  let sends = 0;
  const limited = resendFixture(async () => {
    sends++;
    return Response.json({}, { status: 429, headers: { 'Retry-After': '60' } });
  });
  assert.equal((await limited.invoke()).status, 'rejected');
  assert.equal(sends, 1);
  const run = handler(name => {
    if (name === 'list_restock_email_candidates') return [{ household_id: household, user_id: user }];
    if (name === 'reserve_restock_email') return digest;
    throw new Error('receipt unavailable');
  }, { provider: 'resend', apiKey: 'fixture', send: async () => { sends++; return Response.json({ id: user }); } });
  assert.equal((await run(request({ action: 'dispatch' }))).status, 503);
  assert.equal(sends, 2);
});

test('missing configuration and relay commands cannot claim Resend reservations', async () => {
  let calls = 0;
  for (const [options, command, status] of [
    [{ provider: 'resend' }, { action: 'dispatch' }, 503],
    [{ provider: 'resend', apiKey: 'fixture' }, { action: 'finish', reservationId, outcome: 'sent' }, 400],
    [{ provider: 'relay' }, { action: 'dispatch' }, 400],
    [{ provider: 'resend', apiKey: 'fixture' }, { action: 'dispatch', email: digest.email }, 400]
  ]) {
    assert.equal((await handler(() => calls++, options)(request(command))).status, status);
  }
  assert.equal(calls, 0);
});
