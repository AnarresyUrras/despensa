import { pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../src/constants/publicLanding.js';
import { publicOrigin } from './public-landing.mjs';

// This probe is deliberately limited to the public frontend. Never accept a
// provider URL, query, credentials, or arbitrary route as a target.
export function healthOrigin(origin) {
  if (origin === publicOrigin) return origin;
  if (typeof origin === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)) {
    const url = new URL(origin);
    if (url.port && url.origin === origin) return origin;
  }
  throw new TypeError('Expected the canonical Squiroo origin or a loopback test origin.');
}

const htmlTypes = ['text/html'];
const javascriptTypes = ['text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript'];
const manifestTypes = ['application/manifest+json', 'application/json'];
const htmlLimit = 256 * 1024;
const assetLimit = 12;
const maxManifest = 16 * 1024;
const maxWorker = 64 * 1024;
const directAsset = /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,159}\.(?:js|css)$/;

// Do not persist, log, or include returned HTML, URLs, exception messages,
// headers, filenames, account/session information or received bodies in reports.
const cancelBody = response => {
  if (response.body) void response.body.cancel().catch(() => {});
};

async function readBoundedBody(response, limit) {
  const size = response.headers.get('content-length');
  if (size !== null && Number(size) > limit) {
    cancelBody(response);
    return null;
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return text + decoder.decode();
      }
      total += value.byteLength;
      if (total > limit) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!finished) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const mediaType = response => (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
const noindex = value => (value ?? '').split(/[\s,;]+/).some(word => word.toLowerCase() === 'noindex');

function readShell(body) {
  const dom = new JSDOM(body, { virtualConsole: new VirtualConsole() });
  try {
    const doc = dom.window.document;
    if (doc.title.trim() !== 'Squiroo' || !doc.querySelector('#root') ||
      ![...doc.querySelectorAll('meta[name=robots i]')].some(meta => noindex(meta.content))) {
      return { reason: 'shell-contract' };
    }
    const manifestLinks = doc.querySelectorAll('link[rel=manifest i]');
    if (manifestLinks.length !== 1 || manifestLinks[0].getAttribute('href') !== '/manifest.webmanifest') {
      return { reason: 'shell-manifest' };
    }
    const modules = [...doc.querySelectorAll('script[type=module i][src]')].map(node => node.getAttribute('src'));
    const preloads = [...doc.querySelectorAll('link[rel=modulepreload i]')].map(node => node.getAttribute('href'));
    const styles = [...doc.querySelectorAll('link[rel=stylesheet i]')].map(node => node.getAttribute('href'));
    // Refuse ambiguous, empty, cross-origin or unexpectedly large asset sets.
    // In particular never follow a URL taken from externally supplied HTML.
    if (!modules.length || !styles.length || modules.length + preloads.length + styles.length > assetLimit ||
      [...modules, ...preloads].some(path => !directAsset.test(path ?? '') || !path.endsWith('.js')) ||
      styles.some(path => !directAsset.test(path ?? '') || !path.endsWith('.css'))) {
      return { reason: 'shell-assets' };
    }
    return {
      assets: [
        ...[...new Set([...modules, ...preloads])].map((path, i) => ({ id: 'app-js-' + (i + 1), path, types: javascriptTypes })),
        ...[...new Set(styles)].map((path, i) => ({ id: 'app-css-' + (i + 1), path, types: ['text/css'] }))
      ]
    };
  } finally {
    dom.window.close();
  }
}

function landingContract(body, locale) {
  const dom = new JSDOM(body, { virtualConsole: new VirtualConsole() });
  try {
    const doc = dom.window.document;
    return doc.documentElement.lang === locale && doc.title.includes('Squiroo') &&
      Boolean(doc.querySelector('h1')?.textContent.trim()) && !doc.querySelector('#root');
  } finally {
    dom.window.close();
  }
}

function manifestContract(body) {
  try {
    const manifest = JSON.parse(body);
    return manifest.name === 'Squiroo' && manifest.start_url === '/' && manifest.scope === '/' &&
      manifest.display === 'standalone' && Array.isArray(manifest.icons) &&
      manifest.icons.some(icon => icon?.src === '/icons/icon-192.png') &&
      manifest.icons.some(icon => icon?.src === '/icons/icon-512.png');
  } catch {
    return false;
  }
}

export async function auditPublicHealth({
  origin = publicOrigin,
  request = globalThis.fetch,
  timeoutMs = 10000,
  slowMs = 3000
} = {}) {
  origin = healthOrigin(origin);
  const checks = [];

  async function probe(id, path, types, { method = 'GET', limit = htmlLimit, validate = () => true } = {}) {
    const started = performance.now();
    let httpStatus = null;
    let reason = 'ok';
    let validated;
    try {
      const response = await request(origin + path, {
        method,
        redirect: 'manual',
        credentials: 'omit',
        headers: { accept: types.join(', ') },
        signal: AbortSignal.timeout(timeoutMs)
      });
      // Keep just an integer status; never propagate arbitrary injected values.
      if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599) httpStatus = response.status;
      if (httpStatus !== 200 || response.redirected || response.headers.has('location')) {
        reason = httpStatus >= 300 && httpStatus < 400 || response.redirected || response.headers.has('location')
          ? 'unexpected-redirect'
          : 'http-status';
        cancelBody(response);
      } else if (!types.includes(mediaType(response))) {
        reason = 'unexpected-media-type';
        cancelBody(response);
      } else if (method === 'HEAD') {
        // HEAD checks CDN routing and MIME, not execution or body integrity.
        if (response.headers.get('content-length') === '0') reason = 'empty-asset';
        cancelBody(response);
      } else {
        const body = await readBoundedBody(response, limit);
        if (body === null) reason = 'response-too-large';
        else if (!body.trim()) reason = 'empty-response';
        else {
          validated = validate(body);
          if (!validated || validated.reason) reason = validated?.reason ?? 'invalid-content';
        }
      }
    } catch (error) {
      // Do not surface exception.message: it may contain a URL, query or data.
      reason = ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'request-failed';
    }
    const durationMs = Math.max(0, Math.round(performance.now() - started));
    const outcome = reason !== 'ok' ? 'failed' : durationMs >= slowMs ? 'slow' : 'passed';
    checks.push({ id, outcome, reason: outcome === 'slow' ? 'latency-threshold' : reason, httpStatus, durationMs });
    return reason === 'ok' ? validated : undefined;
  }

  const shell = await probe('app-shell', '/', htmlTypes, { validate: readShell });
  if (shell?.assets) {
    for (const asset of shell.assets) {
      await probe(asset.id, asset.path, asset.types, { method: 'HEAD' });
    }
  } else {
    checks.push({ id: 'app-assets', outcome: 'not-checked', reason: 'shell-unavailable', httpStatus: null, durationMs: null });
  }
  for (const locale of PUBLIC_LANDING_LOCALES) {
    await probe('welcome-' + locale, publicLandingPath(locale), htmlTypes, {
      validate: body => landingContract(body, locale)
    });
  }
  await probe('pwa-manifest', '/manifest.webmanifest', manifestTypes, { limit: maxManifest, validate: manifestContract });
  await probe('pwa-worker', '/sw.js', javascriptTypes, { limit: maxWorker });
  const result = checks.some(check => check.outcome === 'failed') ? 'failed' :
    checks.some(check => check.outcome === 'slow') ? 'degraded' : 'passed';
  return { scope: 'public-frontend-only', result, checkedAt: new Date().toISOString(), checks };
}

