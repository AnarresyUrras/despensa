// Imported culinary amounts are editable recipe details, never inventory units.
const FRACTIONS = Object.freeze({ '¼': [1, 4], '½': [1, 2], '¾': [3, 4], '⅐': [1, 7], '⅑': [1, 9], '⅒': [1, 10], '⅓': [1, 3], '⅔': [2, 3], '⅕': [1, 5], '⅖': [2, 5], '⅗': [3, 5], '⅘': [4, 5], '⅙': [1, 6], '⅚': [5, 6], '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8] });
const glyphs = Object.keys(FRACTIONS).join('');
const fractionPattern = String.raw`\d+\s*[/⁄]\s*\d+`;
const amountPattern = String.raw`(?:\d+\s+${fractionPattern}|${fractionPattern}|(?:\d+\s*)?[${glyphs}]|\d+(?:[.,]\d+)?)`;
const amountPrefix = new RegExp(String.raw`^(${amountPattern})(?:\s*([-–—])\s*(${amountPattern}))?`, 'u');
const approximation = /^(?:ca\.|circa|etwa|aprox\.|aproximadamente|about|approximately)\s+/iu;
const taste = /\s+(nach Geschmack|nach Bedarf|al gusto|a gusto|to taste|as needed|c\/n)$/iu;
const units = [
  'Kilogramm', 'Gramm', 'Milliliter', 'Liter', 'kg', 'mg', 'g', 'ml', 'cl', 'dl', 'l',
  'EL', 'TL', 'Esslöffel', 'Teelöffel', 'Prise', 'Prisen', 'Stück', 'Stk.', 'Stk', 'Dose', 'Dosen',
  'Bund', 'Bünde', 'Zehe', 'Zehen', 'Becher', 'Packung', 'Packungen', 'Päckchen', 'Messerspitze', 'Tasse', 'Tassen',
  'cucharadas', 'cucharada', 'cucharaditas', 'cucharadita', 'cdas.', 'cda.', 'cdtas.', 'cdta.',
  'dientes de', 'diente de', 'tazas de', 'taza de', 'pizcas de', 'pizca de', 'latas de', 'lata de',
  'dientes', 'diente', 'tazas', 'taza', 'pizcas', 'pizca', 'latas', 'lata', 'litros', 'litro',
  'gramos', 'gramo', 'kilos', 'kilo', 'unidades', 'unidad',
  'tablespoons', 'tablespoon', 'teaspoons', 'teaspoon', 'tbsp.', 'tbsp', 'tsp.', 'tsp',
  'cups', 'cup', 'ounces', 'ounce', 'oz', 'lbs', 'lb', 'cloves', 'clove', 'pinches', 'pinch', 'sprigs', 'sprig', 'cans', 'can', 'bunches', 'bunch'
].sort((a, b) => b.length - a.length);
const unitPrefix = new RegExp(`^(${units.map(unit => unit.replace(/\./g, '\\.')).join('|')})(?=\\s|$)`, 'iu');

function greatestCommonDivisor(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

function fractionAmount(whole, numerator, denominator, raw) {
  if (![whole, numerator, denominator].every(Number.isSafeInteger) || denominator <= 0 || numerator <= 0) return null;
  const combined = whole * denominator + numerator;
  if (!Number.isSafeInteger(combined)) return null;
  const number = combined / denominator;
  let reduced = denominator / greatestCommonDivisor(combined, denominator);
  while (reduced % 2 === 0) reduced /= 2;
  while (reduced % 5 === 0) reduced /= 5;
  // Retain the source notation if a decimal would be rounded or exponential.
  const decimal = String(number);
  const exact = reduced === 1 && denominator <= 1_000_000 && combined <= 1_000_000 && /^\d+(?:\.\d+)?$/u.test(decimal) && Number(decimal) * denominator === combined;
  return { number, text: exact ? decimal : raw, warning: exact ? undefined : 'exact-fraction' };
}

function parseAmount(raw, locale) {
  const unicode = new RegExp(`^(\\d+)?\\s*([${glyphs}])$`, 'u').exec(raw);
  if (unicode) return fractionAmount(Number(unicode[1] || 0), ...FRACTIONS[unicode[2]], raw);
  const fraction = /^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/u.exec(raw);
  if (fraction) return fractionAmount(Number(fraction[1] || 0), Number(fraction[2]), Number(fraction[3]), raw);
  const grouped = /^[1-9]\d{0,2}([.,])\d{3}$/u.exec(raw);
  if (grouped && !['de', 'es', 'en'].includes(locale)) return { warning: 'ambiguous-number' };
  const separator = grouped?.[1];
  const grouping = separator && (locale === 'en' ? separator === ',' : separator === '.');
  const normalized = grouping ? raw.replace(separator, '') : raw.replace(',', '.');
  const significantDigits = normalized.replace('.', '').replace(/^0+/u, '').replace(/0+$/u, '').length;
  if (significantDigits > 15) return { warning: 'precision-limit' };
  const number = Number(normalized);
  if (!Number.isFinite(number) || number <= 0 || number > Number.MAX_SAFE_INTEGER) return null;
  return { number, text: String(number) };
}

const draft = (name, qty = '', unit = '') => ({ name, qty, unit });

// Deliberately conservative. Preserve unresolved lines, rather than inventing
// a quantity or stripping a possibly meaningful part of an ingredient name.
export function parseRecipeIngredientLine(line, { locale } = {}) {
  if (typeof line !== 'string' || !line.trim()) return null;
  const source = line.trim();
  const content = source.replace(/^(?:[•·▪◦*]\s*|[-–]\s+)/u, '').trim();
  if (!content) return null;
  const result = (ingredient, warnings = []) => ({ source, ingredient, warnings });
  const unresolved = warning => result(draft(content), [warning]);
  if (content.length > 4096) return unresolved('line-too-long');
  const approximate = approximation.exec(content)?.[0] || '';
  const remainder = content.slice(approximate.length);
  const match = amountPrefix.exec(remainder);
  const toTaste = taste.exec(content);
  if (toTaste && !match && !/^[-+\d]/u.test(remainder)) return result(draft(content.slice(0, toTaste.index).trim(), toTaste[1]), ['unquantified']);
  if (!match) return unresolved(/^[-+\d]/u.test(remainder) ? 'invalid-quantity' : 'unknown-quantity');
  const first = parseAmount(match[1], locale);
  const last = match[3] ? parseAmount(match[3], locale) : first;
  const unresolvedWarning = [first, last].find(amount => amount?.warning && amount.number === undefined)?.warning;
  if (unresolvedWarning) return unresolved(unresolvedWarning);
  if (!first || !last || last.number < first.number) return unresolved('invalid-quantity');
  const tail = remainder.slice(match[0].length);
  const rest = tail.trimStart();
  if (/^[\d.,/⁄+–—-]|^[x×]\s*\d/u.test(rest)) return unresolved('unsupported-quantity');
  const unit = unitPrefix.exec(rest)?.[0] || '';
  if (tail && !/^\s/u.test(tail) && !unit) return unresolved('unrecognized-quantity');
  const name = rest.slice(unit.length).trim();
  if (!name) return result(null, ['missing-name']);
  const warnings = [];
  if (match[3]) warnings.push('range-quantity');
  if (approximate) warnings.push('approximate-quantity');
  if (first.warning || last.warning) warnings.push('exact-fraction');
  const qty = approximate || match[3] ? approximate + match[0] : first.text;
  return result(draft(name, qty, unit.replace(/ de$/iu, '')), warnings);
}

const ingredientHeading = /^(?:Zutaten(?:\s+für\s+[^:]+)?|Ingredientes(?:\s+para\s+[^:]+)?|Ingredients(?:\s+for\s+[^:]+)?)(?:\s*:\s*(.*))?$/iu;
const endHeading = /^(?:Zubereitung(?:sschritte)?|Anleitung|Vorbereitung|Zubereitungszeit|Kochzeit|Gesamtzeit|Preparaci[oó]n|Elaboraci[oó]n|Instrucciones|Tiempo de preparaci[oó]n|Tiempo de cocci[oó]n|Instructions|Directions|Method|Preparation|Prep time|Cook time|Total time|Nutrition|Nährwerte|Informaci[oó]n nutricional|Notizen|Notes|Consejos)(?:\s*:.*)?$/iu;

// Require an explicit section heading. Preserve ambiguous subgroup labels in
// the diagnostic rows; no deduplication (the same ingredient can occur twice).
export function extractRecipeIngredients(text, options) {
  const lines = [];
  const warnings = [];
  let foundSection = false;
  let ended = false;
  for (const raw of typeof text === 'string' ? text.split(/\r\n|\n|\r/u) : []) {
    let line = raw.trim();
    if (!line) continue;
    const heading = ingredientHeading.exec(line);
    if (!foundSection) {
      if (!heading) continue;
      foundSection = true;
      line = heading[1]?.trim() || '';
      if (!line) continue;
    } else if (heading) {
      line = heading[1]?.trim() || '';
      if (!line) continue;
    } else if (endHeading.test(line)) {
      ended = true;
      break;
    } else if (/^\d+[.)]\s/u.test(line)) {
      warnings.push('numbered-section-boundary');
      ended = true;
      break;
    }
    if (line.endsWith(':')) {
      lines.push({ source: line, ingredient: null, warnings: ['section-label'] });
      continue;
    }
    const parsed = parseRecipeIngredientLine(line, options);
    if (parsed) lines.push(parsed);
  }
  if (!foundSection) warnings.push('missing-ingredient-heading');
  else if (!ended) warnings.push('missing-ingredient-end');
  const ingredients = lines.flatMap(line => line.ingredient ? [line.ingredient] : []);
  if (foundSection && !ingredients.length) warnings.push('empty-ingredient-section');
  return { foundSection, ingredients, lines, warnings };
}
