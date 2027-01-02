// Cost preferences never change culinary amounts, shopping or consumption.
// Older recipes have no flag: only exact salt/pepper names without a measured
// amount are excluded by default. An explicit false restores inclusion.
const seasoningNames = new Set([
  'salz','speisesalz','meersalz','pfeffer','schwarzer pfeffer','weisser pfeffer','gemahlener pfeffer',
  'salt','sea salt','pepper','black pepper','white pepper','ground pepper',
  'sal','sal marina','pimienta','pimienta negra','pimienta blanca','pimienta molida'
]);
function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'')
    .toLowerCase().replace(/ß/gu,'ss').trim().replace(/\s+/gu,' ');
}
export function excludesRecipeCost(ingredient) {
  if (typeof ingredient?.ignoreCost === 'boolean') return ingredient.ignoreCost;
  const name = normalize(ingredient?.name)
    .replace(/\s*\((?:ca\.?|optional|opcional|approx\.?)(?:\s*[,;/]\s*(?:ca\.?|optional|opcional|approx\.?))*\)\s*$/u,'');
  if (!seasoningNames.has(name)) return false;
  const qty = normalize(ingredient?.qty);
  const unit = normalize(ingredient?.unit);
  const toTaste = /^(?:nach geschmack|al gusto|a gusto|to taste|segun gusto)$/u;
  return toTaste.test(qty) || (!qty && (!unit || toTaste.test(unit)));
}
export function costExclusionPreference(ingredient) {
  return typeof ingredient?.ignoreCost === 'boolean' ? {ignoreCost: ingredient.ignoreCost} : {};
}

// Apply exactly one price preference to the current recipe snapshot.
export function planRecipeCostExclusion(data, {mealId,index,expectedIngredients,ignoreCost}) {
  const meal = data.freezerMeals.find(item => item.id === mealId);
  const ingredients = meal?.recipeIngredients;
  if (typeof ignoreCost !== 'boolean' || !Number.isInteger(index) || index < 0 ||
      !ingredients?.[index] || JSON.stringify(ingredients) !== JSON.stringify(expectedIngredients)) {
    throw new Error('Recipe changed; reopen the recipe');
  }
  if (excludesRecipeCost(ingredients[index]) === ignoreCost) return {meal,ingredients};
  return {meal,ingredients:ingredients.map((item,i)=>i===index ? {...item,ignoreCost} : item)};
}
