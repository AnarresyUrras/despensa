# Translation infrastructure (I18N-01A)

[#165](https://github.com/AnarresyUrras/despensa/issues/165) introduces an opt-in
translation API, not a language switch or a translation of the interface. The
existing German UI, `<html lang="de">`, and storage schemas are unchanged.
This first step registered only German. The current locale set is described
in the release sections below. Test fixtures never register locales.

## Why this approach

After reviewing the [DOC-01 dependency inventory](DEPENDENCIES.md), use small,
versioned JavaScript resources and the platform's
[ECMA-402 internationalization API](https://tc39.es/ecma402/2026/). The required
operations are locale resolution, message lookup, plain-text interpolation, and
cardinal plural selection with `Intl.PluralRules`. No dependency, network
translation service, global locale, or database field is needed. This is not a
full ICU message parser. Number, date, and EUR formatting belong to
[#166](https://github.com/AnarresyUrras/despensa/issues/166); preference selection,
persistence, and document language updates belong to
[#178](https://github.com/AnarresyUrras/despensa/issues/178).

## Resources and stable keys

- Put application-owned German messages in
  [`src/i18n/locales/de.js`](../src/i18n/locales/de.js), under a namespace that
  owns the message (`common`, `sync`, or a later feature namespace).
- Use a semantic, dot-separated key such as `common.actions.cancel` or
  `sync.pendingOperations`. Each segment begins with a lowercase ASCII letter
  and can continue in camelCase with digits. Keep a key when rewording its text.
  Do not use the literal German sentence, a database identifier, or a dynamic
  user-supplied key. Keep different meanings on separate keys even if their
  translations currently look identical.
- The initial resource copies reusable German labels; existing call sites still
  use their previous text. In a follow-up feature ticket, use keys for new or
  revised application-owned strings in that feature. Do not sweep unrelated
  screens. A button label, accessibility text and a status message are complete
  messages, not pieces to concatenate.
- Resources are explicit imports. Missing translations can be left out; an empty
  string is not a translation. Do not register an incomplete resource set as a
  released language. The compiler rejects unknown keys, invalid templates,
  changes between text and plural forms, and variables not declared by the
  German message. A translation may omit a variable when the text does not need
  it.

## Translation behavior

```js
import { i18n } from './src/i18n/index.js';

const german = i18n.forLocale('de-DE');
german.t('common.actions.cancel');                   // Abbrechen
german.t('sync.pendingOperations', { count: 1 });     // 1 ausstehender Vorgang
german.t('sync.pendingOperations', { count: 3 });     // 3 ausstehende Vorgänge
```

- A translator resolves the requested locale, then any registered parent of
  that locale, and finally German. Unknown or invalid locale tags use German.
  If a key is absent in all those catalogs, the app throws a diagnostic in
  development and returns German “Text nicht verfügbar” in production. Internal
  keys never become display text. A bare `createI18n(resources)` uses safe
  display text; use `{ strict: true }` in tests to assert diagnostics.
  Concurrent translators do not modify each other's locale.
- Use `{name}` for interpolation. Only own string and finite numeric values are
  substituted. Missing or invalid values leave the placeholder visible.
  Replacements are plain text and are not expanded again. Render them as normal
  React text, not markup.
- A plural message is a map of cardinal categories such as `one` and `other`;
  `other` is required. Pass a finite numeric `count`. A missing or invalid count
  follows the same diagnostic/display-text policy as an unresolved key.
  If the selected category is absent, use that message's
  `other` form. Apply plural rules for the language supplying the message, not
  the language that requested it.
- Pass product, recipe, retailer, or location names through untouched only when
  inserting them into an application-owned sentence. Never translate or
  persist translated IDs, RPC arguments, canonical units, ingredient matching
  keys, OCR output, receipt content, or user-entered records.

## Locale-aware display formats (I18N-01B)

[#166](https://github.com/AnarresyUrras/despensa/issues/166) provides opt-in
formatters. Existing screens keep their German formatting. Pass the intended
formatting locale explicitly; invalid or unavailable locale tags fall back to
`de-DE`, never to the browser or server locale. Regional formats can be used
without registering or shipping UI translations for that locale.

```js
import { createLocaleFormatters } from './src/i18n/index.js';

const formats = createLocaleFormatters('es-ES');
formats.formatDate('2026-01-03');                    // 3/1/2026
formats.formatNumber(12345.5);                       // 12.345,5
formats.formatEur(12345.5);                          // 12.345,50 €
```

- `formatDate` accepts a Gregorian calendar day in `YYYY-MM-DD` form, not a
  timestamp or a `Date` object. It anchors the day in UTC for display, so a
  device's time zone cannot move the day. Use `formatTimestamp` separately
  for display of a stored timestamp with an offset. It defaults to the device's
  time zone; pass `{ timeZone }` when constructing the formatters to choose
  another. `formatTimestamp(value, { dateOnly: true })` shows the calendar day
  of that same instant in the chosen zone.
- `formatNumber` accepts a finite number. Optional display controls are
  `minimumFractionDigits`, `maximumFractionDigits`, `maximumSignificantDigits`
  and `useGrouping`.
- `formatEur` accepts a finite amount in **euros**, not integer cents. It uses
  EUR and displays two decimal places. It does not convert currency or change
  stored amounts or arithmetic. Existing cent-based paths must keep their
  integer calculations and convert explicitly only for display.
- These formatters return an empty string for invalid or missing values. Use a
  screen-specific placeholder if needed. Zero is valid. Do not feed localized
  output back into form parsers, inventory records, or API payloads.

## Navigation and application shell (I18N-02)

[#167](https://github.com/AnarresyUrras/despensa/issues/167) is the first
migration to the catalog. The app binds the default German translator and passes
it to its header, navigation, global notices and footer. The header uses the
same translator for sync labels. Locale selection is still out of scope (#178).

- Use `shell.nav.*` for full accessible labels and dedicated shorter mobile
  labels where needed. Keep tab IDs, focus, disclosure and navigation guards
  independent of display text.
- The shell translates the notices it owns, not messages supplied by a feature.
  Sync status identifiers and write/read-only rules do not depend on the label.
- Insert the user's household name as plain text with interpolation. Keep the
  Squiroo name, user content, and persisted values unchanged. Auth, household
  setup, feature views and generic control text are not migrated here.

Run `npx vitest run tests/integration/i18n-app-shell.test.jsx` for coverage of
localized accessible names, compact labels, canonical tab IDs, per-message
fallback, sync states and literal household text. The Spanish catalog in that
test is a fixture, not a released language.

## Shared controls (I18N-03)

[#168](https://github.com/AnarresyUrras/despensa/issues/168) localizes text
owned by the shared edit form, location selector, search and view controls,
and movement log. Pass the same locale's `t` and `formats` when opting into
another language. Until #178, existing callers use the German defaults.

- Reuse `common.actions.*` for standard form actions. Keep labels, hints,
  validation text, search placeholders, and empty-state text supplied by
  callers as-is; translate them later within the owning feature.
- Only display formatting changes in the log: dates and record counts use the
  chosen locale without modifying underlying timestamps or counts. Keep
  submitted field values, location IDs, user-entered names and units unchanged.

## Dashboard (I18N-04)

[#169](https://github.com/AnarresyUrras/despensa/issues/169) localizes the
dashboard's page heading, summary cards, today's meal, expiry alerts,
shopping preview and savings tip. It uses locale-aware display numbers and
calendar dates; `formatWeekdayDate` keeps the compact German date label.
The composed cooking and meal-plan views are left to their own tickets.

Use expiry status and the number of days for presentation; do not infer
severity from translated text. Keep canonical item and meal names, units,
navigation IDs, availability thresholds, preview limits, and plan dates
unchanged.

## Pantry and inventory (I18N-05)

[#170](https://github.com/AnarresyUrras/despensa/issues/170) localizes the
pantry, inventory forms, search and status text, scan review, consumption
controls and kitchen editor. Inventory-owned components use the same
translator and formatters from the inventory view. The isolated scanner
uses the German default until locale selection is wired.

Use catalog labels for synthetic options and kitchen preset controls, but
keep their IDs, stock units, counts, dates, persisted default names and
household-entered text unchanged. A stored movement note is not a
translation key. Consumption validation uses error codes for display;
backend and external error details are not reinterpreted. The shared
freezer picker and catalog-specific scan results stay in their own scope.

## Freezer (I18N-06)

[#171](https://github.com/AnarresyUrras/despensa/issues/171) localizes the
freezer inventory, search and filters, map and layout editor, compartment
picker, portion-transfer UI, and freezer-owned prompts. Quantities and
calendar dates are formatted only for display. Stored names, locations,
recipe content, historic movement text, canonical classifications and
M/S portion counts remain unchanged.

Use fixed coordinate and classification IDs for filters and transfers, not
labels. The freezer location picker can use the current inventory
translator when embedded in Vorrat. Recipe editors and other cooking
workflows are not migrated here.

## Catalog and offers (I18N-07)

[#172](https://github.com/AnarresyUrras/despensa/issues/172) localizes catalog
forms and validation, price comparison and history, offer filters, catalog
scan results, and the purchase prompt reached from offers. Prices in euros,
per-unit prices, quantities and calendar dates are formatted only for display.
Mobile comparison labels and accessibility names use the same catalog.

Keep rating, filter and location IDs independent of translated labels. Preserve
product, retailer and location names, canonical units and barcodes, price
input parsing, thresholds and persisted purchase and history records.

## Shopping and expenses (I18N-08)

[#173](https://github.com/AnarresyUrras/despensa/issues/173) localizes the
shopping list, progress, confirmation forms, expenses, and receipt capture,
review and diagnostics. Accessible names and responsive table labels use
catalog messages. Display formatting does not feed back into form parsers.

Keep projected decisions and user records unchanged, including stock and
retailer IDs, calendar-date inputs, OCR text, receipt evidence, cent arithmetic
and operation arguments. Diagnostic exports remain machine-readable and
untranslated. Cooking-specific messages remain in the recipes scope.

## Recipes and cooking (I18N-09)

[#174](https://github.com/AnarresyUrras/despensa/issues/174) localizes recipe
editors, PDF review, ingredient matching and assignment, cooking mode,
completion prompts and timers. Keep slot, timer and ingredient identities
independent of labels. Do not change recipe text or imported evidence,
matching/search inputs, saved units, timer duration, or stock deductions.
Weekly planning controls still belong to #175.

## Meal planning (I18N-10)

The `mealPlan.*` catalog covers the daily grid, scheduling picker, suggestion
confirmation, and plan validation/synchronization notices. Dates and amounts
are formatted for display only. User-entered names and categories, ISO dates,
plan IDs, reservations, and the persisted movement text retain their existing
contracts.

## Pets and notifications (I18N-11)

The pet-location shortcut, recurring consumption form and stock forecasts
reuse the inventory catalog introduced in I18N-05. The shortcut keeps the
canonical default location name `Haustiere`; existing location names and
stock units are still user data. Forecasts format dates and numbers only
for display, without changing the schedule or thresholds.

The `notifications.restock.*` catalog covers in-app email preferences,
including loading, verification, saving and retry messages. The preference
retains its boolean value and household scope. This app-only migration does
not change the separately delivered German email template or its worker.

## Authentication and household settings (I18N-12)

The `auth.*` and `household.*` catalogs own sign-in, registration, logout
confirmation, household setup, selection notices, and invitation-code
controls. Auth modes, email and password values, household membership,
invite codes, and the persisted default household name remain unchanged.
Backend error details pass through as before. An active membership read
does not restart merely because the display language changes.

## Selecting a language (I18N-13)

The active locale follows the valid explicit preference for the current
account on this device, then the first supported browser language (including
its base language), then German. Guests use a separate preference. Changing
or signing out of an account does not carry its choice to the next account.
The preference is browser-local, not shared across devices or households.
If storage is unavailable, an explicit choice lasts until reload.

App views and actions use the selected translator and display formatters.
The document language follows the active locale. The picker appears only
when more than one complete catalog is registered. Tests can inject
additional catalogs without publishing them.

## Validation

```sh
npx vitest run tests/unit/i18n.test.js tests/unit/i18n-formatters.test.js
```

The focused tests run in Node and cover the German default, regional and
per-message fallback, safe missing-message handling, strict diagnostics,
malformed resources, literal input, plural categories,
and isolated translators. Existing UI and synchronization tests also run as
regression checks while individual screens move to the catalog. Hosted
verification and screen-by-screen language coverage are tracked
separately in [#179](https://github.com/AnarresyUrras/despensa/issues/179).

## Release verification (I18N-14)

The German and fixture-Spanish integration test goes through the real app:
reserve a recipe, consume pantry stock, check off a shopping item and
reopen the app. It compares records across languages, including IDs,
quantities, stored names, and reservation dates. Locale choice also does
not change the reported sync status kind, including unconfirmed and failed
writes. Existing cooking completion, durable queue and offline/realtime
tests cover the underlying operations; this check does not exercise a live
cloud or production household.

The audit found hardcoded labels in the weekly cooking panel. Its controls,
accessible names, shortage counts and statuses now use the recipe catalog;
recipe names, link targets, ingredient units, and selection keys stay intact.
The local browser regression checks an unsupported preference with a German
browser and confirms that reloading does not mutate the existing demo
records. It uses the same isolated browser configuration as #138.

Verification boundaries: app-language coverage does not include retailer OCR
source text, user-entered names, backend-supplied raw errors, historical
movement notes or the separately rendered German notification email.
Before registering a new production language, review catalog coverage,
remaining app-owned strings and mobile label lengths as part of that
language's release. Cloud E2E and production deployment are separate gates.


## Spanish (I18N-15)

Spanish was the first additional application locale. Spanish (Spain) browser
preferences resolve to the Spanish catalog; German remains the fallback.
The Spanish catalog covers all German resource keys, including plurals and
interpolation tokens. User-entered text, preset data already stored in a
household, receipt OCR source text, backend errors and the restock email
template are not translated by this registry.

The browser regression covers Spanish navigation at 320 px and 1280 px,
checks that key screens fit the viewport, and verifies that switching back
to German persists after reload without mutating demo household records.


## English (I18N-16)

The registry now includes English. English browser locales such as
`en-GB` resolve to the complete English catalog. German remains the fallback
for unsupported locales, and display language does not alter household data.
The English browser regression checks desktop and narrow mobile layouts,
language selection and persistence, and unchanged demo records after reload.
The same untranslated data and notification boundaries apply as for Spanish.
