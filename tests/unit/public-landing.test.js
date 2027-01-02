import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../../src/constants/publicLanding.js';
import { landingCopy, publicOrigin, renderPublicLanding, renderPublicSitemap, publicPageGroups } from '../../scripts/public-landing.mjs';

const read = path => readFileSync(path, 'utf8');
const readPage = locale => read('public' + publicLandingPath(locale));
const canonical = locale => publicOrigin + publicLandingPath(locale);

test.each(PUBLIC_LANDING_LOCALES)('the %s public HTML is current, indexable, localized and has no runtime app data', locale => {
  const html = readPage(locale);
  expect(html).toBe(renderPublicLanding(locale));
  const { document } = new JSDOM(html).window;
  const copy = landingCopy[locale];
  expect(document.documentElement.lang).toBe(locale);
  expect(document.title).toBe(copy.title);
  expect(document.querySelector('meta[name=description]').content).toBe(copy.description);
  expect(document.querySelector('meta[name=robots]').content).toBe('index,follow');
  expect(document.querySelector('link[rel=canonical]').href).toBe(canonical(locale));
  expect(document.querySelectorAll('h1')).toHaveLength(1);
  expect(document.querySelector('h1').textContent).toBe(copy.headline);
  expect([...document.querySelectorAll('article h3')].map(h3 => h3.textContent)).toEqual(copy.features.map(([title]) => title));
  expect([...document.querySelectorAll('a.cta')].map(a => a.getAttribute('href'))).toEqual(['/', '/']);
  expect(document.querySelector('nav [aria-current=page]').getAttribute('hreflang')).toBe(locale);
  const links = [...document.querySelectorAll('link[rel=alternate]')].map(a => [a.hreflang, a.href]);
  expect(links).toEqual([...PUBLIC_LANDING_LOCALES.map(language => [language, canonical(language)]), ['x-default', canonical('de')]]);
  for (const [property, value] of Object.entries({
    'og:title': copy.title, 'og:description': copy.description, 'og:url': canonical(locale),
    'og:locale': copy.ogLocale, 'og:image': publicOrigin + '/welcome/social-preview.png',
    'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': copy.imageAlt
  })) expect(document.querySelector(`meta[property="${property}"]`).content).toBe(value);
  expect(document.querySelector('meta[name="twitter:card"]').content).toBe('summary_large_image');

  // Public pages execute no JavaScript and never bootstrap the household app,
  // Supabase auth, account storage, API calls or remote tracking.
  expect(document.querySelectorAll('script')).toHaveLength(1);
  const schema = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
  expect(schema).toMatchObject({
    '@context': 'https://schema.org', '@type': 'SoftwareApplication',
    name: 'Squiroo', url: canonical(locale), description: copy.description, inLanguage: locale
  });
  for (const inventedField of ['aggregateRating', 'offers', 'review', 'downloadCount']) {
    expect(schema).not.toHaveProperty(inventedField);
  }
  expect(document.querySelector('form, #root, iframe, script[src]')).toBeNull();
  expect(html).not.toMatch(/access_token|refresh_token|supabase\.co|join_code|household_items|localStorage/i);
  for (const asset of document.querySelectorAll('img[src], link[rel=stylesheet]')) {
    const path = asset.getAttribute('src') ?? asset.getAttribute('href');
    expect(path).toMatch(/^\/[^/]/);
    expect(readFileSync('public' + path).length).toBeGreaterThan(0);
  }
});

test('sitemap and crawl directives expose only the actual localized public pages', () => {
  const sitemap = read('public/sitemap.xml');
  expect(sitemap).toBe(renderPublicSitemap());
  const xml = new JSDOM(sitemap, { contentType: 'text/xml' }).window.document;
  const urls = [...xml.getElementsByTagNameNS('*', 'url')];
  const expected=publicPageGroups.flatMap(path=>PUBLIC_LANDING_LOCALES.map(locale=>publicOrigin+path(locale)));
  expect(urls).toHaveLength(6);
  expect(urls.map(url => url.getElementsByTagNameNS('*', 'loc')[0].textContent)).toEqual(expected);
  for (const [index,entry] of urls.entries()) {
    const path=publicPageGroups[Math.floor(index/PUBLIC_LANDING_LOCALES.length)];
    const alternates = [...entry.getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'link')];
    expect(alternates.map(link => [link.getAttribute('hreflang'), link.getAttribute('href')])).toEqual([
      ...PUBLIC_LANDING_LOCALES.map(language => [language, publicOrigin+path(language)]), ['x-default', publicOrigin+path('de')]
    ]);
  }
  const robots = read('public/robots.txt');
  expect(robots).toContain('Disallow: /\nAllow: /$\nAllow: /?\nAllow: /welcome/');
  expect(robots).toContain(`Sitemap: ${publicOrigin}/sitemap.xml`);
  expect(read('index.html')).toContain('<meta name="robots" content="noindex,follow"/>');
});

test('the public social preview is a real 1200×630 PNG and language paths fall back safely', () => {
  const png = readFileSync('public/welcome/social-preview.png');
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.readUInt32BE(16)).toBe(1200);
  expect(png.readUInt32BE(20)).toBe(630);
  expect(publicLandingPath('es-ES')).toBe('/welcome/es.html');
  expect(publicLandingPath('EN-GB')).toBe('/welcome/en.html');
  expect(publicLandingPath('../auth')).toBe('/welcome/de.html');
  expect(publicLandingPath()).toBe('/welcome/de.html');
});

test('the existing service worker never falls back to private app HTML on public routes', async () => {
  const handlers = {};
  const offline = { body: 'existing cached app shell' };
  const self = { location: { origin: 'https://www.squiroo.app' }, addEventListener(name, handler) { handlers[name] = handler; } };
  runInNewContext(read('public/sw.js'), {
    self, URL, fetch: () => Promise.reject(new Error('offline')),
    caches: { match: async path => path === '/' ? offline : null }
  });
  const response = path => {
    let promise;
    handlers.fetch({ request: { url: 'https://www.squiroo.app' + path, method: 'GET' }, respondWith(value) { promise = value; } });
    return promise;
  };
  expect(response('/welcome/de.html')).toBeUndefined();
  expect(response('/welcome/es.html?example=1')).toBeUndefined();
  expect(response('/welcome/landing.css')).toBeUndefined();
  expect(response('/welcome/freezer-de.html')).toBeUndefined();
  expect(await response('/')).toBe(offline);
});
