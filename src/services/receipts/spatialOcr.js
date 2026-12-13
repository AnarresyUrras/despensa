// Reconstruct one receipt's reading order without changing recognized characters.
const MAX_WORDS = 4000;
const tokens = text => text.trim().split(/\s+/).filter(Boolean);

function readWords(blocks) {
  if (!Array.isArray(blocks)) return null;
  const words = [];
  for (const block of blocks) {
    if (!Array.isArray(block?.paragraphs)) return null;
    for (const paragraph of block.paragraphs) {
      if (!Array.isArray(paragraph?.lines)) return null;
      for (const line of paragraph.lines) {
        if (!Array.isArray(line?.words)) return null;
        for (const word of line.words) {
          const text = typeof word?.text === 'string' ? word.text.trim() : null;
          const box = word?.bbox;
          if (!text || /\s/.test(text) || !box ||
              ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) ||
              box.x0 < 0 || box.y0 < 0 || box.x1 <= box.x0 || box.y1 <= box.y0) return null;
          words.push({ text, ...box, center: (box.y0 + box.y1) / 2, height: box.y1 - box.y0 });
          if (words.length > MAX_WORDS) return null;
        }
      }
    }
  }
  return words;
}

export function reconstructReceiptText(rawText, blocks) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  const words = readWords(blocks);
  if (!words?.length) return null;
  // The structured result must contain precisely the same tokens, including
  // repeated amounts. Missing or extra tokens are not safe to reorder.
  const original = tokens(rawText).sort();
  const recognized = words.map(word => word.text).sort();
  if (original.length !== recognized.length || original.some((token, i) => token !== recognized[i])) return null;

  words.sort((a, b) => a.center - b.center || a.x0 - b.x0);
  const rows = [];
  for (const word of words) {
    // Use fixed anchors rather than chaining neighbouring words together.
    // A long diagonal or curved line must not drag another row into it.
    const matches = rows.filter(row => Math.abs(row.anchor.center - word.center) <=
      0.35 * Math.min(row.anchor.height, word.height));
    if (matches.length > 1) return null;
    if (matches.length === 0) rows.push({ anchor: word, words: [word] });
    else matches[0].words.push(word);
  }
  const lines = [];
  for (const row of rows) {
    row.words.sort((a, b) => a.x0 - b.x0);
    for (let i = 1; i < row.words.length; i++) {
      const left = row.words[i - 1];
      const right = row.words[i];
      // A substantial horizontal overlap makes the reading order ambiguous.
      if (left.x1 - right.x0 > 0.1 * Math.min(left.x1 - left.x0, right.x1 - right.x0)) return null;
    }
    lines.push(row.words.map(word => word.text).join(' '));
  }
  const candidate = lines.join('\n');
  return candidate === rawText.trim() ? null : candidate;
}
