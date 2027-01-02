import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { auditPublicSeo } from '../../scripts/check-public-seo.mjs';
import { publicOrigin, landingCopy, renderPublicLanding, renderPublicSitemap } from '../../scripts/public-landing.mjs';
import { renderFreezerGuide } from '../../scripts/public-freezer-guide.mjs';

const reply = (body,status=200,headers={'content-type':'text/html'})=>({body,status,headers:new Headers(headers)});
const read = async url=>{
  const parsed=new URL(url);
  if(parsed.origin!==publicOrigin)return reply('',308,{location:publicOrigin+parsed.pathname});
  if(parsed.pathname==='/robots.txt')return reply(readFileSync('public/robots.txt','utf8'));
  if(parsed.pathname==='/sitemap.xml')return reply(renderPublicSitemap());
  if(parsed.pathname==='/')return reply(readFileSync('index.html','utf8'));
  if(parsed.pathname.startsWith('/welcome/freezer-'))return reply(renderFreezerGuide(parsed.pathname.split('-').at(-1).slice(0,2),publicOrigin,landingCopy));
  return reply(renderPublicLanding(parsed.pathname.split('/').at(-1).slice(0,2)));
};
test('validates generated public pages and preserves the intentional noindex app and redirect',async()=>{
 const results=await auditPublicSeo(read);
 expect(results.length).toBeGreaterThan(30);
 expect(results.filter(result=>!result.ok)).toEqual([]);
});
test('reports a crawler-only redirect or noindex header, stale canonical and private app exposure',async()=>{
 const results=await auditPublicSeo(async(url,ua)=>{
  if(url.endsWith('/welcome/de.html')&&ua)return reply('',308,{location:publicOrigin+'/'});
  if(url.endsWith('/welcome/en.html'))return reply(renderPublicLanding('en').replace('rel="canonical" href="https://www.squiroo.app/welcome/en.html"','rel="canonical" href="https://www.squiroo.app/welcome/de.html"'),200,{'content-type':'text/html','x-robots-tag':'noindex'});
  if(url===publicOrigin+'/')return reply('<html><head><meta name="robots" content="index,follow"></head></html>');
  return read(url);
 });
 expect(results.filter(result=>!result.ok).map(result=>result.name)).toEqual(expect.arrayContaining(['crawler-like de: direct HTTP 200 HTML','ordinary en: indexable and no redirect directive','ordinary en: self-canonical URL','app root remains accessible but noindex']));
});