export function printPublicHealth(report, json = false) {
  if (json) return JSON.stringify(report);
  const lines = report.checks.map(check => [
    check.outcome.toUpperCase(), check.id, check.reason,
    ...(check.httpStatus === null ? [] : ['HTTP ' + check.httpStatus]),
    ...(check.durationMs === null ? [] : [check.durationMs + ' ms'])
  ].join(' | '));
  return ['Public frontend health: ' + report.result, ...lines,
    'Does not verify a deployment commit, Auth, data, Storage, mail or background jobs.'].join('\n');
}

export function parseHealthArgs(args) {
  let origin = publicOrigin;
  let json = false;
  let local = false;
  for (const arg of args) {
    if (arg === '--json' && !json) json = true;
    else if (arg.startsWith('--local-origin=') && !local) {
      origin = healthOrigin(arg.slice('--local-origin='.length));
      if (origin === publicOrigin) throw new TypeError('Local origin must be loopback.');
      local = true;
    } else throw new TypeError('Usage: node scripts/check-public-health.mjs [--json] [--local-origin=http://127.0.0.1:PORT]');
  }
  return { origin, json };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { origin, json } = parseHealthArgs(process.argv.slice(2));
    const report = await auditPublicHealth({ origin });
    console.log(printPublicHealth(report, json));
    // Distinguish a failed contract from a slow but responding frontend.
    process.exitCode = report.result === 'failed' ? 1 : report.result === 'degraded' ? 2 : 0;
  } catch {
    // Invalid arguments / unexpected exceptions must not echo provided values.
    console.error('Public health probe could not finish. Check arguments and local dependencies.');
    process.exitCode = 1;
  }
}
