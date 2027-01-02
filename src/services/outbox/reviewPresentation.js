import { recipeMutation } from './recipeConflict.js';

const labels={
  create_normalized_manual_stock:'addProduct',create_existing_normalized_stock:'addStock',
  edit_normalized_stock:'editStock',delete_normalized_stock:'removeStock',
  adjust_normalized_closed_stock:'editStock',adjust_normalized_freezer_portion:'editStock',
  move_normalized_pantry_stock:'moveStock',move_normalized_stock_to_freezer:'moveStock',
  mutate_normalized_catalog_offer:'editProduct',correct_normalized_purchase_packages:'editPurchase',
  register_normalized_purchase:'purchase',register_reviewed_receipt_purchase:'purchase',register_receipt_purchase:'purchase',
  confirm_normalized_recipe_purchase:'purchase',confirm_reviewed_shopping_purchase:'purchase',confirm_shopping_purchase:'purchase',
  void_normalized_expense:'editPurchase',assign_normalized_recipe_stock:'assignIngredient',
  save_normalized_kitchen_layout:'kitchen',save_normalized_kitchen_layout_with_locations:'kitchen',save_kitchen_layout:'kitchen',
  mutate_normalized_freezer_layout:'freezer',create_normalized_freezer_batch:'freezer',clear_normalized_freezer_batch:'freezer',
  transfer_normalized_freezer_portions:'freezer',edit_normalized_freezer_ingredient:'freezer',
  set_normalized_cooking_slot:'plan',set_normalized_dated_meal_plan:'plan',complete_normalized_dated_meal_plan:'plan',
  clear_normalized_meal_plan_history:'plan',complete_outbox_meal_plan:'plan',
  complete_normalized_cooking:'cook',recook_normalized_meal:'cook',complete_cooking:'cook',
  manage_normalized_pantry_location:'locations',rename_normalized_pantry_location:'locations',rename_pantry_location:'locations',
  mutate_normalized_restock_shopping_item:'shopping',add_normalized_recipe_shortages:'shopping',add_normalized_manual_shopping_item:'shopping',add_promotion_to_shopping:'shopping',
  set_normalized_manual_shopping_checked:'shopping',edit_normalized_manual_shopping_item:'shopping',
  delete_normalized_manual_shopping_item:'shopping',clear_normalized_completed_shopping_items:'shopping',
  set_normalized_shopping_suggestion_visibility:'shopping',set_normalized_shopping_recommendations:'shopping',
};
const plainName=value=>typeof value==='string'?value.trim().slice(0,300):'';
export const requestRecipe=record=>recipeMutation(record)?record.payload.request?.p_payload:null;

export function operationPresentation(record,t){
  const payload=record.payload.request?.p_payload;
  if(recipeMutation(record)){
    const recipe=requestRecipe(record);
    const action=recipe?.changes===null?'recipeDelete':recipe?.expected===null?'recipeCreate':'recipeEdit';
    const name=plainName(recipe?.changes?.name)||plainName(recipe?.expected?.name);
    return name?t('sync.review.actionNamed',{action:t('sync.review.action.'+action),name}):t('sync.review.action.'+action);
  }
  const legacyShopping=record.payload.rpc==='apply_household_mutation' &&
    Array.isArray(payload?.changes) && payload.changes.length>0 &&
    payload.changes.every(change=>change?.kind==='shopping');
  const action=t('sync.review.action.'+(legacyShopping?'shopping':labels[record.payload.rpc]??'other'));
  const name=plainName(payload?.name)||plainName(payload?.product?.name)||plainName(payload?.expectedProduct?.name);
  return name?t('sync.review.actionNamed',{action,name}):action;
}

const fieldKeys={
  name:'name',category:'category',recipeUrl:'url',recipeText:'text',photoPath:'photo',pdfPath:'pdf',
  ingredients:'ingredients',recipeServings:'servings',recipeSteps:'steps',recipeIngredients:'ingredients',
  recipeToTry:'toTry',recipeFreezable:'freezable'
};

// Local draft review in the user's language. No storage paths or server
// diagnostics. The exact immutable request is available separately on demand.
export function recipeDraftText(record,t){
  const recipe=requestRecipe(record);
  const changes=recipe?.changes;
  if(!changes||typeof changes!=='object'||Array.isArray(changes))return '';
  const lines=[operationPresentation(record,t)];
  for(const [key,value] of Object.entries(changes)){
    const field=fieldKeys[key];
    if(!field)continue;
    const label=t('sync.review.recipeField.'+field);
    if(key==='photoPath'||key==='pdfPath'){
      lines.push(label+': '+t(value?'sync.review.recipeAttachment':'sync.review.recipeCleared'));
    }else if(key==='ingredients'||key==='recipeIngredients'){
      lines.push(label+':');
      if(!value.length)lines.push(t('sync.review.recipeCleared'));
      for(const row of value){
        if(!row||typeof row!=='object')continue;
        const item=[row.qty??row.quantity??'',row.unit??'',row.name??''].filter(value=>value!==null&&String(value).trim()).join(' ');
        if(item)lines.push('• '+item);
      }
    }else if(key==='recipeSteps'){
      lines.push(label+':',...value.map((step,index)=>(index+1)+'. '+String(step)));
    }else if(typeof value==='boolean'){
      lines.push(label+': '+t(value?'sync.review.recipeYes':'sync.review.recipeNo'));
    }else{
      lines.push(label+': '+(value===null||value===''?t('sync.review.recipeCleared'):String(value)));
    }
  }
  return lines.join('\n');
}
