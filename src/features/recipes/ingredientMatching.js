import { matchesProductReference } from './recipeEquivalences.js';
import { normName } from '../../utils/names.js';

export function normalizeIngredientName(value) {
  return normName(value)
    .normalize('NFC')
    .replace(/\s+/gu, ' ');
}

function tokenize(value) {
  return normalizeIngredientName(value).match(/[\p{L}\p{N}]+/gu) ?? [];
}

function containsIngredientWords(productName, ingredientName) {
  const productWords = tokenize(productName);
  const ingredientWords = tokenize(ingredientName);

  if (!ingredientWords.length) return false;
  if (ingredientWords.length > productWords.length) return false;

  return productWords.some((_, index) =>
    ingredientWords.every(
      (word, offset) => productWords[index + offset] === word
    )
  );
}

export function matchRecipeIngredient(
  ingredient,
  stock = [],
  equivalences = []
) {
  const name = normalizeIngredientName(ingredient?.name);

  if (!name) {
    return {
      status: 'unmatched',
      stockId: null,
      candidates: []
    };
  }

  const confirmed = equivalences.filter(item => normalizeIngredientName(item?.ingredientName) === name);

  const matched = stock.filter(item =>
    item?.id && (ingredient.productId
      ? matchesProductReference(ingredient, item)
      : normalizeIngredientName(item.name) === name ||
        confirmed.some(reference => matchesProductReference(reference, item)))
  );

  if (matched.length === 1) {
    return {
      status: 'matched',
      stockId: matched[0].id,
      candidates: matched
    };
  }

  if (matched.length > 1) {
    return {
      status: 'ambiguous',
      stockId: null,
      candidates: matched
    };
  }

  if (ingredient.productId) return { status: 'unmatched', stockId: null, candidates: [] };

  const suggested = stock.filter(item =>
    item?.id && containsIngredientWords(item.name, name)
  );

  if (suggested.length > 0) {
    return {
      status: 'suggested',
      stockId: null,
      candidates: suggested
    };
  }

  return {
    status: 'unmatched',
    stockId: null,
    candidates: []
  };
}
