// Reviewed, fixed PT409 literals from 20270210_recipe_labels.sql and the
// linked shopping helpers (20270206, 20270209). Never persist server text.
const reasons=new Map([
  ['Recipe already exists','RECIPE_ALREADY_EXISTS'],
  ['Recipe changed; reopen the recipe','RECIPE_CHANGED'],
  ['Linked shopping requires recalculation; refresh the app','RECIPE_SHOPPING_RECALCULATE'],
  ['Shopping calculation changed; refresh recipe and stock','RECIPE_SHOPPING_CHANGED'],
  ['Recipe shopping target changed','RECIPE_SHOPPING_TARGET_CHANGED'],
  ['Linked shopping row changed','RECIPE_SHOPPING_CHANGED'],
  ['Linked shopping row disappeared','RECIPE_SHOPPING_CHANGED'],
  ['Missing linked shopping row','RECIPE_SHOPPING_CHANGED'],
  ['Linked recipe missing','RECIPE_SHOPPING_CHANGED'],
  ['Shopping intent changed','RECIPE_SHOPPING_TARGET_CHANGED'],
  ['Linked ingredient changed','RECIPE_SHOPPING_CHANGED'],
  ['A linked ingredient would become orphaned','RECIPE_SHOPPING_CHANGED'],
  ['Recipe has stored portions or plan references','RECIPE_IN_USE']
]);
const keys=new Map([
  ['RECIPE_ALREADY_EXISTS','sync.review.recipeAlreadyExists'],
  ['RECIPE_CHANGED','sync.review.recipeChanged'],
  ['RECIPE_SHOPPING_RECALCULATE','sync.review.recipeShoppingRecalculate'],
  ['RECIPE_SHOPPING_CHANGED','sync.review.recipeShoppingChanged'],
  ['RECIPE_SHOPPING_TARGET_CHANGED','sync.review.recipeShoppingTargetChanged'],
  ['RECIPE_IN_USE','sync.review.recipeInUse']
]);

export const recipeMutation=record=>record?.payload?.rpc==='mutate_normalized_recipe';
const firstRecipeDispatch=record=>recipeMutation(record)&&record.status==='processing'&&record.revision===1&&record.attempts===1&&!record.receipt;

export function sanitizeRecipeConflict(record,error){
  if(!firstRecipeDispatch(record)||error?.code!=='PT409')return {};
  const code=reasons.get(error.message);
  return code?{recipeConflict:code}:{};
}
export function recipeConflictCode(record,error){
  return firstRecipeDispatch(record)&&error?.code==='PT409'&&keys.has(error.recipeConflict)?error.recipeConflict:null;
}
export function recipeConflictMessageKey(record){
  if(!recipeMutation(record)||record.status!=='conflict'||record.failure?.kind!=='conflict')return null;
  if(record.failure.code==='RECIPE_UNCERTAIN_CONFLICT')return 'sync.review.recipeUncertain';
  if(record.revision===2&&record.attempts===1&&!record.receipt)return keys.get(record.failure.code)??'sync.review.recipeUnknown';
  return 'sync.review.recipeUncertain';
}
export function recipeConflictSafeToDiscard(record){
  return !recipeMutation(record)||(record.status==='conflict'&&record.revision===2&&record.attempts===1&&!record.receipt&&record.failure?.code!=='RECIPE_UNCERTAIN_CONFLICT');
}
