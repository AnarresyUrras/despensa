import { detectRetailerParser, getRetailerParser } from './parsers/registry.js';
import { receiptQuantityMatches } from '../packageMeasure.js';

// Amounts are represented in integer cents. Unknown values stay unknown.
const amountPattern = '-?(?:\\d{1,3}(?:\\.\\d{3})+|\\d+),\\d{2}-?';
const pricedLine = new RegExp(`^(.*?)\\s+(${amountPattern})(?:\\s*(?:€|EUR))?(?:\\s+[A-Z])?$`, 'i');
const attachedTaxPrice = new RegExp(`^(.*?)\\s+(${amountPattern})[A-Z]$`, 'i');
const totalLabel = /^(?:GESAMTSUMME|GESAMTBETRAG|ENDSUMME|SUMME|TOTAL|ZU ZAHLEN|BETRAG)(?=\s|:|$)/i;
const totalLine = new RegExp(`^${totalLabel.source}\\s*:?\\s*(?:(?:€|EUR)\\s+)?(${amountPattern})(?:\\s*(?:€|EUR))?$`, 'i');
const quantityPattern = '(\\d+(?:[,.]\\d{1,3})?)\\s*(kg|g|l|ml|stk\\.?)?';
const ratePattern = '(?:'+amountPattern+'|\\d+\\.\\d{2})';
const quantityDetail = new RegExp(`^${quantityPattern}\\s*[x×*]\\s*(${ratePattern})(?:\\s*(?:€|EUR))?(?:\\s*\\/\\s*(kg|g|l|ml|stk\\.?))?$`, 'i');
const multilineAmount = new RegExp(`^${quantityPattern}\\s*[x×*]\\s*(${ratePattern})(?:\\s*(?:€|EUR))?(?:\\s*\\/\\s*(kg|g|l|ml|stk\\.?))?\\s+(${amountPattern})(?:\\s*(?:€|EUR))?(?:\\s+[A-Z])?$`, 'i');
const numericQuantityLine = new RegExp(`^${quantityPattern}\\s*[x×*]\\s*[-\\d]`, 'i');
const inlineAmount = new RegExp(`^(.+?)\\s+(${amountPattern})\\s*[x×*]\\s*(\\d+)\\s+(${amountPattern})(?:\\s*(?:€|EUR))?(?:\\s+[A-Z])?$`, 'i');
const inlineAmountLike = /\s+[-\d.,]+\s*[x×*]\s*\d/i;
const leadingPrice = new RegExp(`^(\\d+)\\s*[x×*]\\s*(${amountPattern})\\s+(.+?)\\s+(${amountPattern})(?:\\s*(?:€|EUR))?$`, 'i');
const retailerPattern = /^(REWE|LIDL|DM(?=\s|$|-)|ALDI(?:\s+(?:NORD|SÜD|SUED))?|EDEKA|KAUFLAND)\b/i;
const metadata = /^(?:EINKAUFSWERT|ZWISCHENSUMME|NETTO|BRUTTO|MWST|UST|STEUER|BAR(?:ZAHLUNG)?|KARTENZAHLUNG|EC(?:-KARTE)?|GIROCARD|VISA|MASTERCARD|GEGEBEN|RÜCKGELD|WECHSELGELD|ZAHLART)\b/i;

function cents(value) {
  if (value.startsWith('-') && value.endsWith('-')) return null;
  const negative = value.startsWith('-') || value.endsWith('-');
  const parsed = Number(value.replace(/[-.]/g, '').replace(',', ''));
  return Number.isSafeInteger(parsed) ? (negative ? -parsed : parsed) : null;
}

// OCR can use a decimal point in an explicit measured rate even when the
// printed line amount uses German punctuation. Require both material units;
// the caller still checks dimensions and exact cent-rounded arithmetic.
function rateCents(value, unit, explicitRateUnit) {
  if (/^\d+\.\d{2}$/u.test(value)) {
    if (!['kg', 'g', 'l', 'ml'].includes(unit) || !['kg', 'g', 'l', 'ml'].includes(explicitRateUnit)) return null;
    return cents(value.replace('.', ','));
  }
  return cents(value);
}

