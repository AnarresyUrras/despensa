// A narrow, optional retry: one damaged printed total, not a whole receipt.
const totalLabel = /^(?:GESAMTSUMME|GESAMTBETRAG|ENDSUMME|SUMME|TOTAL|ZU ZAHLEN)\b/i;
const footer = /^(?:MWST|STEUER|NETTO|BRUTTO|KUNDENBELEG|KARTENZAHLUNG|KREDITKARTE|MASTERCARD|VISA|GEGEBEN|GEG\.|TSE|REWE BONUS)\b/i;
const amount = /^(?:\d{1,3}(?:\.\d{3})+|\d{1,8}),\d{2}$/;
const damagedAmount = /^[0-9OIlSBXZ]{1,8}[,.][0-9OIlSBXZ]{1,3}$/i;
const cleanLine = line => line.trim().replace(/\s+/g, ' ');

export function findNumericTotalRegion(text, blocks) {
  const lines = text.split(/\r?\n/).map(cleanLine);
  const indices = lines.flatMap((line, index) => totalLabel.test(line) ? [index] : []);
  if (indices.length !== 1 || !Array.isArray(blocks)) return null;
  const index = indices[0];
  if (lines.slice(0, index).some(line => footer.test(line))) return null;
  const line = lines[index];
  const match = line.match(/^(?:GESAMTSUMME|GESAMTBETRAG|ENDSUMME|SUMME|TOTAL|ZU ZAHLEN)\s*:?\s+(?:(?:EUR|€)\s+)?(\S+)(?:\s+(?:EUR|€))?$/i);
  if (!match || amount.test(match[1]) || !damagedAmount.test(match[1]) || !/\d/.test(match[1])) return null;

  const matches = [];
  for (const block of blocks) {
    if (!Array.isArray(block?.paragraphs)) return null;
    for (const paragraph of block.paragraphs) {
      if (!Array.isArray(paragraph?.lines)) return null;
      for (const entry of paragraph.lines) {
        if (!Array.isArray(entry?.words)) return null;
        if (cleanLine(entry.words.map(word => word?.text ?? '').join(' ')) === line) matches.push(entry.words);
      }
    }
  }
  if (matches.length !== 1) return null;
  const words = matches[0];
  const candidates = words.filter(word => word.text === match[1]);
  if (candidates.length !== 1) return null;
  const box = candidates[0].bbox;
  if (!box || ![box.x0, box.x1, box.y0, box.y1].every(Number.isSafeInteger) ||
      box.x0 < 0 || box.y0 < 0 || box.x1 > 24000 || box.y1 > 24000) return null;
  const width = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  if (width < 5 || width > 1000 || height < 5 || height > 300 || width < height || width > 20 * height) return null;
  // Refuse a token overlapping another word on the recognized line.
  for (const word of words) {
    if (word === candidates[0]) continue;
    if (!word.bbox || ![word.bbox.x0, word.bbox.x1].every(Number.isSafeInteger) ||
        (word.bbox.x0 < box.x1 && word.bbox.x1 > box.x0)) return null;
  }
  return { index, token: match[1], rectangle: { left: box.x0, top: box.y0, width, height } };
}

export function numericTotalCandidate(text, region, data) {
  const value = typeof data?.text === 'string' ? data.text.trim() : '';
  if (!Number.isFinite(data?.confidence) || data.confidence < 85 || !amount.test(value)) return null;
  const cents = Number(value.replace(/[.,]/g, ''));
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  const lines = text.split(/\r?\n/);
  if (!lines[region.index]?.includes(region.token)) return null;
  lines[region.index] = lines[region.index].replace(region.token, value);
  return lines.join('\n');
}
