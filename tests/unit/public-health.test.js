import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { auditPublicHealth, healthOrigin, parseHealthArgs, printPublicHealth } from '../../scripts/check-public-health.mjs';
import { publicOrigin, renderPublicLanding } from '../../scripts/public-landing.mjs';

// Real generated source plus fictional built asset names. No network except an
// optional loopback-only process test; fixtures never contain real user data.
const appShell = readFileSync('index.html', 'utf8')
  .replace('<script type="module" src="/src/main.jsx"></script>',
    '<script type="module" src="/assets/index-X1.js"></script><link rel="modulepreload" href="/assets/chunk-Y2.js"><link rel="stylesheet" href="/assets/index-Z3.css">');
const manifest = readFileSync('public/manifest.webmanifest', 'utf8');
const worker = readFileSync('public/sw.js', 'utf8');
const reply = (body, type = 'text/html', status = 200, extra = {}) => new Response(body, {
  status, headers: { 'content-type': type, ...extra }
});
const fixture = {
  '/': [appShell, 'text/html'],
  '/welcome/de.html': [renderPublicLanding('de'), 'text/html'],
  '/welcome/es.html': [renderPublicLanding('es'), 'text/html'],
  '/welcome/en.html': [renderPublicLanding('en'), 'text/html'],
  '/manifest.webmanifest': [manifest, 'application/manifest+json'],
  '/sw.js': [worker, 'application/javascript'],
  '/assets/index-X1.js': ['export {};', 'text/javascript'],
  '/assets/chunk-Y2.js': ['export {};', 'text/javascript'],
  '/assets/index-Z3.css': ['body{}', 'text/css']
};
function read(url, { method = 'GET' } = {}) {
  const item = fixture[new URL(url).pathname];
  return item ? reply(method === 'HEAD' ? null : item[0], item[1]) : reply('not found', 'text/plain', 404);
}
const reasons = report => Object.fromEntries(report.checks.map(check => [check.id, check.reason]));

test('probes only the fixed public endpoints and bounded discovered asset HEADs', async () => {
  const calls = [];
  const report = await auditPublicHealth({
    request: async (url, options) => {
      calls.push({ url, options });
      return read(url, options);
    }
  });
  expect(report.result).toBe('passed');
  expect(report.scope).toBe('public-frontend-only');
  expect(report.checks.map(x => x.outcome)).toEqual(Array(9).fill('passed'));
  expect(calls.map(x => new URL(x.url).pathname).sort()).toEqual(Object.keys(fixture).sort());
  expect(calls.every(({ url, options }) => new URL(url).origin === publicOrigin &&
    options.credentials === 'omit' && options.redirect === 'manual' &&
    !options.headers.authorization && !options.headers.cookie && options.signal instanceof AbortSignal)).toBe(true);
  expect(calls.filter(({ options }) => options.method === 'HEAD').map(x => new URL(x.url).pathname).sort())
    .toEqual(Object.keys(fixture).filter(path => path.startsWith('/assets/')).sort());
  expect(printPublicHealth(report)).toContain('Does not verify a deployment commit');
  expect(printPublicHealth(report, true)).not.toContain('index-X1');
  expect(printPublicHealth(report, true)).not.toContain('chunk-Y2');
});

test('reports broken asset routes even if a stale SPA fallback answers HTTP 200', async () => {
  const report = await auditPublicHealth({ request: async (url, options) => {
    if (url.endsWith('index-X1.js')) return reply(null, 'text/html');
    if (url.endsWith('chunk-Y2.js')) return reply(null, 'text/javascript', 404);
    if (url.endsWith('index-Z3.css')) return reply(null, 'text/css', 200, { 'content-length': '0' });
    return read(url, options);
  } });
  expect(report.result).toBe('failed');
  expect(reasons(report)).toMatchObject({
    'app-js-1': 'unexpected-media-type', 'app-js-2': 'http-status', 'app-css-1': 'empty-asset'
  });
});

