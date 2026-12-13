# RECEIPT-03: experimental long receipt recognition

Keep the fast path at 4 MP and a maximum side of 4096 pixels. For the
optional advanced enhancement, portrait images or detected paper regions
with a height/width ratio of at least 1.7 may retain up to 6 MP, subject
to the same side limit. Never upscale. This is a bounded experiment, not
an empirically optimal resolution. The existing grayscale percentile
stretch and optional perspective correction remain in use. The larger
image increases transient memory use; optional preprocessing failure
continues to permit the bounded full-frame fallback.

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
