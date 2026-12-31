# SEO-02 — Localized product landing enhancement (#317)

The landing generator now includes six truthful feature descriptions, a compact
three-step workflow, installation instructions and a public/private boundary
explanation in all three languages. Receipt recognition requires review and
price or portion-cost estimates depend on available measurements and confirmed
price data; public copy does not promise automatic recognition or guaranteed savings.

The screen examples are JPEG captures of the actual credential-free local app,
not mockups or production screenshots. Each locale uses a fresh browser context,
a hardcoded synthetic kitchen and shopping fixture and a network guard. To refresh
samples (no real household credentials or storage state):

```sh
VITE_SUPABASE_URL='' VITE_SUPABASE_ANON_KEY='' VITE_OUTBOX_ENABLED=false npm run build
npm run preview -- --host 127.0.0.1 --port 4187 --strictPort
# In a separate shell, with Playwright Chromium installed:
node scripts/capture-public-landing.mjs
node scripts/generate-public-landing.mjs
```

Only publish after checking the generated pictures for synthetic content and
readable UI. Screenshots are illustrative local mode; the shared-account and
normalized purchase workflows remain authenticated app features. The pages run
no app JavaScript or remote analytics, retain the original app-opening links,
reciprocal language metadata, and the private root app's intentional noindex.
