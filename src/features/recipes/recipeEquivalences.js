const identifier = value => typeof value === 'string' && value.trim() && value.length <= 200 ? value : '';

export function selectionReference(product) {
  if (!product || !identifier(product.id)) return {};
  return {
    stockId: product.id,
    ...(identifier(product.ean) ? { productEan: product.ean } : {}),
    ...(identifier(product.productId) ? { catalogProductId: product.productId } : {})
  };
}

export function ingredientReference(ingredient) {
  if (!identifier(ingredient?.stockId)) return {};
  return {
    stockId: ingredient.stockId,
    ...(identifier(ingredient.productEan) ? { productEan: ingredient.productEan } : {}),
    ...(identifier(ingredient.catalogProductId) ? { catalogProductId: ingredient.catalogProductId } : {}),
    ...(ingredient.reuseMapping === true ? { reuseMapping: true } : {})
  };
}

export function matchesProductReference(reference, product) {
  if (!product?.id) return false;
  const ean = identifier(reference.productEan);
  const catalog = identifier(reference.catalogProductId);
  if (ean && product.ean && ean !== product.ean) return false;
  if (catalog && product.productId && catalog !== product.productId) return false;
  return Boolean((ean && ean === product.ean) || (catalog && catalog === product.productId) || reference.stockId === product.id);
}

// Only explicitly reusable references from saved recipes in the active household.
export function collectRecipeEquivalences(meals = []) {
  return meals.flatMap(meal => (Array.isArray(meal?.recipeIngredients) ? meal.recipeIngredients : []).filter(item => item?.reuseMapping === true && identifier(item.stockId))
    .map(item => ({ ingredientName: item.name, ...ingredientReference(item) })));
}
