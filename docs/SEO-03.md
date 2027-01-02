# SEO-03 — Useful, multilingual feature guides (#318)

## Research, 2 January 2027

These are qualitative web-search observations, not keyword-volume or ranking
estimates. Search results vary by region, date and personalization. We have
not purchased SEO tools or measured search volumes, and do not claim demand
or conversions. The existing public landing covers the broad product intent.

| Intent | Example German / Spanish / English queries | Observed evidence / priority |
| --- | --- | --- |
| Organize frozen food and meal portions | Gefrierschrank organisieren App Schubladen / cómo organizar el congelador por cajones y raciones / freezer inventory app drawers and meal portions | [Smantry](https://smantry.com/de/gefrierschrank-app/), [FreezeBuddy](https://www.freezebuddy.app/), [Frost Shelf](https://play.google.com/store/apps/details?id=com.ronronapps.frostshelf), [Fridgeful](https://fridgeful.ai/pantry-freezer-inventory-app). Concrete location and portion needs; Squiroo's visual plan is a useful walkthrough. First guide. |
| Shared pantry and shopping | Vorrats App Lebensmittel Einkaufsliste / app organizar despensa lista compra / shared pantry inventory shopping list | [Your Food](https://yourfood.app/de/), [Pantrist](https://apps.apple.com/es/app/pantrist-lista-de-la-compra/id1531156635), [Mi Despensa](https://play.google.com/store/apps/details?hl=es&id=com.yustapps.pantry), [Fridgeful](https://fridgeful.ai/pantry-freezer-inventory-app). Broad and competitive; improve the landing before any duplicate guide. |
| Meal planning with on-hand ingredients | Essensplan Vorräte verwenden / menú semanal con lo que tengo / meal planning from pantry inventory | [CoPantry](https://apps.apple.com/es/app/copantry-planificador-de-men%C3%BA/id6796454463), [Chefito](https://apps.apple.com/es/app/chefito-despensa-y-compras/id6757937286), [VorratsApp](https://vorratsapp.de/). Consider a focused walkthrough once pilot feedback identifies a real question. |
| Grocery receipts, budget and unit price | Kassenbon scannen Lebensmittel Grundpreis vergleichen / escanear ticket y comparar precio por kilo / grocery receipt and unit price comparison | [Qué hay en casa](https://apps.apple.com/es/app/qu%C3%A9-hay-en-casa-despensa/id6840021269), [Dispensapp](https://apps.apple.com/es/app/dispensapp-despensa-y-compra/id6817878711), [Your Food](https://yourfood.app/de/). Related product claims, not verified market shares or feature comparisons. Prepare a transparent example later; don't imply automatic scan accuracy or live comparison with stores. |

Prioritize one useful theme, not dozens of near-duplicate pages. Google
[people-first guidance](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)
supports substantive original explanations over mass-generated query pages.
The first guide demonstrates the actual frozen-meal location/portion flow
and includes a concrete nine-portion example, limitations, and a real
credential-free app screenshot for each locale. No food-safety expiry
predictions, price claims, ratings or customer testimonials are invented.

## First release candidate

- Three localized guides at `/welcome/freezer-de.html`,
  `/welcome/freezer-es.html`, `/welcome/freezer-en.html`.
- Links from the existing corresponding landing feature card, links back,
  no app JavaScript or remote requests, self-canonical and reciprocal
  alternates. The sitemap contains only the six public canonical pages
  and pairs each locale with its own guide/landing group, as described in
  [Google localized URL guidance](https://developers.google.com/search/docs/specialty/international/localized-versions).
- The actual app at `/` remains noindex. No changes to account or private
  household access. No external trackers, analytics, outreach or advertising.
- Synthetic images captured at 1440×880 from the credential-free local build.
  Each fresh context receives only hardcoded freezer fixtures and rejects
  external network requests. Inspect each image before publishing.

To refresh the captures, serve a credential-free build on loopback:

```sh
VITE_SUPABASE_URL='' VITE_SUPABASE_ANON_KEY='' VITE_OUTBOX_ENABLED=false npm run build
npm run preview -- --host 127.0.0.1 --port 4187 --strictPort
# In the same local environment with installed Playwright Chromium:
node scripts/capture-freezer-guide.mjs
node scripts/generate-public-landing.mjs
```

## After approved deployment, measure without tracking users

For the three guides and three original landing pages, run the public
response audit; verify the sitemap and private root noindex. Inspect each
guide using Search Console's [URL inspection](https://support.google.com/webmasters/answer/9012289/).
A clean live test means eligible, not actually indexed. Submit the updated
sitemap only after deployment and owner approval; avoid repeated requests.

At 7, 28 and 56 days after launch, if Search Console returns enough data:
record the actual indexed count per language, impressions, clicks, CTR and
the few visible non-brand query themes. Compare consecutive 28-day periods
only when both periods exist and separate brand queries. Zero impressions or
withheld low-volume query data are not proof that there is no demand.
[Performance report](https://support.google.com/webmasters/answer/7576553)
shows Google Search visibility, not household registrations or app use.
Don't introduce client-side tracking or infer individual users. Make changes
only where observed queries or pilot feedback identify a genuinely useful
gap; no paid services or campaigns. The other clusters remain explicitly
unimplemented until reviewed with evidence and owner approval.