// Missing OCR whitespace before a tax suffix is admissible only when
// the following standalone measured detail independently verifies the price.
function measuredPriceWithAttachedTax(line, following) {
  const match = line.match(attachedTaxPrice);
  const detail = following?.match(quantityDetail);
  if (!match || !detail || !/\p{L}/u.test(match[1])) return null;
  const quantity = Number(detail[1].replace(',', '.'));
  const unit = detail[2]?.toLowerCase().replace('.', '') ?? null;
  const unitPriceUnit = detail[4]?.toLowerCase().replace('.', '') ?? null;
  const amountCents = cents(match[2]);
  if (!['kg', 'g', 'l', 'ml'].includes(unit) || !['kg', 'g', 'l', 'ml'].includes(unitPriceUnit) ||
      classify(match[1], amountCents) !== 'product' || amountCents <= 0 ||
      !receiptQuantityMatches({ quantity, unit, unitPriceUnit,
        unitPriceCents: rateCents(detail[3], unit, unitPriceUnit), amountCents })) return null;
  return match;
}

function receiptDate(lines) {
  for (const line of lines) {
    const full = line.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);
    // Only expand a short year in an explicit transaction-date field, not
    // in a product description, best-before date or isolated OCR fragment.
    const short = line.match(/^DATUM\s*:?\s+(\d{2})\.(\d{2})\.(\d{2})(?:\s+(?:[01]\d|2[0-3]):[0-5]\d(?:\s+UHR)?)?$/i);
    const match = full ?? short;
    if (!match) continue;
    const [, day, month, year] = match;
    const value = `${year.length === 2 ? `20${year}` : year}-${month}-${day}`;
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  return null;
}

// Only adjacent, unpriced descriptions can introduce a quantity breakdown.
// A generic receipt has no retailer-specific header grammar; exclude common
// non-product fields and do not infer missing amounts from the quantity.
function genericDescription(line) {
  return /^\p{L}/u.test(line) && !/[€©%]|\d[,.]\d|\bEUR\b/i.test(line) &&
    !/^(?:NORMA|WWW\b|HTTPS?\b|UST\b|DATUM\b|ARTIKEL\b|TERMINAL\b|KUNDENBELEG\b|KASSE\b)/i.test(line) &&
    !retailerPattern.test(line) && !metadata.test(line) && !totalLabel.test(line);
}

function classify(description, amount) {
  if (/\b(?:PFAND|LEERGUT)\b/i.test(description)) return 'deposit';
  if (/\b(?:RABATT|WARENKORBRABATT|COUPON|GUTSCHEIN|GESAMTGUTSCHEIN|NACHLASS|BONUS)\b/i.test(description)) return 'discount';
  if (amount < 0 || /\b(?:RETOURE|RÜCKGABE|STORNO)\b/i.test(description)) return 'return';
  return 'product';
}

