// NORMA prints a tax code after prices, a separate quantity/price line for
// repeated products, and an Einkaufswert before the final Summe.
// Keep OCR tolerance restricted to recognizable header and footer contexts.
const domain = /^www[.,]\s*norma\s*(?:-\s*online|an\)\s*1ne)\s*[.,]\s*de$/i;
const footer = /^(?:ARTIKEL(?:\s+\d+)?$|GEGEBEN|MASTERCARD|KARTENZAHLUNG|VISA|GIROCARD|EC-KARTE|KUNDENBELEG|TERMINAL-ID)\b|\bMWST\s+(?:ÜBERSICHT|ANTEIL)\b|^[A-Z]\s+\d{1,2}[,.]\d{2}\s*%/i;

// A VAT table can be partial after OCR. Its recognized rows are evidence for
// a suggestion only; never treat the result as an authoritative receipt total.
const vatHeading = /\bMWST\s+ÜBERSICHT\b/i;
const vatRow = /^([A-Z])\s+(0|7|19)[,.]00\s*%\s+(\d+(?:\.\d{3})*,\d{2})\s*(?:€|EUR)\s+(\d+(?:\.\d{3})*,\d{2})\s*(?:€|EUR)$/i;
const taxLike = /%|^[A-Z]\s+\d.*(?:€|EUR)/i;

function readTaxTotal(lines, parseAmount) {
  const start = lines.findIndex(line => vatHeading.test(line));
  if (start < 0) return null;
  const codes = new Set();
  const rates = new Set();
  let total = 0n;
  // NORMA prints a compact VAT table; bound the search to this section.
  for (const line of lines.slice(start + 1, start + 9)) {
    if (/^[-_—–]{3,}$|KUNDENBELEG|TERMINAL-ID/i.test(line)) {
      if (codes.size > 0) break;
      if (!/^[-_—–]{3,}$/.test(line)) return null;
      continue;
    }
    const match = line.match(vatRow);
    if (!match) {
      if (taxLike.test(line)) return null;
      if (codes.size > 0) break;
      continue;
    }
    const [, code, rate, netText, taxText] = match;
    const net = parseAmount(netText);
    const tax = parseAmount(taxText);
    const key = code.toUpperCase();
    if (codes.has(key) || rates.has(rate) || net === null || tax === null) return null;
    // Integer arithmetic checks the printed VAT without changing OCR digits.
    if ((BigInt(net) * BigInt(rate) + 50n) / 100n !== BigInt(tax)) return null;
    codes.add(key);
    rates.add(rate);
    total += BigInt(net) + BigInt(tax);
  }
  return codes.size > 0 && total > 0n && total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
}

export const normaParser = {
  retailer: 'NORMA',
  readTaxTotal,
  matches(header) {
    return header.some(line => /^NORMA$/i.test(line) || domain.test(line));
  },
  subtotalLabel: /^EINKAUFSWERT(?=\s|:|$)/i,
  normalizeTotalLine(line) {
    return line.replace(/^[,.]UMME(?=\s|:|$)/i, 'SUMME');
  },
  isFooter(line) {
    return footer.test(line);
  },
  normalizeAmounts(line) {
    // Correct only an OCR currency glyph after an intact two-decimal amount.
    // Never truncate, round or repair malformed digits.
    return line.replace(/(,\d{2})\s+(?:©|&E)(?=\s+[A-Z]$|\s+[-\d]|$)/gi, '$1 €');
  },
  multilineAmounts: true,
  isDescription(line) {
    // Never use a malformed monetary line, a URL or the store logo as the
    // description of a subsequent quantity line.
    return /^\p{L}/u.test(line) && !/[€©%]|\d[,.]\d|\bEUR\b/i.test(line) &&
      !/^(?:NORMA|WWW\.|UST\b)/i.test(line);
  }
};
