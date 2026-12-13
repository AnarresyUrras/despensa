import { readTaxTable } from './taxTable.js';

const heading = /^MWST\s*%\s+MWST\s*\+\s*NETTO\s*=\s*BRUTTO$/i;
const footer = /^(?:K?REDITKARTE\b|KARTENZAHLUNG\b|KUNDENBELEG\b|K-U-N-D-E-N-B-E-L-E-G\b|TSE[\s-]|MWST\s*[%X]|[A-Z]\s+\d{1,2}(?:[,.]\d{1,2})?\s*%|LADE DIR DIE LIDL PLUS APP\b)/i;

const damagedHeading = /^MWST\s*[%X]\s+MWST\b/i;
const loyalty = /\bLADE DIR DIE LIDL PLUS APP\b/i;
const register = /\bSERIENNR\.\s*KASSE\s*:\s*LDL-\d{3}-\d{4}-\d{2}\b/i;
const customerSlip = /\bK-U-N-D-E-N-B-E-L-E-G\b|^KUNDENBELEG$/i;
const amount = '(\\d+(?:\\.\\d{3})*,\\d{2})';
const paymentLabel = /^K?REDITKARTE\b/i;
const payment = new RegExp(`^K?REDITKARTE\\s+${amount}(?:\\s+[^\\d]*)?$`, 'i');
const summaryLabel = /^(?:[A-Z]\.\s*)?SUM(?:ME)?(?=\s|$)/i;
const summary = new RegExp(`^(?:[A-Z]\\.\\s*)?SUM(?:ME)?\\s+${amount}\\s+${amount}\\s+${amount}(?:\\s+[A-Z]{1,3}(?:\\s+TAB)?)?$`, 'i');
const cardAmount = new RegExp(`^(?:\\|\\s*)?BETRAG\\s+${amount}\\s+EUR$`, 'i');

// A damaged tax summary is weaker evidence than complete tax rows. Only
// suggest its gross when two distinct payment sections corroborate it.
function readDamagedTaxTotal(lines, parseAmount) {
  const start = lines.findIndex(line => damagedHeading.test(line));
  if (start < 0 || heading.test(lines[start])) return null;
  const paymentLines = lines.slice(Math.max(0, start - 4), start).filter(line => paymentLabel.test(line));
  const paymentMatch = paymentLines.length === 1 ? paymentLines[0].match(payment) : null;
  if (!paymentMatch) return null;
  const section = lines.slice(start + 1, start + 9);
  const end = section.findIndex(line => loyalty.test(line) || /^TSE\b/i.test(line));
  const taxLines = end < 0 ? section : section.slice(0, end);
  const summaries = taxLines.filter(line => summaryLabel.test(line));
  const match = summaries.length === 1 ? summaries[0].match(summary) : null;
  // Do not bypass contradictory or partially recognized monetary tax rows.
  if (!match || taxLines.some(line => !summaryLabel.test(line) && /\d[,.]\d{2}/.test(line))) return null;
  const [tax, net, gross] = match.slice(1).map(parseAmount);
  if (tax === null || net === null || gross === null || gross <= 0 ||
      BigInt(net) + BigInt(tax) !== BigInt(gross) || parseAmount(paymentMatch[1]) !== gross) return null;
  const slipStart = lines.findIndex((line, index) => index > start && customerSlip.test(line));
  if (slipStart < 0) return null;
  const slip = lines.slice(slipStart + 1, slipStart + 7);
  const cardLines = slip.filter(line => /^(?:\|\s*)?BETRAG\b/i.test(line));
  const card = cardLines.length === 1 ? cardLines[0].match(cardAmount) : null;
  if (!slip.some(line => /^BEZAHLUNG[.:]?\s+(?:VISA|MASTERCARD|GIROCARD)\b/i.test(line)) ||
      !card || parseAmount(card[1]) !== gross) return null;
  return gross;
}

export const lidlParser = {
  retailer: 'LIDL',
  matches(header) {
    return header.some(line => /^LIDL$/i.test(line) || /^(?:www\.)?lidl\.de$/i.test(line));
  },
  matchesSecondary(lines) {
    return lines.some(line => loyalty.test(line)) && lines.some(line => register.test(line));
  },
  normalizeDateLine(line) {
    // OCR sometimes reads a space before a printed time as an underscore.
    return line.replace(/(\b\d{2}\.\d{2}\.\d{4})_(?=\s+\d{2}:\d{2}\b)/g, '$1 ');
  },
  inlineAmounts: true,
  isDamagedInlineAmount(line) {
    return /\s[x×*]\s*\d+\s+[-\d.,]+/i.test(line);
  },
  stopAtFooter: true,
  isFooter(line) {
    return footer.test(line);
  },
  readTaxTotal(lines, parseAmount) {
    return readTaxTable(lines, parseAmount, { heading, taxFirst: true }) ?? readDamagedTaxTotal(lines, parseAmount);
  }
};