// A shared parser for common German receipt lines, not a guarantee of correct OCR.
export function parseReceipt(text, { retailerOverride = null } = {}) {
  if (typeof text !== 'string') throw new TypeError('Receipt text must be a string');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = lines.slice(0, 5);
  const knownRetailer = header.map(line => line.match(retailerPattern)?.[1]).find(Boolean)?.toUpperCase() ?? null;
  const parser = retailerOverride === null ? detectRetailerParser(header, lines, knownRetailer) : getRetailerParser(retailerOverride);
  const retailer = parser?.retailer ?? knownRetailer;
  const supportsMultiline = parser?.multilineAmounts ?? !parser;
  const items = [];
  const unparsedLines = [];
  const totals = new Set();
  const reportedSubtotals = new Set();
  let afterTotal = false;
  let afterSubtotal = false;
  let inFooter = false;
  let invalidItemAmount = false;
  let invalidTotal = false;
  let previousItem = null;
  let pendingDescription = null;

  for (const [index, line] of lines.entries()) {
    const precedingDescription = pendingDescription;
    pendingDescription = null;
    // A card slip or VAT summary is never a second purchase total.
    if ((parser?.stopAtFooter && parser.isFooter(line)) || /^(?:DEINE\s+PAYBACK|PAYBACK\s+KARTEN|PUNKTESTAND\s+VOR\s+EINKAUF|DIESER\s+PUNKTESTAND\s+ENTSPRICHT)\b/i.test(line)) inFooter = true;
    if (inFooter) continue;
    const isSubtotal = parser?.subtotalLabel?.test(line) ?? false;
    const amountLine = parser?.normalizeAmounts?.(line) ?? line;
    const normalized = isSubtotal ? amountLine.replace(parser.subtotalLabel, 'SUMME') :
      (parser?.normalizeTotalLine?.(amountLine) ?? amountLine);
    const total = normalized.match(totalLine);
    if (total) {
      const amount = cents(total[1]);
      if (amount === null) {
        invalidTotal = true;
        unparsedLines.push(line);
      } else if (isSubtotal) reportedSubtotals.add(amount);
      else totals.add(amount);
      if (isSubtotal) afterSubtotal = true;
      else afterTotal = true;
      previousItem = null;
      continue;
    }
    if (totalLabel.test(normalized)) {
      invalidTotal = true;
      if (isSubtotal) afterSubtotal = true;
      else if (parser) afterTotal = true;
      unparsedLines.push(line);
      previousItem = null;
      continue;
    }
    if (parser?.isFooter(line)) afterTotal = true;
    if (afterTotal || metadata.test(line)) {
      previousItem = null;
      continue;
    }

    // NORMA's Einkaufswert closes the merchandise section. Retain only
    // explicitly classifiable adjustments before the final Summe; unknown
    // OCR fragments in this footer must not become invented products.
    if (afterSubtotal) {
      const adjustment = amountLine.match(pricedLine);
      const amount = adjustment && cents(adjustment[2]);
      if (!adjustment || !adjustment[1] || amount === null ||
          classify(adjustment[1], amount) === 'product') {
        previousItem = null;
        continue;
      }
    }

    if (parser?.leadingPriceAmounts && /^\d+\s*[x×*]\s*\d+[,.]\d{2}/u.test(amountLine)) {
      const match = amountLine.match(leadingPrice);
      if (match) {
        const [, count, price, description, amount] = match;
        const quantity = Number(count), unitPriceCents = cents(price), amountCents = cents(amount);
        if (Number.isSafeInteger(quantity) && quantity > 0 && unitPriceCents !== null && amountCents !== null &&
            unitPriceCents >= 0 && amountCents > 0 && /[\p{L}]/u.test(description)) {
          const consistent = BigInt(quantity) * BigInt(unitPriceCents) === BigInt(amountCents);
          if (!consistent) invalidItemAmount = true;
          items.push({ description: description.trim(), kind: classify(description, amountCents), quantity, unit: null,
            unitPriceCents: consistent ? unitPriceCents : null, amountCents,
            ...(!consistent ? { quantityConflict: { quantity, unitPriceCents, amountCents } } : {}), rawLine: line });
          previousItem = null;
          continue;
        }
      }
      invalidItemAmount = true;
      unparsedLines.push(line);
      previousItem = null;
      continue;
    }

    if (parser?.inlineAmounts && (inlineAmountLike.test(amountLine) || parser.isDamagedInlineAmount?.(amountLine))) {
      const match = amountLine.match(inlineAmount);
      if (match) {
        const [, description, priceText, quantityText, amountText] = match;
        const quantity = Number(quantityText);
        const unitPriceCents = cents(priceText);
        const amountCents = cents(amountText);
        if (/[\p{L}]/u.test(description) && Number.isSafeInteger(quantity) && quantity > 0 &&
            unitPriceCents !== null && unitPriceCents >= 0 && amountCents !== null &&
            BigInt(quantity) * BigInt(unitPriceCents) === BigInt(amountCents)) {
          items.push({ description: description.trim(), kind: classify(description, amountCents),
            quantity, unit: null, unitPriceCents, amountCents, rawLine: line });
          previousItem = null;
          continue;
        }
      }
      invalidItemAmount = true;
      unparsedLines.push(line);
      previousItem = null;
      continue;
    }

    const multi = supportsMultiline ? amountLine.match(multilineAmount) : null;
    if (multi) {
      const quantity = Number(multi[1].replace(',', '.'));
      const unit = multi[2]?.toLowerCase().replace('.', '') ?? null;
      const explicitRateUnit = multi[4]?.toLowerCase().replace('.', '') ?? null;
      const unitPriceUnit = explicitRateUnit ?? unit;
      const unitPriceCents = rateCents(multi[3], unit, explicitRateUnit);
      const amountCents = cents(multi[5]);
      const valid = precedingDescription && Number.isFinite(quantity) && quantity > 0 &&
          unitPriceCents !== null && unitPriceCents >= 0 && amountCents !== null;
      const consistent = valid && receiptQuantityMatches({quantity, unit, unitPriceUnit, unitPriceCents, amountCents});
      // Preserve a syntactically complete product draft when OCR digits disagree.
      // Neither the printed line amount nor the quantity is trusted until reviewed.
      const recoverable = valid && (Number.isSafeInteger(quantity) || ['kg', 'g', 'l', 'ml'].includes(unit)) && amountCents > 0 &&
          classify(precedingDescription, amountCents) === 'product';
      if (consistent || recoverable) {
        if (!consistent) invalidItemAmount = true;
        unparsedLines.pop();
        items.push({
          description: precedingDescription,
          kind: classify(precedingDescription, amountCents),
          quantity,
          unit,
          ...(unitPriceUnit !== unit ? { unitPriceUnit } : {}),
          unitPriceCents: consistent ? unitPriceCents : null,
          amountCents,
          ...(!consistent ? { quantityConflict: { quantity, unitPriceCents, amountCents } } : {}),
          rawLine: `${precedingDescription}\n${line}`
        });
      } else {
        invalidItemAmount = true;
        unparsedLines.push(line);
      }
      previousItem = null;
      continue;
    }

    const detail = amountLine.match(quantityDetail);
    if (detail) {
      const quantity = Number(detail[1].replace(',', '.'));
      const unit = detail[2]?.toLowerCase().replace('.', '') ?? null;
      const explicitRateUnit = detail[4]?.toLowerCase().replace('.', '') ?? null;
      const unitPriceUnit = explicitRateUnit ?? unit;
      const unitPriceCents = rateCents(detail[3], unit, explicitRateUnit);
      if ((previousItem?.kind === 'product' || previousItem?.kind === 'deposit') && previousItem.quantity === null &&
          receiptQuantityMatches({quantity, unit, unitPriceUnit, unitPriceCents, amountCents: previousItem.amountCents})) {
        previousItem.quantity = quantity;
        previousItem.unit = unit;
        previousItem.unitPriceCents = unitPriceCents;
        if (unitPriceUnit !== unit) previousItem.unitPriceUnit = unitPriceUnit;
      } else {
        invalidItemAmount = true;
        unparsedLines.push(line);
      }
      previousItem = null;
      continue;
    }

    // A numeric quantity detail with invalid amounts must not fall through
    // to the generic product matcher as if its unit price were a name.
    if (numericQuantityLine.test(amountLine)) {
      invalidItemAmount = true;
      unparsedLines.push(line);
      previousItem = null;
      continue;
    }
    const match = amountLine.match(pricedLine) ?? measuredPriceWithAttachedTax(amountLine, lines[index + 1]);
    previousItem = null;
    if (!match || !match[1] || !/[\p{L}]/u.test(match[1])) {
      // Preserve unrecognized content for review rather than inventing fields.
      unparsedLines.push(line);
      // A standalone store header ending in MARKT is not merchandise.
      const marketHeader = line === lines[0] && /\bMARKT$/i.test(line);
      if (supportsMultiline && !marketHeader && (parser?.isDescription ?? genericDescription)(line)) pendingDescription = line;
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

  // Einkaufswert corroborates the final total but never replaces it. A
  // conflicting subtotal (including OCR corruption) requires manual review.
  const finalTotal = totals.size === 1 ? [...totals][0] : null;
  const conflictingSubtotal = [...reportedSubtotals].some(amount => amount !== finalTotal);
  const taxTotal = parser?.readTaxTotal?.(lines, cents) ?? null;
  const corroboratedPayment = parser?.readCorroboratedPayment?.(lines, cents) ?? null;
  const totalEvidenceConflict = taxTotal !== null && corroboratedPayment !== null && taxTotal !== corroboratedPayment;
  const totalCents = !invalidTotal && !conflictingSubtotal && !totalEvidenceConflict ? finalTotal : null;
  const taxTotalSuggestionCents = !totalEvidenceConflict && taxTotal !== null && taxTotal !== totalCents ? taxTotal : null;
  // Keep the existing REWE recovery policy; only independently repeated
  // payment evidence may contradict an already recognized purchase total.
  const paymentTotal = taxTotal !== null ? null : corroboratedPayment !== null
    ? (corroboratedPayment !== totalCents ? corroboratedPayment : null)
    : totalCents === null && totals.size === 0 ? parser?.readPaymentTotal?.(lines, cents) ?? null : null;
  const subtotal = items.reduce((sum, item) => sum + BigInt(item.amountCents), 0n);
  const subtotalCents = Number.isSafeInteger(Number(subtotal)) ? Number(subtotal) : null;
  const difference = totalCents === null || subtotalCents === null ? null : totalCents - subtotalCents;
  const differenceCents = Number.isSafeInteger(difference) ? difference : null;
  return {
    retailer,
    date: receiptDate(parser?.normalizeDateLine ? lines.map(parser.normalizeDateLine) : lines),
    items,
    totalCents,
    ...(totalEvidenceConflict ? { totalEvidenceConflict: true } : {}),
    ...(taxTotalSuggestionCents !== null ? { taxTotalSuggestionCents } : {}),
    ...(paymentTotal !== null ? { paymentTotalSuggestionCents: paymentTotal } : {}),
    subtotalCents,
    differenceCents,
    // Arithmetic agreement is not a substitute for the user's review.
    reconciled: items.length > 0 && differenceCents === 0 && taxTotalSuggestionCents === null && paymentTotal === null && !invalidItemAmount,
    unparsedLines,
    rawText: text
  };
}