test.each([
  ['missing noindex', appShell.replace('content="noindex,follow"', 'content="index,follow"'), 'shell-contract'],
  ['missing root', appShell.replace('id="root"', 'id="other"'), 'shell-contract'],
  ['cross-origin manifest', appShell.replace('/manifest.webmanifest', 'https://other.invalid/private'), 'shell-manifest'],
  ['cross-origin module', appShell.replace('/assets/index-X1.js', 'https://other.invalid/script.js?secret=fictional'), 'shell-assets'],
  ['relative asset', appShell.replace('/assets/index-X1.js', 'assets/index-X1.js'), 'shell-assets'],
  ['arbitrary path', appShell.replace('/assets/index-X1.js', '/api/household.js'), 'shell-assets'],
  ['query string', appShell.replace('/assets/index-X1.js', '/assets/index-X1.js?private=fictional'), 'shell-assets'],
  ['encoded traversal', appShell.replace('/assets/index-X1.js', '/assets/%2e%2e/foo.js'), 'shell-assets'],
  ['more assets than allowed', appShell.replace('</head>', Array.from({length: 12}, (_, i) =>
    '<link rel="modulepreload" href="/assets/x' + i + '.js">').join('') + '</head>'), 'shell-assets']
])('unsafe shell: %s', async (_label, body, expected) => {
  const paths = [];
  const report = await auditPublicHealth({
    request: async (url, options) => {
      const parsed = new URL(url);
      paths.push(parsed.pathname);
      if (parsed.pathname === '/') return reply(body);
      return read(url, options);
    }
  });
  expect(report.result).toBe('failed');
  expect(reasons(report)).toMatchObject({ 'app-shell': expected, 'app-assets': 'shell-unavailable' });
  expect(paths.sort()).toEqual(Object.keys(fixture).filter(path => !path.startsWith('/assets/')).sort());
  expect(printPublicHealth(report, true)).not.toContain('other.invalid');
  expect(printPublicHealth(report, true)).not.toContain('fictional');
});

test('continues independent static checks after network, redirect and quota errors, never returning raw response/error text', async () => {
  const report = await auditPublicHealth({
    request: async (url, options) => {
      if (url.endsWith('/')) throw new Error('fictional credentials leaked in exception');
      if (url.endsWith('/welcome/de.html')) return reply('fictional email body', 'text/html', 302, { location: 'https://other.invalid/private' });
      if (url.endsWith('/welcome/es.html')) throw new DOMException('fictional deadline', 'TimeoutError');
      if (url.endsWith('/welcome/en.html')) return reply('fictional provider explanation', 'text/html', 429);
      return read(url, options);
    }
  });
  expect(report.result).toBe('failed');
  expect(reasons(report)).toMatchObject({
    'app-shell': 'request-failed',
    'app-assets': 'shell-unavailable',
    'welcome-de': 'unexpected-redirect',
    'welcome-es': 'timeout',
    'welcome-en': 'http-status',
    'pwa-manifest': 'ok', 'pwa-worker': 'ok'
  });
  expect(report.checks.find(x => x.id === 'welcome-en').httpStatus).toBe(429);
  for (const json of [true, false]) {
    expect(printPublicHealth(report, json)).not.toMatch(/fictional|other\.invalid|credentials/);
  }
});

test('detects malformed manifest, empty worker and wrong public landing rather than marking HTML presence as health', async () => {
  const report = await auditPublicHealth({ request: async (url, options) => {
    if (url.endsWith('/manifest.webmanifest')) return reply('not json', 'application/json');
    if (url.endsWith('/sw.js')) return reply('  ', 'application/javascript');
    if (url.endsWith('/welcome/es.html')) return reply(renderPublicLanding('en'));
    if (url.endsWith('/welcome/en.html')) return reply(appShell);
    return read(url, options);
  } });
  expect(report.result).toBe('failed');
  expect(reasons(report)).toMatchObject({ 'pwa-manifest': 'invalid-content', 'pwa-worker': 'empty-response',
    'welcome-es': 'invalid-content', 'welcome-en': 'invalid-content' });
});

