# Translation infrastructure (I18N-01A)

[#165](https://github.com/AnarresyUrras/despensa/issues/165) introduces an opt-in
translation API, not a language switch or a translation of the interface. The
existing German UI, `<html lang="de">`, and storage schemas are unchanged.
Only German is registered in the production resource set. Non-German fixtures
used in unit tests do not register application locales.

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
  device's time zone cannot move the day. Keep timestamp handling separate.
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

## Validation

```sh
npx vitest run tests/unit/i18n.test.js tests/unit/i18n-formatters.test.js
```

The focused tests run in Node and cover the German default, regional and
per-message fallback, safe missing-message handling, strict diagnostics,
malformed resources, literal input, plural categories,
and isolated translators. Because #165 does not wire translations into live
views, existing UI and synchronization tests still run unchanged as regression
checks. Hosted verification and screen-by-screen language coverage are tracked
separately in [#179](https://github.com/AnarresyUrras/despensa/issues/179).
