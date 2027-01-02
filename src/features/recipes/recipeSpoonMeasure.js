import { validRecipeSpoonGrams } from '../../domain/recipeSpoonGrams.js';
import { parseQuantity } from './ingredientConversion.js';

const normalized = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
const heaped = /\b(?:gehauft(?:e[nrms]?)?|geh\.|heaped|heaping|colmad[oa]s?)\b|\bgeh\./gu;
const level = /\b(?:gestrichen(?:e[nrms]?)?|gestr\.|level|ras[oa]s?)\b|\bgestr\./gu;
const tablespoon = new Set(['el','essloffel','essloeffel','tablespoon','tablespoons','tbsp','cda','cdas','cucharada','cucharadas','cucharada sopera','cucharadas soperas']);
const teaspoon = new Set(['tl','teeloffel','teeloeffel','teaspoon','teaspoons','tsp','cdta','cdtas','cucharadita','cucharaditas']);
const contains = (text, expression) => [...text.matchAll(expression)].length > 0;

// A plain EL/TL means a level measure unless the recipe explicitly says
// heaped. Never treat a generic count, cup, or conflicting qualifier as a spoon.
export function recipeSpoonKey(ingredient) {
  const raw=normalized(ingredient?.unit), name=normalized(ingredient?.name);
  const all=raw+' '+name;
  const isHeaped=contains(all,heaped), isLevel=contains(all,level);
  if(isHeaped && isLevel) return null;
  const unit=raw.replace(heaped,' ').replace(level,' ').replace(/[.]/gu,'').replace(/\s+/gu,' ').trim();
  const base=tablespoon.has(unit)?'el':teaspoon.has(unit)?'tl':null;
  return base ? base+(isHeaped?'Heaped':'') : null;
}

export function recipeSpoonMeasure(ingredient, product) {
  const key=recipeSpoonKey(ingredient), count=parseQuantity(ingredient?.qty);
  if (!key || !(count>0) || count>Number.MAX_SAFE_INTEGER || product?.packUnit!=='g' || !validRecipeSpoonGrams(product?.recipeSpoonGrams)) return null;
  const grams=product.recipeSpoonGrams?.[key];
  const quantity=count*grams;
  return Number.isFinite(quantity) && quantity>0 && quantity<=Number.MAX_SAFE_INTEGER
    ? { key, gramsPerSpoon:grams, quantity } : null;
}