test('enforces stream and advertised response limits without printing oversized content', async () => {
  const report = await auditPublicHealth({ request: async (url, options) => {
    if (url.endsWith('/manifest.webmanifest')) return reply('fictional oversized manifest'.repeat(1000), 'application/json');
    if (url.endsWith('/sw.js')) return reply(worker, 'text/javascript', 200, { 'content-length': '1000000' });
    return read(url, options);
  } });
  expect(report.result).toBe('failed');
  expect(reasons(report)).toMatchObject({ 'pwa-manifest': 'response-too-large', 'pwa-worker': 'response-too-large' });
  expect(printPublicHealth(report, true)).not.toContain('fictional');
});

test('distinguishes latency-only degradation from a failed response', async () => {
  const report = await auditPublicHealth({ request: read, slowMs: 0 });
  expect(report.result).toBe('degraded');
  expect(report.checks.every(check => check.outcome === 'slow' && check.reason === 'latency-threshold')).toBe(true);
});

test.each(['https://other.invalid', publicOrigin + '/private', publicOrigin + '?secret=one',
  'http://localhost:9000', 'http://127.0.0.1:80', 'http://127.0.0.1:9000/path',
  'http://127.0.0.1:9000?secret=one', 'http://192.168.1.1:9000', 'http://127.0.0.1:99999'])(
  'rejects arbitrary target %s before attempting network requests', async origin => {
    expect(() => healthOrigin(origin)).toThrow();
    let called = false;
    await expect(auditPublicHealth({ origin, request: () => { called = true; } })).rejects.toThrow();
    expect(called).toBe(false);
  });

test('CLI argument parser allows only JSON flag, canonical default and explicit safe loopback', () => {
  expect(parseHealthArgs([])).toEqual({ origin: publicOrigin, json: false });
  expect(parseHealthArgs(['--json', '--local-origin=http://127.0.0.1:4179'])).toEqual({
    origin: 'http://127.0.0.1:4179', json: true
  });
  expect(() => parseHealthArgs(['--local-origin=' + publicOrigin])).toThrow();
  expect(() => parseHealthArgs(['--json', '--json'])).toThrow();
  expect(() => parseHealthArgs(['https://other.invalid'])).toThrow();
});

test('real CLI against loopback-only synthetic HTTP detects failure, then recovers with safe GET/HEAD output', async () => {
  const calls = [];
  let simulateFailure = false;
  const server = createServer((req, res) => {
    calls.push({ path: req.url, method: req.method, auth: req.headers.authorization, cookie: req.headers.cookie });
    const item = fixture[req.url];
    if (!item) {
      res.writeHead(404);
      res.end();
    } else if (simulateFailure && req.url === '/assets/index-X1.js') {
      res.writeHead(302, { location: 'https://other.invalid/fictional' });
      res.end();
    } else {
      res.writeHead(200, { 'content-type': item[1], 'content-length': Buffer.byteLength(item[0]) });
      res.end(req.method === 'HEAD' ? undefined : item[0]);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const run = () => promisify(execFile)(process.execPath, [
      'scripts/check-public-health.mjs', '--json', '--local-origin=' + origin
    ], { timeout: 15000 });
    const first = await run();
    expect(JSON.parse(first.stdout).result).toBe('passed');
    expect(first.stderr).toBe('');
    simulateFailure = true;
    const failed = await run().then(() => null, error => error);
    expect(failed.code).toBe(1);
    expect(reasons(JSON.parse(failed.stdout))['app-js-1']).toBe('unexpected-redirect');
    expect(failed.stdout + failed.stderr).not.toContain('other.invalid');
    simulateFailure = false;
    const recovered = await run();
    expect(JSON.parse(recovered.stdout).result).toBe('passed');
    expect(recovered.stderr).toBe('');
    expect(calls).toHaveLength(27);
    expect(calls.every(call => !call.auth && !call.cookie)).toBe(true);
    expect(calls.filter(call => call.method === 'HEAD')).toHaveLength(9);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}, 20000);
