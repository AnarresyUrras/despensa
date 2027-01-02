import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../src/constants/publicLanding.js';
import { publicOrigin, publicPageGroups } from './public-landing.mjs';

const canonical = (locale,path=publicLandingPath) => publicOrigin + path(locale);
const alternatesFor = path => Object.fromEntries([...PUBLIC_LANDING_LOCALES.map(locale => [locale, canonical(locale,path)]), ['x-default', canonical('de',path)]]);
const bareOrigin = 'https://squiroo.app';
const alternateMatches = (pairs,expectedAlternates) => pairs.length === Object.keys(expectedAlternates).length &&
  pairs.every(([locale, href]) => expectedAlternates[locale] === href) && new Set(pairs.map(([locale]) => locale)).size === pairs.length;
const directive = (value, word) => new RegExp(`(?:^|[\\s,;:])${word}(?:$|[\\s,;])`, 'i').test(value ?? '');

export async function fetchPublicSeoPage(url, userAgent) {
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000),
    headers: userAgent ? { 'user-agent': userAgent } : {} });
  const body = await response.text();
  return { status: response.status, headers: response.headers, body };
}

// Probe a small, fixed public URL set. A crawler-like UA is a response test,
// not evidence that Googlebot has crawled or indexed any of these pages.
export async function auditPublicSeo(read = fetchPublicSeoPage) {
  const checks = [];
  const check = (name, condition) => checks.push({ name, ok: Boolean(condition) });
  for (const profile of [{name:'ordinary'}, {name:'crawler-like',ua:'Googlebot'}]) {
    for (const path of publicPageGroups) for (const locale of PUBLIC_LANDING_LOCALES) {
      const url = canonical(locale,path);
      const response = await read(url, profile.ua);
      const label = `${profile.name} ${path===publicLandingPath?'':'guide '}${locale}`;
      const doc = new JSDOM(response.body).window.document;
      check(`${label}: direct HTTP 200 HTML`, response.status === 200 && !response.headers.get('location') && /text\/html/i.test(response.headers.get('content-type') ?? ''));
      check(`${label}: self-canonical URL`, doc.querySelectorAll('link[rel=canonical]').length === 1 && doc.querySelector('link[rel=canonical]')?.getAttribute('href') === url);
      check(`${label}: indexable and no redirect directive`, !directive(response.headers.get('x-robots-tag'),'noindex') && !directive(response.headers.get('x-robots-tag'),'none') &&
        [...doc.querySelectorAll('meta[name=robots],meta[name=googlebot]')].every(meta => !directive(meta.content,'noindex') && !directive(meta.content,'none')) &&
        !doc.querySelector('meta[http-equiv=refresh i]') && [...doc.querySelectorAll('script')].every(script=>script.type==='application/ld+json'));
      check(`${label}: localized headings and description`, doc.documentElement.lang === locale && doc.title.trim() && doc.querySelector('h1')?.textContent.trim() && doc.querySelector('meta[name=description]')?.content.trim());
      check(`${label}: reciprocal hreflang`, alternateMatches([...doc.querySelectorAll('link[rel=alternate][hreflang]')].map(link=>[link.hreflang,link.getAttribute('href')]),alternatesFor(path)));
    }
  }
  const sitemap = await read(publicOrigin + '/sitemap.xml');
  check('sitemap responds directly', sitemap.status === 200 && !sitemap.headers.get('location'));
  // Refuse malformed XML without making the command report false success.
  try {
    const xml = new JSDOM(sitemap.body,{contentType:'text/xml'}).window.document;
    const entries = [...xml.getElementsByTagNameNS('http://www.sitemaps.org/schemas/sitemap/0.9','url')];
    const urls = entries.map(entry=>entry.getElementsByTagNameNS('http://www.sitemaps.org/schemas/sitemap/0.9','loc')[0]?.textContent);
    const canonicalUrls = publicPageGroups.flatMap(path=>PUBLIC_LANDING_LOCALES.map(locale=>canonical(locale,path)));
    check('sitemap contains only the localized canonical pages', urls.length===canonicalUrls.length && canonicalUrls.every(url=>urls.includes(url)));
    check('sitemap hreflang is reciprocal', entries.length===canonicalUrls.length && entries.every(entry=>{
      const url=entry.getElementsByTagNameNS('http://www.sitemaps.org/schemas/sitemap/0.9','loc')[0]?.textContent;
      const path=publicPageGroups.find(candidate=>PUBLIC_LANDING_LOCALES.some(locale=>canonical(locale,candidate)===url));
      return path&&alternateMatches([...entry.getElementsByTagNameNS('http://www.w3.org/1999/xhtml','link')].filter(link=>link.getAttribute('rel')==='alternate').map(link=>[link.getAttribute('hreflang'),link.getAttribute('href')]),alternatesFor(path));
    }));
  } catch { check('sitemap parses as XML', false); }
  const robots = await read(publicOrigin+'/robots.txt');
  check('robots permits the welcome paths and points to canonical sitemap', robots.status===200 && /^Allow:\s*\/welcome\/\s*$/mi.test(robots.body) && robots.body.includes(`Sitemap: ${publicOrigin}/sitemap.xml`));
  check('robots defaults to disallowing private paths', /^Disallow:\s*\/\s*$/mi.test(robots.body));
  const root = await read(publicOrigin+'/');
  const rootDoc = new JSDOM(root.body).window.document;
  check('app root remains accessible but noindex', root.status===200 && [...rootDoc.querySelectorAll('meta[name=robots]')].some(meta=>directive(meta.content,'noindex')));
  for (const path of ['/',publicLandingPath('de')]) {
    const redirect = await read(bareOrigin+path);
    check(`bare domain ${path}: permanent redirect to canonical host`, [301,308].includes(redirect.status) && redirect.headers.get('location')===publicOrigin+path);
  }
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const results = await auditPublicSeo();
    for (const result of results) console.log(`${result.ok?'PASS':'FAIL'}: ${result.name}`);
    console.log(`${results.filter(result=>result.ok).length}/${results.length} public response checks passed. This does not confirm Google indexing.`);
    if (results.some(result=>!result.ok)) process.exitCode = 1;
  } catch (error) {
    console.error('Public SEO probe could not finish:',error.message);
    process.exitCode=1;
  }
}
