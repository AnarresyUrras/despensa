# Official supermarket newsletter pilot (#334)

This draft implements only **manual, local flyer review**. It does not activate a live offer feed, write the inventory or purchase ledger, persist drafts, add promotions or send alerts. No subscription addresses, private email, raw source material, credentials or tracking URLs belong in the repository.

## Use

From Offers, open “Review flyers (pilot)”. Confirm retailer (Lidl, REWE, NORMA or Kaufland), store versus delivery channel, region/postcode, validity and an official public source URL without tracking. Select PDF or PNG/JPEG/WebP pages. The separate reader reuses the already packaged version-matched PaddleOCR worker; PDF pages render with the local PDF.js worker. No retailer URL is fetched by the application, and there is no remote OCR. Page batches are limited to 80 out of at most 200 PDF pages and a total of 80 MB. Larger PDFs require an explicit page selection. Processing is sequential, bounded and cancellable. The visible page and its price rectangle anchor the evidence; native text can corroborate a visible package/condition label, but never provide an invisible price anchor.

Review each candidate against the actual source: exact variant, quantity, price, dates and conditions. Ordinary prices, starting prices and known loyalty-only prices cannot qualify as an unconditional promotion. Conflicting package sizes (e.g. 125–150 g) produce no guessed quantity. A reviewer may confirm an exact variant only after examining the evidence. A loyalty or coupon condition cannot be erased by editing. Missing or uncertain data never generates a claimed saving. OCR coverage is not guaranteed.

The comparison uses confirmed V2 purchases, authoritative household scope, non-voided actually paid prices from the last 90 days, and existing exact matches or explicitly confirmed retailer aliases. A printed promo price must be cheaper per compatible physical unit. A known REWE delivery invoice is explicitly delivery; other paid purchases need manual confirmation of channel. No optimistic purchase or fabricated normal price is a reference. Conditional prices remain review-only. A change to confirmed paid package amounts recomputes comparison and invalidates stale manual channel evidence. Duplicate reviewed offers are identified by their normalized content. Closing the panel discards the in-memory review; switching household remounts it.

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
