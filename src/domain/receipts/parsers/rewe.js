import { readTaxTable } from './taxTable.js';

const heading = /^STEUER\s+%\s+NETTO\s+STEUER\s+BRUTTO$/i;
const loyaltyHeading = /^(?:DEINE|ZEINE)\s+REWE BONUS-VORTEILE HEUTE\b/i;
const transaction = /^(?:[A-Z]\s+)?TSE-TRANSAKTION:\s*\d+/i;
const damagedTotal = /^\.{2}\s+EUR\s+(\d+(?:\.\d{3})*,\d{2})(?:\s+\d)?$/i;
const damagedLabel = /^\d?\s*(?:[A-Z]+\s+){0,3}SUMM[!I](?:\s|$)/i;
const paymentLabel = /^GEG\.\s+(?:VISA|MASTERCARD|GIROCARD)\b/i;
const payment = /^GEG\.\s+(?:VISA|MASTERCARD|GIROCARD)\s+(?:EUR|E)\s+(\d+(?:\.\d{3})*,\s?\d{2})$/i;

// A detached amount is only a suggestion when its nearby damaged total
// label and a separate card payment both support it. Never repair digits.
function readPaymentTotal(lines, parseAmount) {
  const end = lines.findIndex(line => /^TSE[-\s]/i.test(line) || loyaltyHeading.test(line));
  const purchase = end < 0 ? lines : lines.slice(0, end);
  const candidates = purchase.map((line, index) => ({ match: line.match(damagedTotal), index }))
    .filter(entry => entry.match);
  const payments = purchase.map((line, index) => ({ line, index })).filter(entry => paymentLabel.test(entry.line));
  if (candidates.length !== 1 || payments.length !== 1) return null;
  const [{ match, index }] = candidates;
  const [paid] = payments;
  if (paid.index <= index || paid.index > index + 4 ||
      !purchase.slice(index + 1, paid.index).some(line => damagedLabel.test(line))) return null;
  const paidMatch = paid.line.match(payment);
  if (!paidMatch) return null;
  const amount = parseAmount(match[1]);
  return amount !== null && amount > 0 && parseAmount(paidMatch[1].replace(/\s/g, '')) === amount ? amount : null;
}

const footer = /^(?:GEG\.|KREDITKARTE\b|KARTENZAHLUNG\b|KUNDENBELEG\b|TSE[-\s]|DEINE REWE BONUS\b|BONUS-GUTHABEN\b|STEUER\s+%|[A-Z]\s*=\s*\d{1,2}(?:[,.]\d{1,2})?\s*%)/i;

export const reweParser = {
  retailer: 'REWE',
  matches(header) {
    return header.some(line => /^REWE$/i.test(line) ||
      /^REWE\s+.+\s+(?:OHG|KG|GMBH|E\.K\.)$/i.test(line) ||
      /^(?:www\.)?rewe\.de$/i.test(line));
  },
  matchesSecondary(lines) {
    return lines.some(line => loyaltyHeading.test(line)) &&
      lines.some(line => transaction.test(line)) && lines.some(line => paymentLabel.test(line));
  },
  readPaymentTotal,
  normalizeTotalLine(line) {
    return line.replace(/^(SUMME)\s+EUR\s+/i, '$1 ');
  },
  isFooter(line) {
    return footer.test(line) || damagedTotal.test(line) || loyaltyHeading.test(line);
  },
  stopAtFooter: true,
  readTaxTotal(lines, parseAmount) {
    return readTaxTable(lines, parseAmount, { heading, taxFirst: false });
  }
};
