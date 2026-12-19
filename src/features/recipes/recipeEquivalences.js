const identifier = value => typeof value === 'string' && value.trim() && value.length <= 200 ? value : '';

export function selectionReference(product, { storageVersion = 1 } = {}) {
  if (!product || !identifier(product.id)) return {};
  return {
    stockId: product.id,
    ...(identifier(product.ean) ? { productEan: product.ean } : {}),
    ...(identifier(product.productId) ? {
      [storageVersion === 2 ? 'productId' : 'catalogProductId']: product.productId
    } : {})
  };
}

export function hasIngredientReference(ingredient) {
  return Boolean(identifier(ingredient?.stockId) || identifier(ingredient?.productId));
}

export function ingredientReference(ingredient) {
  if (!hasIngredientReference(ingredient)) return {};
  return {
    ...(identifier(ingredient.stockId) ? { stockId: ingredient.stockId } : {}),
    ...(identifier(ingredient.productId) ? { productId: ingredient.productId } : {}),
    ...(identifier(ingredient.productEan) ? { productEan: ingredient.productEan } : {}),
    ...(identifier(ingredient.catalogProductId) ? { catalogProductId: ingredient.catalogProductId } : {}),
    ...(ingredient.reuseMapping === true ? { reuseMapping: true } : {})
  };
}

export function matchesProductReference(reference, product) {
  if (!product?.id) return false;
  const ean = identifier(reference.productEan);
  const catalog = identifier(reference.catalogProductId);
  const productId = identifier(reference.productId);
  if (ean && product.ean && ean !== product.ean) return false;
  // Unlike a legacy catalogue association, a normalized product identity
  // is authoritative, even when a previous stock placement or EAN is gone.
  if (productId) return productId === product.productId && (!catalog || catalog === productId);
  if (catalog && product.productId && catalog !== product.productId) return false;
  return Boolean((ean && ean === product.ean) || (catalog && catalog === product.productId) || reference.stockId === product.id);
}

// A selected normalized product cannot be replaced by a same-name or
// reusable legacy equivalent. Keep historic matching behavior for v1.
export function ingredientCandidates(ingredient, stock, equivalences, name, normalizeName) {
  const hasReference = hasIngredientReference(ingredient);
  const references = identifier(ingredient.productId)
    ? [ingredient]
    : [...equivalences.filter(item => normalizeName(item.ingredientName) === name), ...(hasReference ? [ingredient] : [])];
  return stock.filter(item => item?.id && (
    references.some(reference => matchesProductReference(reference, item)) ||
    (!hasReference && normalizeName(item.name) === name)
  ));
}

// Only explicitly reusable references from saved recipes in the active household.
export function collectRecipeEquivalences(meals = []) {
  return meals.flatMap(meal => (Array.isArray(meal?.recipeIngredients) ? meal.recipeIngredients : []).filter(item => item?.reuseMapping === true && hasIngredientReference(item))
    .map(item => ({ ingredientName: item.name, ...ingredientReference(item) })));
}
