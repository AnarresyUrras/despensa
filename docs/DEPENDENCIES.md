# Dependency inventory (DOC-01)

Checked 2026-12-20 against [main at `a898db4`](https://github.com/AnarresyUrras/despensa/commit/a898db45714089bab21dbbf8226eddbf9e843345)
using Node 24.24.0 and npm 11.21.3. The [manifest](../package.json) declares Node
24.x and [npm engine enforcement](../.npmrc). The repo does not declare a
separate npm engine. Use `npm ci` and the checked-in
[lockfile](../package-lock.json); the declared range is not the installed version.

## Direct dependencies

### Browser runtime

| Package | Declared | Locked | Purpose |
| --- | --- | --- | --- |
| `@supabase/supabase-js` | `^2.49.1` | `2.120.0` | Auth, API, Realtime and Storage client |
| `@tesseract.js-data/deu` | `1.0.0` | `1.0.0` | German OCR language model (bundled locally) |
| `@zxing/browser` | `^0.2.1` | `0.2.1` | Browser barcode interaction |
| `@zxing/library` | `^0.23.0` | `0.23.0` | Barcode decoding |
| `lucide-react` | `^1.90.0` | `1.90.0` | Interface icons |
| `pdfjs-dist` | `6.5.438` | `6.5.438` | Local PDF rendering and text extraction |
| `react` | `^19.3.1` | `19.3.1` | Component runtime |
| `react-dom` | `^19.3.1` | `19.3.1` | Browser renderer |
| `tesseract.js` | `7.0.0` | `7.0.0` | Local OCR worker |

### Development and validation

| Package | Declared | Locked | Purpose |
| --- | --- | --- | --- |
| `@eslint-react/eslint-plugin` | `5.30.8` | `5.30.8` | React and JSX lint rules |
| `@eslint/js` | `10.0.1` | `10.0.1` | ESLint base rule presets |
| `@playwright/test` | `1.66.0` | `1.66.0` | Local and isolated hosted browser tests |
| `@testing-library/react` | `^16.3.3` | `16.3.3` | React interaction testing |
| `@vitejs/plugin-react` | `^6.3.1` | `6.3.1` | Vite JSX and development transform |
| `@vitest/coverage-v8` | `^5.1.2` | `5.1.2` | Optional test coverage provider |
| `eslint` | `10.16.0` | `10.16.0` | Static analysis |
| `eslint-plugin-react-hooks` | `7.1.1` | `7.1.1` | Hooks and React lint safeguards |
| `espree` | `11.2.0` | `11.2.0` | Static syntax parsing for the module boundary audit |
| `fake-indexeddb` | `6.2.9` | `6.2.9` | Isolated durable outbox tests |
| `globals` | `^17.15.0` | `17.15.0` | Lint environment globals |
| `jsdom` | `^31.2.0` | `31.2.0` | DOM integration test environment |
| `typescript` | `6.0.3` | `6.0.3` | Lint-tooling peer dependency; application remains JavaScript |
| `vite` | `^8.4.2` | `8.4.2` | Development server and production build |
| `vitest` | `^5.1.2` | `5.1.2` | Unit and integration runner |

## Registry and advisory check

Run these commands from a disposable checkout at the exact revision under
review. Capture the date, npm version, registry response and exit codes.
Do not run `npm audit fix` or change the lockfile as a documentation step.

```sh
node --version
npm --version
npm ci
npm audit --json
npm audit --omit=dev --json
npm outdated --json
```

- Full lockfile audit: exited 0; 0 findings reported.
- Runtime-only audit: exited 0; 0 findings reported.
- Direct update check: exited 1 with results; 8 packages listed.
  `Wanted` is the registry version eligible under the declared range;
  `Latest` is the release tagged latest, not a compatibility guarantee.
- This is a point-in-time registry result, not a proof of safety or the
  absence of defects. It is not a scanner for OAuth settings, Supabase managed
  services, CDN infrastructure, the Edge Function runtime, or browser updates.

| Direct package | Current | Wanted | Latest |
| --- | --- | --- | --- |
| `@eslint-react/eslint-plugin` | 5.30.8 | 5.30.8 | 5.30.9 |
| `@playwright/test` | 1.66.0 | 1.66.0 | 1.66.1 |
| `@supabase/supabase-js` | 2.120.0 | 2.120.1 | 2.120.1 |
| `eslint` | 10.16.0 | 10.16.0 | 10.17.0 |
| `jsdom` | 31.2.0 | 31.3.0 | 31.3.0 |
| `lucide-react` | 1.90.0 | 1.94.0 | 1.94.0 |
| `typescript` | 6.0.3 | 6.0.3 | 7.1.2 |
| `vite` | 8.4.2 | 8.4.4 | 8.4.4 |

Treat these as maintenance candidates, not incidents. If an update is approved,
test the Supabase client in the isolated hosted environment; retest both browser
profiles when updating Playwright or its Chromium revision; update and test ESLint,
its plugins and the TypeScript peer together where required. Keep major updates
separate from I18N. No dependency was changed by DOC-01.

## Browser coverage and optional services

- Local E2E uses desktop Chromium and the Pixel 7 Chrome profile. The profile is
  emulation, not a physical Android device; no Safari/Firefox coverage is claimed.
  See [Testing](TESTING.md) for executable commands and the hosted test guard.
- Barcode scanning, camera input and PWA installation depend on the browser and
  device capabilities. File/manual input remains distinct from camera capture.
  The service worker caches same-origin requests; it does not cache Supabase.
- The core app runs without Supabase in fictional local/demo mode. Hosted Auth,
  database, Storage, Realtime and optional restock delivery need the separately
  configured services described in the [current baseline](PROJECT_BASELINE.md).
  Frontend variables expose no server-only credentials. Receipt OCR assets are
  served locally by the Vite build; no hosted OCR account is required.
- The absence of a translation dependency is intentional at this snapshot.
  [#165](https://github.com/AnarresyUrras/despensa/issues/165) owns the foundation
  decision after reviewing this baseline. [#166](https://github.com/AnarresyUrras/despensa/issues/166)
  owns locale-aware formatting. Keep persisted domain identifiers and units
  independent of whichever UI translation implementation is chosen.
