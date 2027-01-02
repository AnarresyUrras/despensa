import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect,test } from 'vitest';
import { PUBLIC_LANDING_LOCALES,publicLandingPath } from '../../src/constants/publicLanding.js';
import { publicOrigin,landingCopy } from '../../scripts/public-landing.mjs';
import { freezerGuidePath,freezerGuideCopy,renderFreezerGuide } from '../../scripts/public-freezer-guide.mjs';

test.each(PUBLIC_LANDING_LOCALES)('the %s freezer guide is useful, localized, crawlable and independent of private app data',locale=>{
  const copy=freezerGuideCopy[locale],html=readFileSync('public'+freezerGuidePath(locale),'utf8');
  expect(html).toBe(renderFreezerGuide(locale,publicOrigin,landingCopy));
  const {document}=new JSDOM(html).window;
  expect(document.title).toBe(copy.title);
  expect(document.documentElement.lang).toBe(locale);
  expect(document.querySelector('meta[name=robots]').content).toBe('index,follow');
  expect(document.querySelector('meta[name=description]').content).toBe(copy.description);
  expect(document.querySelector('link[rel=canonical]').href).toBe(publicOrigin+freezerGuidePath(locale));
  expect([...document.querySelectorAll('link[rel=alternate]')].map(link=>[link.hreflang,link.href])).toEqual([
    ...PUBLIC_LANDING_LOCALES.map(lang=>[lang,publicOrigin+freezerGuidePath(lang)]),['x-default',publicOrigin+freezerGuidePath('de')]
  ]);
  expect(document.querySelectorAll('h1')).toHaveLength(1);
  expect(document.querySelector('h1').textContent).toBe(copy.headline);
  expect([...document.querySelectorAll('.steps h3')].map(node=>node.textContent)).toEqual(copy.steps.map(([title])=>title));
  expect(document.querySelector('.guide-limit').textContent).toBe(copy.limit);
  expect(document.querySelector('nav [aria-current=page]').getAttribute('hreflang')).toBe(locale);
  expect(document.querySelector('.guide-back').getAttribute('href')).toBe(publicLandingPath(locale));
  expect([...document.querySelectorAll('a.cta')].map(link=>link.getAttribute('href'))).toEqual(['/','/']);
  expect(document.querySelector('form,#root,iframe,script')).toBeNull();
  expect(html).not.toMatch(/access_token|refresh_token|supabase\.co|join_code|household_items|localStorage/i);
  const pic=document.querySelector('figure img'),src=pic.getAttribute('src');
  expect(pic.alt).toBe(copy.alt);
  expect(document.querySelector('figcaption').textContent).toContain(landingCopy[locale].exampleCaption);
  const jpeg=readFileSync('public'+src);
  expect(jpeg.subarray(0,2).toString('hex')).toBe('ffd8');
  expect(jpeg.length).toBeLessThan(160_000);
  const landing=new JSDOM(readFileSync('public'+publicLandingPath(locale),'utf8')).window.document;
  expect(landing.querySelector('a.guide-link').getAttribute('href')).toBe(freezerGuidePath(locale));
});
