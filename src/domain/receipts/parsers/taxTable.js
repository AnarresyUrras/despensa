// A complete row must agree with both the printed gross and the tax rate.
// Even internally consistent rows can be missing after OCR: suggestions only.
const amount = '(\\d+(?:\\.\\d{3})*,\\d{2})';
const columns = `${amount}\\s+${amount}\\s+${amount}`;
const taxRow = new RegExp(`^([A-Z])\\s*=?\\s+(0|7|19)(?:[,.]0{1,2})?\\s*%\\s+${columns}$`, 'i');
const summary = new RegExp(`^(?:SUMME|GESAMTBETR(?:AG|\\.)?)\\s+${columns}$`, 'i');
const summaryLabel = /^(?:SUMME|GESAMTBETR(?:AG|\.)?)(?=\s|$)/i;
const possibleRow = /^[A-Z]\s*=?\s*\d.*%/i;

export function readTaxTable(lines, parseAmount, { heading, taxFirst }) {
  const start = lines.findIndex(line => heading.test(line));
  if (start < 0) return null;
  const codes = new Set();
  const rates = new Set();
  const totals = [0n, 0n, 0n];
  for (const line of lines.slice(start + 1, start + 9)) {
    const row = line.match(taxRow);
    if (!row) {
      if (possibleRow.test(line)) return null;
      if (summaryLabel.test(line)) {
        const match = line.match(summary);
        if (!match || codes.size === 0) return null;
        const values = match.slice(1).map(parseAmount);
        if (values.some((value, index) => value === null || BigInt(value) !== totals[index])) return null;
        break;
      }
      if (codes.size > 0) break;
      if (/^[-_—–=]{3,}$/.test(line)) continue;
      return null;
    }
    const [, code, rate, ...amounts] = row;
    const values = amounts.map(parseAmount);
    const key = code.toUpperCase();
    if (codes.has(key) || rates.has(rate) || values.some(value => value === null)) return null;
    const [first, second, gross] = values.map(BigInt);
    const [net, tax] = taxFirst ? [second, first] : [first, second];
    if (net + tax !== gross || (net * BigInt(rate) + 50n) / 100n !== tax) return null;
    codes.add(key);
    rates.add(rate);
    totals[0] += first;
    totals[1] += second;
    totals[2] += gross;
  }
  return codes.size > 0 && totals[2] > 0n && totals[2] <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(totals[2]) : null;
}
