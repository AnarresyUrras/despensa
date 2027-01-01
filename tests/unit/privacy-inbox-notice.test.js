import { test, expect, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { createPrivacyInboxNotice } from '../../supabase/functions/privacy-inbox-notice/worker.mjs';

const now = Date.parse('2026-12-31T12:15:00Z');
const inboxId = '00000000-0000-4000-8000-000000000001';
const emailId = '00000000-0000-4000-8000-000000000002';
const secretBytes = Buffer.alloc(32, 7);
const secret = `whsec_${secretBytes.toString('base64')}`;
const config = { inboxId, secret, apiKey: 're_fictional', recipient: 'owner@example.invalid' };
const event = (overrides = {}) => ({ type: 'inbox.email.received', created_at: new Date(now).toISOString(), data: { inbox_id: inboxId, source: 'system', email_id: emailId, thread: { folder: 'inbox', subject: 'PRIVATE SUBJECT' }, email: { id: emailId, direction: 'inbound', from: 'private@example.invalid', subject: 'PRIVATE SUBJECT', attachments: [{ filename: 'PRIVATE FILE' }] }, ...overrides } });
function request(payload, { timestamp = Math.floor(now / 1000), signature, id = 'msg_fictional', method = 'POST' } = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const signed = createHmac('sha256', secretBytes).update(`${id}.${timestamp}.${body}`).digest('base64');
  return new Request('https://fictional.example.invalid', { method, headers: { 'svix-id': id, 'svix-timestamp': String(timestamp), 'svix-signature': signature ?? `v1,${signed}` }, ...(method === 'POST' ? { body } : {}) });
}
function setup(opts = {}, response = () => new Response('{"id":"fictional"}', { status: 201 })) {
  const fetcher = vi.fn(response);
  return { fetcher, handler: createPrivacyInboxNotice({ ...config, ...opts, now: () => now, fetcher }) };
}
test('valid signed inbound sends only the static notice and no sender, subject or file metadata', async () => {
  const { handler, fetcher } = setup();
  expect((await handler(request(event()))).status).toBe(200);
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  expect(options.headers.Authorization).toBe('Bearer re_fictional');
  const notice = JSON.parse(options.body);
  expect(notice.to).toEqual(['owner@example.invalid']);
  expect(notice.from).toBe('Squiroo <notifications@squiroo.app>');
  expect(notice.subject).toBe('Nuevo correo en el buzón de privacidad de Squiroo');
  expect(notice.text).toContain('https://resend.com/inboxes/privacy@squiroo.app');
  expect(options.body).not.toMatch(/PRIVATE|private@example|00000000/);
  expect(options.redirect).toBe('error');
});
test('wrong signatures, stale timestamps, unsigned and oversized inputs never send', async () => {
  const { handler, fetcher } = setup();
  for (const req of [request(event(), {signature: 'v1,AAAA'}), request(event(), {timestamp: Math.floor(now / 1000) - 301}), request(event(), {timestamp: Math.floor(now / 1000) + 301}), new Request('https://fictional.example.invalid', {method:'POST', body:'{}'}), request('x'.repeat(131073)), request(event(),{method:'GET'})]) expect((await handler(req)).status).toBeGreaterThanOrEqual(400);
  expect(fetcher).not.toHaveBeenCalled();
});
test('ignores wrong inbox, outgoing, spam, read, and absent or inconsistent email objects', async () => {
  const { handler, fetcher } = setup();
  for (const input of [event({ inbox_id: 'another' }), event({ email: {...event().data.email, direction:'outbound'} }), event({ thread: {...event().data.thread, folder:'spam'} }), event({ email: {...event().data.email, read:true} }), event({ email: undefined }), event({ email_id:'inconsistent' }), {...event(),type:'email.received'}, {...event(),created_at:new Date(now - 20*3600000).toISOString()}]) expect((await handler(request(input))).status).toBe(200);
  expect(fetcher).not.toHaveBeenCalled();
});
test('stable bucket key deduplicates replay and groups independent messages, different bucket sends separately', async () => {
  const { handler, fetcher } = setup();
  for (const input of [event(),event({email_id:'another',email:{...event().data.email,id:'another'}}), {...event(),created_at:new Date(now-3600000).toISOString()}]) expect((await handler(request(input))).status).toBe(200);
  const keys = fetcher.mock.calls.map(([, opts]) => opts.headers['Idempotency-Key']);
  expect(keys[0]).toBe(keys[1]);
  expect(keys[0]).not.toBe(keys[2]);
});
test('fail closed for incomplete configuration; provider errors return generic retryable status', async () => {
  const { handler, fetcher } = setup({secret:undefined});
  expect((await handler(request(event()))).status).toBe(503);
  expect(fetcher).not.toHaveBeenCalled();
  for (const createResponse of [() => new Response('private error', {status:429}), () => new Response('private error',{status:409}), () => { throw Error('private data'); }]) {
    const { handler: broken } = setup({}, createResponse);
    const response = await broken(request(event()));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private');
  }
});

test('valid rotated Svix signature among other versions succeeds; body mutation fails', async () => {
  const {handler, fetcher} = setup();
  const body = JSON.stringify(event());
  const timestamp = Math.floor(now / 1000);
  const id = 'msg_rotation';
  const signature = createHmac('sha256', secretBytes).update(`${id}.${timestamp}.${body}`).digest('base64');
  expect((await handler(request(body,{timestamp,id,signature:`v2,AAAA v1,AAAA v1,${signature}`}))).status).toBe(200);
  expect((await handler(request(`${body} `,{timestamp,id,signature:`v1,${signature}`}))).status).toBe(401);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test('rejects recipient that would loop back through the same domain', async () => {
  const { handler, fetcher } = setup({recipient:'privacy@squiroo.app'});
  expect((await handler(request(event()))).status).toBe(503);
  expect(fetcher).not.toHaveBeenCalled();
});
