# Official supermarket newsletter pilot (#334)

The deployed pilot implements **manual, local flyer review**; the development-only HTML extraction proof is separate. It does not activate a live offer feed, write the inventory or purchase ledger, persist drafts, add promotions or send alerts. No subscription addresses, private email, raw source material, credentials or tracking URLs belong in the repository.

## Use

From Offers, open “Review flyers (pilot)”. Confirm retailer (Lidl, REWE, NORMA or Kaufland), store versus delivery channel, region/postcode, validity and an official public source URL without tracking. Select PDF or PNG/JPEG/WebP pages. The separate reader reuses the already packaged version-matched PaddleOCR worker; PDF pages render with the local PDF.js worker. No retailer URL is fetched by the application, and there is no remote OCR. Page batches are limited to 80 out of at most 200 PDF pages and a total of 80 MB. Larger PDFs require an explicit page selection. Processing is sequential, bounded and cancellable. The visible page and its price rectangle anchor the evidence; native text can corroborate a visible package/condition label, but never provide an invisible price anchor.

Review each candidate against the actual source: exact variant, quantity, price, dates and conditions. Ordinary prices, starting prices and known loyalty-only prices cannot qualify as an unconditional promotion. Conflicting package sizes (e.g. 125–150 g) produce no guessed quantity. A reviewer may confirm an exact variant only after examining the evidence. A loyalty or coupon condition cannot be erased by editing. Missing or uncertain data never generates a claimed saving. OCR coverage is not guaranteed.

The comparison uses confirmed V2 purchases, authoritative household scope, non-voided actually paid prices from the last 90 days, and existing exact matches or explicitly confirmed retailer aliases. A printed promo price must be cheaper per compatible physical unit. A known REWE delivery invoice is explicitly delivery; other paid purchases need manual confirmation of channel. No optimistic purchase or fabricated normal price is a reference. Conditional prices remain review-only. A change to confirmed paid package amounts recomputes comparison and invalidates stale manual channel evidence. Duplicate reviewed offers are identified by their normalized content. Closing the panel discards the in-memory review; switching household remounts it.

## Offline NORMA HTML extraction proof (review only)

The pilot has previously observed commercial NORMA newsletters with structured text prices and quantities. A separate development-only proof now supports extracting selected fields from a **local, explicitly authorized HTML copy**. The exact commercial template selectors and extraction coverage have not been independently validated by this proof; it is not an automatic NORMA parser yet. It does not access Resend, accept an email address, retrieve a message, render HTML, resolve a URL, fetch images, save promotions, compare prices or send alerts. REWE visual/linked content is not supported by this extractor.

