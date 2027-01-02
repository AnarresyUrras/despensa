# #378 · Direct receipt and invoice review

Accepting the original photo still starts recognition, but a completed reading
now opens the existing normalized purchase review directly. A parsed delivery
invoice already opened this form and continues to do so. Neither path writes
anything on recognition, draft creation, assignment, or editing. Saving remains
explicit and uses the existing checked purchase contract and duplicate controls.

The top review overview reports lines whose current fields are ready and those
with unresolved evidence, including missing descriptions, invalid amounts,
ambiguous/unset/stale product destinations, missing storage location, quantity
or package metadata. It reports calculated total and difference separately;
unassigned or oversized discounts remain pending even when amounts balance.
Ready does **not** mean the purchase has been confirmed, or OCR is perfect.
Recognized lines and explicit expense destinations are compact by default,
editable via their disclosure. Missing fields open initially, or when newly
invalid; completing a field does not close an editor beneath the user's focus.
Invoice adjustments remain separate fixed expense lines; Bonus/card payment,
Pfand and purchase totals retain their existing contract.

Reader/format/recovery and raw diagnostics remain accessible from the advanced
disclosures. A changed format is applied only explicitly after confirming the
replacement of the current review, with the same purchase ID; declined changes
retain every field. Alternate reader previews and independent reviewed stages
keep their existing restore behavior. Retaking or cancelling a reviewed photo
asks before discarding it; the explicit discard action preserves its existing
pending-sync protection. A language change neither restarts recognition nor
discards a draft. The local household-scoped snapshot continues to contain the
original reading, draft ID, edits, and alternate readings, queued before paint.
Invoice privacy and recovery remain unchanged.

Synthetic tests cover a 20-line review with 16 ready positions and four real
issues, in DE/ES/EN; edit/open/close and resume preserve evidence without
submitting. Authenticated V2 scenarios cover photo confirmation, Paddle and
Tesseract alternatives, reload/offline draft recovery, expense-only/deposit
lines, product assignment, invoice adjustment and duplicate checks. No schema
or production changes.
