import { excludesRecipeCost } from './recipeCostExclusions.js';

export function IngredientCostExclusion({ingredient,index,t,formats,onChange}) {
  const count = formats.formatNumber(index + 1,{useGrouping:false});
  return <label className="structured-recipe-reuse">
    <input type="checkbox" checked={excludesRecipeCost(ingredient)}
      aria-label={t('recipeCost.ignoreIngredientIndexed',{index:count,name:ingredient.name})}
      onChange={event=>onChange(event.target.checked)}/>
    <span>{t('recipeCost.ignoreIngredient')}</span>
  </label>;
}