Use the existing dev dependency `jsdom` only in the offline CLI, never as new production code. `JSDOM.fragment` provides an inert template owner document without browsing context, script execution or resource fetching. A reviewer selects distinct **class tokens** for individual offer card containers and their name, actual price, quantity, optional condition and validity fields, and optionally an edition date field. There is deliberately no built-in guess for the real retailer markup. Example **fictional** input (the names/classes/data below do not describe the retailer's actual layout or offers):

```json
{
  "html": "<p class='date'>15.01.2035 bis 20.01.2035</p><div class='card'><span class='name'>Fixture beans</span><span class='price'>2,17 €</span><span class='size'>3 × 110 g</span></div>",
  "mapping": {
    "cardClass": "card", "nameClass": "name", "priceClass": "price",
    "packageClass": "size", "editionValidityClass": "date"
  },
  "region": "12345",
  "channel": "store"
}
```

Run `node scripts/newsletter-preview.mjs < local-private-sample.json` (after normal development-dependency installation). Use a private local file, not a public fixture, version control, or an online HTML renderer; do not keep received-message identifiers, subscription addresses, personalized links, or raw source in the repo. Output is a JSON review preview on stdout. It reports selected cards, normalized fields where explicit, omissions/ambiguous fields, and field counts; only reviewed class-scoped text is considered. It discards attributes such as href/src, does not traverse scripts or hidden subtrees, and rejects nested/overlapping/duplicate selected fields. External CSS visibility cannot be established from a static fragment, so actual visual review is still required. Input size, mapping tokens, and number of cards are bounded. Missing region or channel stay unknown; they must never be inferred from sender or a link.

Exact labeled package quantities (e.g. 3 × 110 g or 1 kg + 75 g gratis) normalize to compatible g/ml/pieces; ranges, alternative sizes and rates do not. An isolated explicit EUR amount may be a price candidate, but two amounts, discounts, starting rates, asterisks and absent EUR markers remain ambiguous. A validity start without a printed end remains incomplete, a conflicting row/edition range is not guessed, and missing condition text remains **unknown**, never unconditional. Output always has `state: review-required`, no verified source URL, and cannot pass `normalizeNewsletterOffer` or produce an alert. Explicit verification against the correct public source/store/channel/region/date and review of visible actual price and terms must precede any reuse of the existing comparison path.

Synthetic local regressions exercise the actual CLI, fragment isolation, explicitly scoped fields, ambiguous prices/quantities/dates, suppressed and nested content, loyalty conditions, source-gate rejection and safe malformed-input reporting. Before adapting the mapping for NORMA, inspect an explicitly authorized test-inbound message without clicking links, and benchmark candidate fields against the already reviewed official-sample counts; preserve only minimized synthetic structure in tests. No production receiving integration is enabled.

## Offline newsletter ↔ flyer coverage benchmark (review only)

The next step measures agreement between **two explicitly reviewed local
samples of the same retailer, store/delivery channel, region and edition
dates**. It does not retrieve a newsletter or flyer, open a personalized
link, compare a household's purchases, calculate savings, approve an
offer, store a draft, send a notification or activate the pilot. Use only
already authorized source material. Do not copy raw newsletters, receipts,
images, account or subscriber data, message IDs, tracking links or
credentials into the benchmark input or repository.

1. Review the commercial newsletter and official flyer independently for
   the same store/delivery channel, region/postcode, and edition date
   window. Record the scope for each; do not infer scope from an email
   sender, a link, or an adjacent retailer's edition. If exact scope
   cannot be established, stop and record the coverage as unassessed.
2. Transcribe the **minimal, actually reviewed** fields for each candidate,
   including the exact product name/variant, package contents, actual
   price in whole EUR cents, unit, offer validity and explicit conditions.
   Do not treat ordinary reference prices, discount amounts or starting
   rates as commercial offers; leave uncertain cards unreviewed.
   A declaration of no condition is valid only after examining the
   actual offer; do not auto-promote a parser's unknown condition to
   unconditional. A conditional price needs its printed condition text.
   Use `offer` for reviewed commercial offer cards. Record link-only,
   preview/teaser and unread or unconfirmed cards as counts separately.
3. Save the two minimal lists outside the repository in a private local
   JSON file. Use the existing offline HTML preview (where applicable)
   and manual flyer reader only as review aids; their raw candidates
   **cannot be benchmark rows**. Do not paste their evidence/OCR/raw
   HTML fields into the input. Review, select, and transcribe fields
   explicitly. No source URL is required for offline local evidence;
   never invent one. If supplying the optional `sourceUrl` on an offer,
   use only an already verified official public reference without
   query, tracking, fragment or credentials, not an email URL.
4. Run `node scripts/newsletter-coverage.mjs < local-private-reviewed.json`.
   Standard output is a versioned **counts-only** JSON report;
   invalid input errors use fixed codes and echo no content. The
   script is development-only (Node.js) and never writes a file or
   uses a provider, database or network.

Example input (**synthetic; not a NORMA offer or genuine edition**):

```json
{
  "newsletter": {
    "reviewed": true,
    "scope": {"retailer":"NORMA","channel":"store","region":"12345","validFrom":"2035-01-15","validUntil":"2035-01-20"},
    "rows": [
      {"kind":"offer","reviewed":true,"offer":{"retailer":"NORMA","channel":"store","region":"12345","validFrom":"2035-01-15","validUntil":"2035-01-20","name":"Fixture beans","quantity":330,"unit":"g","priceCents":217,"condition":"unconditional","conditionText":""}},
      {"kind":"link-only","reviewed":true},
      {"kind":"preview","reviewed":true},
      {"kind":"offer","reviewed":false}
    ]
  },
  "flyer": {
    "reviewed": true,
    "scope": {"retailer":"NORMA","channel":"store","region":"12345","validFrom":"2035-01-15","validUntil":"2035-01-20"},
    "rows": [
      {"kind":"offer","reviewed":true,"offer":{"retailer":"NORMA","channel":"store","region":"12345","validFrom":"2035-01-15","validUntil":"2035-01-20","name":"Fixture beans","quantity":0.33,"unit":"kg","priceCents":217,"condition":"unconditional","conditionText":""}}
    ]
  }
}
```

The sample-level `reviewed: true` explicitly confirms scope; each
reviewed offer must also be marked reviewed individually. A reviewed
offer requires the shown fields (positive actual cents, compatible
package quantities in `g`, `kg`, `ml`, `l` or `pieces`,
verified inclusive dates, `conditional` with condition text or
`unconditional` and empty condition text). No raw candidate
fields or arbitrary input properties are accepted. A row outside
its reviewed edition/channel/region/retailer is invalid, not silently
reassigned. Non-offer or unreviewed entries contain only `kind`
and `reviewed`; don't attach a URL or payload. Each source is capped
at 1,000 entries and input at 2 MiB. The existing manual-offer
normalization verifies the explicitly reviewed local metadata,
unit, positive actual price and condition fields. This is intentionally
not a newsletter-source authorization check, and no benchmark result
can be used as a promotion row.

Interpretation (all counts, no names/values or savings):
The report always has `state: offline-review-only` and
`sourceVerified: false`; these are reviewer-transcribed assertions,
not an independent verification of the original sources.

- `newsletter` and `flyer` separately report total rows,
  comparable reviewed offer rows, link-only, preview, unreviewed
  and invalid counts. Invalid counts include shape, fields, out-of-scope
  and unknown-condition reasons. Unreviewed and invalid cards are
  **not** evidence that an offer is missing from the other source.
- `scopeMatches: false` identifies only the mismatching scope field
  names, with `comparison: null`; no pairings are attempted. A nationwide
  vs postcode scope, store vs delivery, different retailer or merely
  overlapping edition dates are mismatches, not automatic matches.
- For matched scopes, product identity requires exact normalized name
  (case/Unicode/whitespace only, no fuzzy matching, alias, plural
  guess or variant inference) and exact physical package amount and
  dimension. For example, 330 g and 0.33 kg are the same mass, but
  330 g and 330 ml are not. Near quantities are not rounded into
  equal packages just to make a match. Repeated identities on either
  side are counted as ambiguous groups and rows, including duplicates
  only present on one side; the benchmark does not choose one based
  on price or dates.
- A unique pair is exact only if its actual EUR cents, known condition
  including printed condition text (case/Unicode/whitespace only),
  and both row validity dates agree. Exact **conditional** agreements
  are separate from exact unconditional agreements; neither verifies
  savings or eligibility for a particular customer. For non-exact
  unique pairs, price/condition/date mismatch counts may overlap:
  the total is the number of differing pairs, not their summed
  reasons. Two unknown conditions are never exact.
- `newsletterOnly` and `flyerOnly` count otherwise valid unique
  reviewed rows without an exact identity on the other side. The
  same-name/different-package counts are subsets of those unpaired
  counts, not paired variants. The benchmark cannot say whether a
  missing identity was absent in the source, unreviewed, unreadable,
  or missed by extraction.
- For matched scopes, each source's comparable rows equal exact pairs
  + differing pairs + its rows in ambiguous groups + its unpaired
  rows. Report numerator and denominator from both sources together
  with invalid/link-only/preview/unreviewed counts; **do not claim a
  percentage of the entire leaflet** if manually reviewed coverage
  is incomplete. An empty set or unmatched scope is unassessed,
  not proof of zero offers or successful extraction.

The synthetic example gives one exact unconditional pair and the three
non-comparable newsletter rows in their own categories. Synthetic
regressions cover all these categories, scope mismatches, invalid
metadata and source references, duplicate identities, near quantities,
conditional and differing prices/conditions/dates, minimal CLI output
and safe malformed/oversized input errors. They exercise the same
operator-usable CLI, but they are **not a real commercial benchmark**.

Reviewed pilot findings remain separate from this synthetic benchmark. NORMA
had readable but partial product/price coverage; REWE was largely visual
with a digital leaflet link; Lidl's first sample concerned online promotions.
On 2 January 2027 the first commercial Kaufland sample contained 14 product
offer groups, 11 grocery. All 14 names and payable prices matched the 59
displayed weekend-offer rows on the official store overview
(https://filiale.kaufland.de/angebote/uebersicht.html, same Saturday).
Thirteen explicitly matched package amounts; one XL pack had matching unit
rates but no explicit weight in the listing. The dedicated six-item featured
offer section matched six of six. These are counts of the reviewed public
listing section, **not** of the whole flyer, local branch, or successful
machine extraction. No raw email or source tracking URLs are retained.

### Kaufland: offline plain-text review proof

`node scripts/kaufland-newsletter-preview.mjs` accepts bounded JSON from stdin
with operator-selected `cards` (fields `name`, `price`, `package`, `validity`,
optional `deposit`) plus explicitly confirmed `currency` (`EUR`), `region`,
`channel`. The reviewer extracts fields from a known offer card; do not pass
an unverified full message or select neighboring fields. Exact ordered
percentage/previous/current prices require arithmetic corroboration; explicit
`nur` prices can carry a limited-stock mark. Explicit card/ordinary pairs
keep the lower loyalty price conditional and the ordinary price separate from
historical reference prices. The optional deposit stays separate. Alternative
package sizes, ranges, and unlabelled prices are unresolved; one explicitly
printed day is accepted only with its validity label. All outputs remain
review-required, omit source URLs, and cannot activate alerts or promotions.
The sample tests use invented brand and price data, including incompatible
units, coupon text and ambiguous ranges. No network access, tracked links,
remote image loads, or activation is introduced. Actual layout segmentation,
terms, complete regional coverage, and automated receiving remain unverified.
Keep #334 open.

## Pending source validation and inbound architecture

All four official newsletter subscriptions were tested separately; the manual implementation is not evidence that commercial email content matches a particular store flyer. Compare authorized commercial newsletter samples, when received, to the same store/channel/week leaflet: count exact usable matches, unmatched/different terms, email-only offers, link-only entries, and previews separately. Do not fetch personalized tracking links or assert equivalence across dates or channels. Store-only offers differ from REWE delivery prices and loyalty conditions (including Kaufland Card XTRA).

Receiving integration is not implemented. Before any activation, establish a least-privilege receiving-only integration. Resend's received-email webhook metadata does not necessarily include message bodies, and its content API requires a full access key, not sending access. Do not put that production key in a browser, repository or parser. Verify signed raw requests with bounded input and timestamp, deduplicate event/email ids, filter the exact pilot recipient and independently validate sending identity. No remote HTML execution, arbitrary link following, personal mailbox or paid service. Store minimal normalized evidence only. Require new tests and separate production approval for automated ingestion or notifications.

Primary official references:
- https://resend.com/features/inbound
- https://resend.com/docs/dashboard/api-keys/permissions
- https://www.lidl.de/c/newsletter-anmeldeseite/s10005754
- https://www.rewe.de/service/newsletter/
- https://www.rewe.de/service/faq-app/
- https://www.norma-online.de/de/newsletter/
- https://filiale.kaufland.de/service/newsletter.html
- https://filiale.kaufland.de/prospekte.html

Synthetic regression tests cover evidence validation, range and loyalty ambiguity, invisible PDF prices, normalized units and exact paid reference comparisons; browser tests use generated image and explicitly selected page 102 of a generated PDF. Authenticated V2 coverage uses a disposable, synthetic household and confirms no ledger writes after review. Keep #334 open while automated inbound and real source coverage remain pending.
