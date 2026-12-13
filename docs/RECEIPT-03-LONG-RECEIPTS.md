# RECEIPT-03: experimental long receipt recognition

Keep the fast path at 4 MP and a maximum side of 4096 pixels. For the
optional advanced enhancement, portrait images or detected paper regions
with a height/width ratio of at least 1.7 may retain up to 6 MP, subject
to the same side limit. Never upscale. This is a bounded experiment, not
an empirically optimal resolution. The existing grayscale percentile
stretch and optional perspective correction remain in use. The larger
image increases transient memory use; optional preprocessing failure
continues to permit the bounded full-frame fallback. If original enhancement
fails or returns no image, retry once on the distinct prepared input, using
only full-frame grayscale enhancement and at most 4 MP (no perspective
correction). If this also fails, use the unmodified prepared input for PSM 4.
Do not repeat enhancement on the same input or retry after cancellation.
The OCR pass limit is unchanged.

Each `preprocess` stage records the input `source` (`original` or `prepared`),
`hasImage` on completion, and a fixed `imageFailure` category on classified
errors (decode, dimensions, canvas, draw, read-pixels, enhance, write-pixels,
encode). Optional geometry failure still permits full-frame enhancement.
No exception messages are exported.

An advanced pass with no recognized items requires another attempt even
if OCR confidence is high. Preserve the existing three full-page pass
limit and optional localized numeric pass. Prefer a product-bearing draft
over header-only noise only when the existing evidence checks permit it;
never replace a draft containing items with a header-only alternative.
All recognized items still require manual review.

Each advanced full-page parse stage records `receiptEvidence`: item count,
retailer/date/total presence and arithmetic reconciliation. These fields
are evidence of parsed content, not ground truth. The selection stages
identify whether the candidate was preferred. No raw text or product
names are included. The benchmark does not modify the purchase draft.

## Manual verification

Use the identical original image on the same Android device and browser.
Record the initial fast report and the three advanced runs. Compare
`inputSize`, `enhancedSize`, recognition/parse/selection stages, total
latency, failed preparations and the known receipt values. The same image
may not qualify for the larger budget if its aspect ratio or side limit
does not permit it. Do not compare desktop timings directly with Android.

If larger inputs cause memory-related failures or do not improve useful
recognition, reduce the optional budget rather than increasing it further.
No observed accuracy improvement or Android stability is claimed until
real-device validation is complete. Aggregate evidence does not substitute
for comparing the actual recognized product names, quantities and amounts.

## Explicit draft comparison

Use **OCR-Varianten vergleichen** for one advanced comparison rather than
running the three-attempt benchmark. The comparison requests PSM 6, 4 and
3, even if an earlier reading reconciles, within the existing full-page
pass limit. Failed and empty readings are omitted. Candidate previews show
retailer, date, product descriptions, quantities and amounts; confidence and
arithmetic agreement are not accuracy guarantees. Localized numeric retry
suggestions are not independent full-page candidates.

The initial fast result remains available. Selecting an alternative replaces
the entire editable draft only on explicit request, and asks before losing
manual edits. Re-parsing uses the selected OCR result. The initial diagnostics
and benchmarks remain independent of that choice. Candidate text is held in
memory for the active scan, not included in copied benchmark or diagnostic
reports, and not saved automatically. Cancelling leaves the current draft
unchanged. All existing purchase validation and quantity conflict checks apply.


## Experimental regional draft

**OCR nach Regionen** is a separate opt-in comparison. It reads the bounded
prepared image once with PSM 6, then uses recognized word boxes to choose two
cuts in vertical gaps near the first and third quarters of the text extent.
The resulting three full-width, non-overlapping rectangles cover the entire
image. They are positional bands, not guaranteed header, product and payment
sections. Missing or invalid geometry, or a failed/empty region, produces no
regional alternative. The cuts avoid recognized words but cannot protect text
that the baseline failed to detect. Skewed layouts may have no safe cuts.

Each band uses PSM 6 on the same image and worker. Concatenate the three
recognized texts in vertical order without borrowing any fields from the
baseline; no extra enhancement or numeric retry is performed. The regional
score is a text-length-weighted mean, not directly comparable to a full-page
confidence. At most four recognition passes (one layout read and three bands)
are attempted on the structured worker. The usual initial-read recovery may
still apply. Existing fast, advanced and benchmark behavior is unchanged.

The regional draft is available only through explicit selection in the
alternative review. Previous alternatives and manual edits remain available
until explicitly replaced; no purchase is saved automatically. All receipt
review protections apply. Compare against the original for missing or duplicate
lines and verify actual Android accuracy, memory and latency before adopting
this approach more broadly.
