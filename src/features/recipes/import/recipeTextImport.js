import { extractRecipeIngredients } from './recipeIngredientImport.js';

// Only explicit headings and metadata labels are interpreted. The result is a
// review draft, not a confirmed recipe or an inventory operation.
const ingredientHeading = /^(?:Zutaten(?:\s+für\s+[^:]+)?|Ingredientes(?:\s+para\s+[^:]+)?|Ingredients(?:\s+for\s+[^:]+)?)(?:\s*:\s*(.*))?$/iu;
const instructionHeading = /^(?:Zubereitung(?:sschritte)?|Anleitung|Vorbereitung|Preparaci[oó]n|Elaboraci[oó]n|Instrucciones|Instructions|Directions|Method|Preparation)(?:\s*:\s*(.*))?$/iu;
const endHeading = /^(?:Nutrition(?: facts)?|Nährwerte|Informaci[oó]n nutricional|Notizen|Notes|Tipps|Tips|Consejos|Source|Quelle|Fuente)(?:\s*:.*)?$/iu;
const titleHeading = /^(?:Rezept|Receta|Recipe|Titel|T[ií]tulo|Title)\s*:\s*(.+)$/iu;
const yieldLabel = /^(?:Portionen|Personen|Raciones|Porciones|Comensales|Servings|Serves|Yield)(?:\s*:\s*|\s+)(.+)$/iu;
const inlineYield = /^(?:Zutaten\s+für|Ingredientes\s+para|Ingredients\s+for|Für|Para|For)\s+(.+)$/iu;
const yieldValue = /^(\d+)(?:\s+(?:Portionen|Personen|Raciones|Porciones|Comensales|Servings|People))?$/iu;
const durationLabels = [
  ['prepMinutes', /^(?:Vorbereitungszeit|Tiempo de preparaci[oó]n|Prep(?:aration)? time)(?:\s*:\s*|\s+)(.+)$/iu],
  ['cookMinutes', /^(?:Kochzeit|Garzeit|Tiempo de cocci[oó]n|Cook(?:ing)? time)(?:\s*:\s*|\s+)(.+)$/iu],
  ['totalMinutes', /^(?:Gesamtzeit|Tiempo total|Total time)(?:\s*:\s*|\s+)(.+)$/iu]
];
// Zubereitungszeit is not reliably equivalent to prep, cook or total time.
const ambiguousDuration = /^Zubereitungszeit(?:\s*:\s*|\s+)(.+)$/iu;
const durationValue = /^(?:(\d+)\s*(?:std\.?|stunden?|h(?:rs?\.?)?|hours?|horas?)\s*)?(?:(\d+)\s*(?:min\.?|minuten?|minutes?|minutos?))?$/iu;
const numberedStep = /^(?:(?:Schritt|Paso|Step)\s+(\d+)\s*[:.)]?\s*|(\d+)[.)](?:\s+|$))(.*)$/iu;
const bulletStep = /^(?:[•·▪◦*]\s*|[-–]\s+)(.*)$/u;
const emptyTimes = () => ({ prepMinutes: null, cookMinutes: null, totalMinutes: null });

