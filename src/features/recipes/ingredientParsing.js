import { normName } from '../../utils/names.js';

const UNIT_RE = /^(?:[\d.,/½¼¾]+\s*(?:-\s*[\d.,/½¼¾]+\s*)?)?(?:(?:g|kg|mg|ml|l|cl|el|tl|stk\.?|stück|dose|dosen|pck\.?|pkg\.?|packung(?:en)?|bund|prise|zehen?|scheiben?|becher|tasse|tassen|glas|gläser)\b\.?\s*)?/i;

// Parse one ingredient per line and match names against existing stock.
function parseIngredients(text, stock) {
  const out = [];
  const seen = new Set();
  for (let line of String(text || '').split(/\r?\n|;/)) {
    line = line.replace(/^[\s•\-–*·]+/, '').trim();
    if (!line) continue;
    const name = line
      .replace(UNIT_RE, '')
      .replace(/\(.*?\)/g, '')
      .replace(/,.*$/, '')
      .trim();
    if (name.length < 2) continue;
    const key = normName(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const st = stock.find(x => {
      const n = normName(x.name);
      return n.includes(key) || key.includes(n);
    });
    out.push(
      st
        ? { stockId: st.id, name: st.name, qty: 1 }
        : { stockId: '', name, qty: 1 }
    );
  }
  return out;
}

export { parseIngredients };
