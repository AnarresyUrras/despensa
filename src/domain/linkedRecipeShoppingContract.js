const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const id = value => typeof value === 'string' && value.trim() !== '';
const scope = value => object(value) && Object.keys(value).sort().join(',') === 'cook,meal,product,shopping,stock' &&
  Object.values(value).every(rows => Array.isArray(rows) && rows.every(row=>object(row) && id(row.id)));
const intents = value => Array.isArray(value) && value.length <= 100 && value.every(item =>
  object(item) && Object.keys(item).every(key=>['id','targetServings','omit'].includes(key)) &&
  id(item.id) && (item.id==='recommendation' || item.id.startsWith('cook:')) &&
  (item.targetServings===null || Number.isSafeInteger(item.targetServings) && item.targetServings>0) &&
  (item.omit===undefined || Array.isArray(item.omit) && item.omit.every(id)));
const linkedRows = value => Array.isArray(value) && value.length<=1000 && new Set(value.map(item=>item?.id)).size===value.length &&
  value.every(item => object(item) && Object.keys(item).sort().join(',')==='expected,id,next' &&
    id(item.id) && item.id.startsWith('physical-manual:linked:') &&
    [item.expected,item.next].every(row=>row===null || object(row) && row.id===item.id && row.done===false && object(row.recipeLink)));
export function isLinkedRecipeShopping(value, edit = false) {
  if (!object(value) || !scope(value.scope) || !linkedRows(value.shopping)) return false;
  if (edit) return Object.keys(value).every(key=>['scope','shopping','intents'].includes(key)) &&
    (value.intents===undefined || intents(value.intents));
  return Object.keys(value).sort().join(',')==='recipes,scope,shopping' && Array.isArray(value.recipes) &&
    value.recipes.length>0 && value.recipes.length<=100 && value.recipes.every(recipe=>object(recipe) &&
      Object.keys(recipe).sort().join(',')==='expected,id,ingredients,intents' && id(recipe.id) && recipe.expected?.id===recipe.id && Array.isArray(recipe.ingredients) && intents(recipe.intents));
}
