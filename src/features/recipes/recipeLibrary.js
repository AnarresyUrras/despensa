import { alphabeticalOrder } from '../../utils/alphabetical.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';

export { MEAL_CATS as recipeCategories } from '../../constants/mealPlanning.js';
import { MEAL_CATS } from '../../constants/mealPlanning.js';
export function categoryLabel(category, t) {
  const index = MEAL_CATS.indexOf(category);
  return index < 0 ? category || t('recipes.library.uncategorized') : t('recipes.library.category' + index);
}

export function libraryRecipes(meals, query, category, sort, locale) {
  const term = query.trim().toLocaleLowerCase(locale);
  const compare = alphabeticalOrder(locale, meal => meal.name, () => '');
  const tie = alphabeticalOrder(locale, () => '');
  return meals.filter(meal => !isFreezerIngredient(meal) && (!category || category === meal.category) &&
    (!term || meal.name.toLocaleLowerCase(locale).includes(term)))
    .sort((a, b) => (sort === 'desc' ? -1 : 1) * compare(a, b) || tie(a, b));
}

export function canDeleteRecipe(data, recipe) {
  return recipe && !isFreezerIngredient(recipe) && recipe.portions === 0 && (recipe.small ?? 0) === 0 &&
    recipe.portionLocations === undefined &&
    ![...(data.cooks ?? []), ...(data.plan ?? [])].some(entry => entry.mealId === recipe.id);
}
