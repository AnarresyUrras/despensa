// dm receipts use numeric VAT classes rather than the letter suffix used by
// other retailers; the PAYBACK section is information, never merchandise.
const marker = /^(?:dm(?:\s*[-–]\s*|\s+)drogerie\s+markt\b|dm$)/i;
export const dmParser = {
  retailer: 'DM',
  matches(header) { return header.some(line => marker.test(line)); },
  normalizeAmounts(line) {
    return line.replace(/^(\d+\s*[x×*]\s*\d+)\.(\d{2})(?=\s)/iu,'$1,$2')
      .replace(/(\d+,\d{2})\s+[12]$/u, '$1');
  },
  normalizeTotalLine(line) { return line.replace(/^(SUMME)\s+EUR\s+/i,'$1 '); },
  leadingPriceAmounts: true,
  isFooter(line) {
    return /^(?:MASTER\s*CARD|VISA|GIROCARD|MWST[-\s]|DEINE\s+PAYBACK|PAYBACK\b|PUNKTESTAND\b|DIESER\s+PUNKTESTAND\b|DIES\s+ENTSPRICHT\b|BASIS[- ]PUNKTE\b|\*{3,}\s*FISKALINFORMATIONEN)/i.test(line);
  },
  stopAtFooter: true
};
