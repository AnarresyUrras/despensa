import { mkdirSync, writeFileSync } from 'node:fs';
import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../src/constants/publicLanding.js';
import { publicOrigin, landingCopy, renderPublicLanding, renderPublicSitemap } from './public-landing.mjs';
import { freezerGuidePath, renderFreezerGuide } from './public-freezer-guide.mjs';

mkdirSync(new URL('../public/welcome/', import.meta.url), { recursive: true });
for (const locale of PUBLIC_LANDING_LOCALES) {
  writeFileSync(new URL('../public' + publicLandingPath(locale), import.meta.url), renderPublicLanding(locale));
  writeFileSync(new URL('../public' + freezerGuidePath(locale), import.meta.url), renderFreezerGuide(locale, publicOrigin, landingCopy));
}
writeFileSync(new URL('../public/sitemap.xml', import.meta.url), renderPublicSitemap());
writeFileSync(new URL('../public/robots.txt', import.meta.url),
  `User-agent: *
# Permit the app entry to be crawled so its noindex directive is visible.
# Authorization is enforced by the application and database, not this file.
Disallow: /
Allow: /$
Allow: /?
Allow: /welcome/
Allow: /brand/
Allow: /icons/
Allow: /favicon.svg
Allow: /sitemap.xml
Sitemap: ${publicOrigin}/sitemap.xml
`);