function servingCount(text, requireUnit = false) {
  const match = yieldValue.exec(text.trim());
  if (!match || (requireUnit && match[0] === match[1])) return null;
  const count = Number(match[1]);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

function durationMinutes(text) {
  const match = durationValue.exec(text.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const minutes = Number(match[1] || 0) * 60 + Number(match[2] || 0);
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null;
}

function resolveCandidates(candidates, warning, warnings) {
  if (!candidates.length) return null;
  const unique = new Set(candidates);
  if (unique.size !== 1 || unique.has(null)) {
    warnings.add(warning);
    return null;
  }
  return candidates[0];
}

function extractSteps(lines, warnings) {
  const hasNumbers = lines.some(line => numberedStep.test(line));
  const hasBullets = !hasNumbers && lines.some(line => bulletStep.test(line));
  const steps = [];
  let current = [];
  let previousNumber = 0;
  let sawMarker = false;
  function flush() {
    const step = current.join('\n').trim();
    if (step) steps.push(step);
    else if (sawMarker) warnings.add('empty-step-marker');
    current = [];
  }
  for (const line of lines) {
    const number = hasNumbers ? numberedStep.exec(line) : null;
    const bullet = hasBullets ? bulletStep.exec(line) : null;
    if (number || bullet) {
      if (current.some(Boolean) && !sawMarker) warnings.add('unmarked-instruction-prefix');
      if (current.length || sawMarker) flush();
      if (number) {
        const index = Number(number[1] || number[2]);
        if (index !== previousNumber + 1) warnings.add('step-number-sequence');
        previousNumber = index;
      }
      sawMarker = true;
      current.push((number?.[3] ?? bullet?.[1] ?? '').trim());
    } else if (!line && !hasNumbers && !hasBullets) {
      if (current.length) flush();
    } else {
      current.push(line);
    }
  }
  if (current.length || sawMarker) flush();
  if (steps.length && !hasNumbers && !hasBullets) warnings.add('paragraph-steps-review');
  return steps;
}

export function parseRecipeText(text, options) {
  const sourceText = typeof text === 'string' ? text : '';
  const warnings = new Set();
  const servingCandidates = [];
  const durationCandidates = Object.fromEntries(durationLabels.map(([key]) => [key, []]));
  const titleCandidates = [];
  const preamble = [];
  const metadataLines = [];
  const ingredientBlock = [];
  const instructionLines = [];
  let state = 'preamble';
  let foundIngredients = false;
  let foundInstructions = false;
  let endedIngredients = false;

  function endIngredients() {
    if (state === 'ingredients') endedIngredients = true;
  }
  function recordYield(line, value, requireUnit) {
    metadataLines.push({ field: 'recipeServings', source: line });
    servingCandidates.push(servingCount(value, requireUnit));
  }

  for (const raw of sourceText.split(/\r\n|\n|\r/u)) {
    const line = raw.trim();
    const ingredient = ingredientHeading.exec(line);
    const instruction = instructionHeading.exec(line);
    if (ingredient) {
      if (foundInstructions || (foundIngredients && state === 'after')) {
        warnings.add('multiple-recipe-sections');
        break;
      }
      const servingHeading = inlineYield.exec(line.split(':')[0]);
      if (servingHeading) recordYield(line, servingHeading[1], true);
      foundIngredients = true;
      state = 'ingredients';
      ingredientBlock.push(line);
      continue;
    }
    if (instruction) {
      endIngredients();
      if (foundInstructions && state === 'after') warnings.add('repeated-instruction-section');
      foundInstructions = true;
      state = 'instructions';
      if (instructionLines.length) instructionLines.push('');
      if (instruction[1]?.trim()) instructionLines.push(instruction[1].trim());
      continue;
    }
    if (endHeading.test(line)) {
      endIngredients();
      state = 'after';
      continue;
    }
    // Metadata can be printed between sections or after a recipe. A labelled
    // line within instructions is retained as prose, not reclassified.
    if (state !== 'instructions') {
      const title = titleHeading.exec(line);
      const yieldMatch = yieldLabel.exec(line);
      const inline = inlineYield.exec(line);
      const inlineCount = inline && /^(?:\d|ca\.|circa|etwa|aprox\.|aproximadamente|about|approximately)/iu.test(inline[1]);
      const duration = durationLabels.map(([key, pattern]) => [key, pattern.exec(line)]).find(([, match]) => match);
      if (title && state === 'preamble') {
        titleCandidates.push(title[1].trim());
        metadataLines.push({ field: 'title', source: line });
        continue;
      }
      if (yieldMatch || inlineCount) {
        recordYield(line, (yieldMatch || inline)[1], !yieldMatch);
        continue;
      }
      if (duration) {
        const [key, match] = duration;
        metadataLines.push({ field: key, source: line });
        durationCandidates[key].push(durationMinutes(match[1]));
        continue;
      }
      if (ambiguousDuration.test(line)) {
        metadataLines.push({ field: 'duration', source: line });
        warnings.add('ambiguous-duration-label');
        continue;
      }
    }
    if (state === 'ingredients') ingredientBlock.push(line);
    else if (state === 'instructions') instructionLines.push(line);
    else if (state === 'preamble' && line) preamble.push(line);
  }

  // The ingredient parser owns quantities and diagnostic rows. Use a canonical
  // end delimiter only when the source actually contains a section boundary.
  const ingredients = extractRecipeIngredients(ingredientBlock.join('\n') + (endedIngredients ? '\nInstructions' : ''), options);
  for (const warning of ingredients.warnings) warnings.add(warning);
  const recipeSteps = extractSteps(instructionLines, warnings);
  if (!foundInstructions) warnings.add('missing-instruction-heading');
  else if (!recipeSteps.length) warnings.add('empty-instruction-section');
  const servings = resolveCandidates(servingCandidates, 'ambiguous-servings', warnings);
  if (!servingCandidates.length) warnings.add('missing-servings');
  const times = emptyTimes();
  for (const [key, candidates] of Object.entries(durationCandidates)) {
    times[key] = resolveCandidates(candidates, `ambiguous-${key}`, warnings);
  }
  // An unlabelled single line before a heading is only a title candidate.
  let titleCandidate = resolveCandidates(titleCandidates, 'ambiguous-title', warnings) || '';
  if (!titleCandidates.length && (foundIngredients || foundInstructions) && preamble.length === 1) {
    titleCandidate = preamble[0];
    warnings.add('inferred-title-review');
  }
  return {
    sourceText, titleCandidate, times, metadataLines,
    draft: { recipeServings: servings === null ? '' : String(servings), recipeIngredients: ingredients.ingredients, recipeSteps },
    ingredientLines: ingredients.lines,
    warnings: [...warnings]
  };
}
