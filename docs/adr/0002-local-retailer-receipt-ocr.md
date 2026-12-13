# ADR-0002: Local OCR and retailer-specific receipt parsing

## Status

Accepted for implementation; mobile accuracy and performance validation pending.

## Date

2026-12-13

## Context

The RECEIPT-01 universal parser and original-image OCR prototype produced
incomplete retailer, date, product and total information in mobile tests.
German retailers use different layouts for quantity, tax and payment rows.
Receipt photos and raw OCR may contain personal and payment information.

## Decision Drivers

- Preserve local processing and avoid per-recognition charges.
- Preserve the original photo and the existing purchase transaction workflow.
- Improve recognition without silently inventing or overwriting amounts.
- Bound mobile processing and memory use; keep the generic parser available.
- Measure actual accuracy rather than interpreting OCR confidence as accuracy.

## Considered Alternatives

### Universal parser only

Simple to maintain but retailer-specific layout differences require increasingly
complex shared rules and increase the risk of misclassifying footer rows.

### Retailer adapters with shared parsing and validation

Keep shared amount parsing, item classification and reconciliation. Use
retailer strategies for demonstrated layout differences. This introduces
adapter maintenance but isolates format-specific behavior.

### External OCR or alternative local OCR dependencies

External recognition increases privacy and cost concerns. A different local
engine or OpenCV.js may improve accuracy, but adds dependency, download and
memory costs that have not yet been justified by mobile measurements.

## Decision

Use the existing Tesseract.js German worker with bounded alternative passes,
optional native camera capture, advisory photo quality checks and conservative
image preprocessing. Retain the generic parser and register NORMA, REWE and
LIDL adapters. Use available geometry for cautious text reconstruction and a
localized numeric total retry. Present uncertain tax, payment and numeric totals
as suggestions; users must review and explicitly accept them. Manual parser
selection reuses OCR output and requires confirmation before replacing edits.
Do not introduce a new image processing or OCR dependency in this release.

## Consequences

### Positive

- Existing review and purchase transaction interfaces are preserved.
- New retailer formats can be added independently of the OCR engine.
- OCR processing remains local; original photos are not replaced by variants.
- Fictional fixtures can verify parser behavior independently of camera hardware.

### Negative

- Multiple passes and higher-resolution photos may increase processing time
  and memory pressure on mobile devices.
- Conservative geometry may reject legitimate receipts; conservative candidate
  selection can retain an earlier incorrect amount or other recognized field.
- OCR can still omit or misread entire lines; arithmetic agreement is not
  evidence of correct product recognition. Dates and quantities can be missing.
- Mobile compatibility and accuracy remain unverified until real-device tests.

## Implementation

See [RECEIPT-02](../RECEIPT-02.md) for the architecture, validation and rollout
procedure and [benchmark](../RECEIPT-02-BENCHMARK.md) for scoring instructions.

## Related Issues

- #72
- #94
