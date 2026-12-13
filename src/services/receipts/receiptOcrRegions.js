// Experimental layout: choose two cuts between recognized words. These are
// positional bands, not an assertion that the header/products/total were found.
const MAX_WORDS = 4000;

export function planReceiptRegions(blocks, size) {
  const { width, height } = size ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 4096 || height > 4096 || !Array.isArray(blocks)) return null;
  const spans = [];
  for (const block of blocks) {
    if (!Array.isArray(block?.paragraphs)) return null;
    for (const paragraph of block.paragraphs) {
      if (!Array.isArray(paragraph?.lines)) return null;
      for (const line of paragraph.lines) {
        if (!Array.isArray(line?.words)) return null;
        for (const word of line.words) {
          const box = word?.bbox;
          if (!box || ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) ||
              box.x0 < 0 || box.y0 < 0 || box.x1 > width || box.y1 > height ||
              box.x1 <= box.x0 || box.y1 <= box.y0) return null;
          spans.push([Math.floor(box.y0), Math.ceil(box.y1)]);
          if (spans.length > MAX_WORDS) return null;
        }
      }
    }
  }
  if (spans.length < 3) return null;
  spans.sort((a, b) => a[0] - b[0]);
  const top = spans[0][0];
  const bottom = Math.max(...spans.map(span => span[1]));
  const extent = bottom - top;
  const gaps = [];
  let end = spans[0][1];
  for (const [start, stop] of spans.slice(1)) {
    // Merge vertically overlapping words, even if they belong to different
    // OCR blocks or columns. No cut may cross a recognized bounding box.
    if (start - end >= Math.max(4, Math.ceil(height * 0.003))) gaps.push(Math.floor((end + start) / 2));
    end = Math.max(end, stop);
  }
  function nearest(target, low, high) {
    return gaps.filter(cut => cut >= top + extent * low && cut <= top + extent * high)
      .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
  }
  const first = nearest(top + extent * 0.25, 0.12, 0.42);
  const second = nearest(top + extent * 0.75, 0.58, 0.88);
  if (first === undefined || second === undefined || first <= 0 || second <= first || second >= height) return null;
  return [
    { name: 'top', rectangle: { left: 0, top: 0, width, height: first } },
    { name: 'middle', rectangle: { left: 0, top: first, width, height: second - first } },
    { name: 'bottom', rectangle: { left: 0, top: second, width, height: height - second } }
  ];
}
