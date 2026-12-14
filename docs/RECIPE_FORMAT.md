# Despensa recipe document format (RECIPE-02)

Use a text-based PDF with one recipe, selectable text and one reading column.
The visual layout may use the app palette and a dish photograph, provided the
photo does not interrupt the text reading order. Avoid print headers, footers,
sidebars, tables and decorative text interleaved with recipe content. Upload the
original dish photograph separately if it should appear on the recipe card.

## Canonical example

```text
Fiktive Gemüsesuppe

Portionen: 3
Vorbereitungszeit: 10 Min.
Kochzeit: 20 Min.

Zutaten
500 g Karotten
0,5 l Wasser
1–2 TL Öl
Salz nach Geschmack

Zubereitung
1. Karotten waschen und schneiden.

2. Mit Wasser garen.

3. Abschmecken.

Quelle: Fictional fixture
```

- Use the title as a single first text line. Use `Portionen: <number>` for a
  known positive whole-number recipe yield; do not infer yield from freezer stock.
- Put optional preparation/cooking time labels on separate lines. Omit unknown
  values. Times are recognized by the parser but are not yet persisted as separate
  structured fields; the original extracted text is retained.
- Use the standalone `Zutaten` heading and one ingredient per line. Put the
  quantity and unit before the ingredient name. Common units include `g`, `kg`,
  `ml`, `l`, `EL` and `TL`. Ranges and unquantified amounts require review;
  never invent an amount or convert to inventory packages.
- Use the standalone `Zubereitung` heading. Start each instruction with its
  sequential number followed by a period and space. Separate steps by a blank line.
- Put optional notes, nutrition and attribution after the instructions using
  the standalone `Notizen`, `Nährwerte` or `Quelle:` heading as appropriate.
- Preserve the original content and source attribution. Do not invent missing
  quantities, servings or instructions to fill the template.

## Import and confirmation

Select the PDF in **Neues Rezept**, accept the recognized draft and check all
fields before selecting **Rezept speichern und wählen**. This creates a recipe,
not a cooked batch; culinary quantities do not consume stock. Review warnings
and correct inaccurate extraction before saving. Unsupported documents may
still be entered manually. A failed save must retain the selected files and
approved draft so it can be retried without another import.

PDF text extraction is limited to 20 MiB and 50 pages. The existing attachment
storage limits are stricter: 15 MiB per PDF and 10 MiB per photo in the direct
upload path, or 5 MiB per attachment with durable outbox uploads. Keep recipe
PDFs and photographs at or below 5 MiB for compatibility with both modes.
Attachments require a connected household. The cloud editor is enabled by
default after the required migration; see the rollback switch and deployment
prerequisites in `COOKING_MODE_RECIPE_PERSISTENCE.md`.
Replacing an accepted PDF clears its imported fields and text. Changing the
recipe yield rescales supported numeric quantities, ranges and simple fractions;
unknown amounts remain unchanged and require manual review. This does not change
inventory stock.
