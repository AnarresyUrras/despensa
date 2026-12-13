// Amounts are represented in integer cents. Unknown values stay unknown.
const amountPattern = '-?(?:\\d{1,3}(?:\\.\\d{3})+|\\d+),\\d{2}-?';
const pricedLine = new RegExp(`^(.*?)\\s+(${amountPattern})(?:\\s*(?:€|EUR))?(?:\\s+[A-Z])?$`, 'i');
const totalLabel = /^(?:GESAMTSUMME|GESAMTBETRAG|ENDSUMME|SUMME|TOTAL|ZU ZAHLEN|BETRAG)(?=\s|:|$)/i;
const totalLine = new RegExp(`^${totalLabel.source}\\s*:?\\s*(${amountPattern})(?:\\s*(?:€|EUR))?$`, 'i');
const quantityPattern = '(\\d+(?:,\\d{1,3})?)\\s*(kg|g|l|ml|stk\\.?)?';
const quantityDetail = new RegExp(`^${quantityPattern}\\s*[x×*]\\s*(${amountPattern})(?:\\s*(?:€|EUR))?(?:\\s*\\/\\s*(?:kg|g|l|ml|stk\\.?))?$`, 'i');
const retailerPattern = /^(REWE|LIDL|ALDI(?:\s+(?:NORD|SÜD|SUED))?|EDEKA|KAUFLAND)\b/i;
const metadata = /^(?:ZWISCHENSUMME|NETTO|BRUTTO|MWST|UST|STEUER|BAR(?:ZAHLUNG)?|KARTENZAHLUNG|EC(?:-KARTE)?|GIROCARD|VISA|MASTERCARD|GEGEBEN|RÜCKGELD|WECHSELGELD|ZAHLART)\b/i;

function cents(value) {
  if (value.startsWith('-') && value.endsWith('-')) return null;
  const negative = value.startsWith('-') || value.endsWith('-');
  const parsed = Number(value.replace(/[-.]/g, '').replace(',', ''));
  return Number.isSafeInteger(parsed) ? (negative ? -parsed : parsed) : null;
}

function receiptDate(lines) {
  for (const line of lines) {
    const match = line.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);
    if (!match) continue;
    const [, day, month, year] = match;
    const value = `${year}-${month}-${day}`;
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  return null;
}

function classify(description, amount) {
  if (/\b(?:PFAND|LEERGUT)\b/i.test(description)) return 'deposit';
  if (/\b(?:RABATT|COUPON|GUTSCHEIN|NACHLASS|BONUS)\b/i.test(description)) return 'discount';
  if (amount < 0 || /\b(?:RETOURE|RÜCKGABE|STORNO)\b/i.test(description)) return 'return';
  return 'product';
}

// A shared parser for common German receipt lines, not a guarantee of correct OCR.
export function parseReceipt(text) {
  if (typeof text !== 'string') throw new TypeError('Receipt text must be a string');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const retailer = lines.slice(0, 5).map(line => line.match(retailerPattern)?.[1]).find(Boolean)?.toUpperCase() ?? null;
  const items = [];
  const unparsedLines = [];
  const totals = new Set();
  let afterTotal = false;
  let invalidTotal = false;
  let previousItem = null;

  for (const line of lines) {
    const total = line.match(totalLine);
    if (total) {
      const amount = cents(total[1]);
      if (amount === null) {
        invalidTotal = true;
        unparsedLines.push(line);
      } else totals.add(amount);
      afterTotal = true;
      previousItem = null;
      continue;
    }
    if (totalLabel.test(line)) {
      invalidTotal = true;
      unparsedLines.push(line);
      previousItem = null;
      continue;
    }
    if (afterTotal || metadata.test(line)) {
      previousItem = null;
      continue;
    }

    const detail = line.match(quantityDetail);
    if (detail) {
      const quantity = Number(detail[1].replace(',', '.'));
      const unitPriceCents = cents(detail[3]);
      if (previousItem?.kind === 'product' && previousItem.quantity === null &&
          Number.isFinite(quantity) && quantity > 0 && unitPriceCents !== null && unitPriceCents >= 0 &&
          Math.round(quantity * unitPriceCents) === previousItem.amountCents) {
        previousItem.quantity = quantity;
        previousItem.unit = detail[2]?.toLowerCase().replace('.', '') ?? null;
        previousItem.unitPriceCents = unitPriceCents;
      } else {
        unparsedLines.push(line);
      }
      previousItem = null;
      continue;
    }

    const match = line.match(pricedLine);
    previousItem = null;
    if (!match || !match[1] || !/[\p{L}]/u.test(match[1])) {
      // Preserve unrecognized content for review rather than inventing fields.
      unparsedLines.push(line);
      continue;
    }
    const amountCents = cents(match[2]);
    if (amountCents === null) {
      unparsedLines.push(line);
      continue;
    }
    let description = match[1].trim();
    const prefix = description.match(new RegExp(`^${quantityPattern}\\s*[x×*]\\s+(.+)$`, 'i'));
    const quantity = prefix ? Number(prefix[1].replace(',', '.')) : null;
    if (prefix) description = prefix[3];
    const item = {
      description,
      kind: classify(description, amountCents),
      quantity: quantity !== null && Number.isFinite(quantity) && quantity > 0 ? quantity : null,
      unit: prefix?.[2]?.toLowerCase().replace('.', '') ?? null,
      unitPriceCents: null,
      amountCents,
      rawLine: line
    };
    items.push(item);
    previousItem = item;
  }

  const totalCents = !invalidTotal && totals.size === 1 ? [...totals][0] : null;
  const subtotal = items.reduce((sum, item) => sum + BigInt(item.amountCents), 0n);
  const subtotalCents = Number.isSafeInteger(Number(subtotal)) ? Number(subtotal) : null;
  const difference = totalCents === null || subtotalCents === null ? null : totalCents - subtotalCents;
  const differenceCents = Number.isSafeInteger(difference) ? difference : null;
  return {
    retailer,
    date: receiptDate(lines),
    items,
    totalCents,
    subtotalCents,
    differenceCents,
    // Arithmetic agreement is not a substitute for the user's review.
    reconciled: items.length > 0 && differenceCents === 0,
    unparsedLines,
    rawText: text
  };
}
