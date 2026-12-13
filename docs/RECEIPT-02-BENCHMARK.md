# RECEIPT-02: local OCR benchmark

Compare recognition changes against the same source photographs. Keep real
receipts, OCR text, and ground-truth JSON outside the repository. Never commit
personal receipt data or upload it to OCR services. Use fictional automated tests.

Create a local JSON file containing an array of cases. Each case has an opaque
ID, manually verified expected fields and variants containing OCR text. Example
(fictional):

```json
[
  {
    "id": "example-01",
    "expected": {
      "retailer": "LIDL",
      "date": null,
      "totalCents": 123,
      "items": [{ "description": "TEST WARE", "amountCents": 123 }]
    },
    "variants": [
      { "id": "baseline", "text": "LIDL\nTEST WARE 1,23\nZU ZAHLEN 1,23" }
    ]
  }
]
```

Run `node scripts/receipt-ocr-benchmark.mjs <local-cases.json>` from the repository
root. Use non-identifying case and variant IDs. The report contains metrics,
not OCR text or item names. The parser must be the same across variants.

Item matching requires the normalized printed description, kind and exact
amount in cents; duplicate items count separately. Normalization only changes
case, Unicode compatibility and whitespace. Set `kind` for non-product lines.
Include `quantity` and `unit` only when explicitly verified; implicit quantities
are not scored. A missing ground-truth metadata value is not a recognition
success. A suggested total is scored separately from the recognized total. The report
includes `taxTotalSuggestionCorrect`, `paymentTotalSuggestionCorrect` and
`numericTotalSuggestionCorrect`; `suggestedTotalCorrect` is true only when
all available suggestions agree with the verified total, and null when none
can be scored. A variant may contain `spatialText` and `numericTotalText` in
addition to `text`, so that the benchmark evaluates the same receipt selection
logic as the review screen. Plain text variants remain supported.

Record the OCR engine/version, language model, segmentation mode, image size,
preprocessing method, device and elapsed recognition time separately. Compare
full-image variants using all fields; region-only experiments should not be
compared as complete receipts. Do not select candidates using benchmark ground
truth in production. Desktop OCR experiments do not establish mobile accuracy.
