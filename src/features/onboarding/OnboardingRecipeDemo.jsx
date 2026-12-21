import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';

// An isolated example: no actual meal, stock item, shopping entry or cooking session is saved.
export function createExampleRecipe(t) {
  const key = 'onboarding.demo.';
  return {
    id: 'onboarding-example-recipe',
    name: t(key + 'recipeName'),
    recipeServings: 2,
    recipeIngredients: [
      { name: t(key + 'pasta'), qty: 200, unit: 'g' },
      { name: t(key + 'tomatoes'), qty: 300, unit: 'g' },
      { name: t(key + 'oil'), qty: 15, unit: 'ml' }
    ],
    recipeSteps: [1, 2, 3].map(number => t(key + 'step' + number))
  };
}

export function OnboardingRecipeDemo({ disabled, onStart }) {
  const { t, formats } = useAppLocale();
  const recipe = createExampleRecipe(t);
  return <section className="card onboarding-card" aria-labelledby="onboarding-demo-title">
    <h1 id="onboarding-demo-title" tabIndex={-1}>{recipe.name}</h1>
    <p>{t('onboarding.demo.notice')}</p>
    <h2>{t('recipes.cook.ingredients')}</h2>
    <ul>{recipe.recipeIngredients.map(item => <li key={item.name}>{formats.formatNumber(item.qty)} {item.unit} · {item.name}</li>)}</ul>
    <p>{t('onboarding.demo.instructions')}</p>
    <div className="onboarding-actions">
      <Button data-onboarding-demo-start disabled={disabled} onClick={onStart}>{t('onboarding.demo.start')}</Button>
    </div>
  </section>;
}
