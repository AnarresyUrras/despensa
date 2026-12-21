import { useAppLocale } from '../../../i18n/appLocale.js';
import { Button } from '../../../components/ui/Button.jsx';
import './recipePdfReview.css';

const errors = {
  INVALID_PDF: 'recipes.pdf.invalid',
  PDF_TOO_LARGE: 'recipes.pdf.size',
  PDF_TOO_MANY_PAGES: 'recipes.pdf.pages',
  PDF_TOO_MUCH_TEXT: 'recipes.pdf.textLimit',
  PDF_PASSWORD_REQUIRED: 'recipes.pdf.passwordRequired',
  PDF_NO_TEXT: 'recipes.pdf.noText',
  PDF_READ_FAILED: 'recipes.pdf.readFailed'
};

export function RecipePdfReview({ state, onAccept, onSkip, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  if (state.status === 'idle' || state.status === 'skipped') return null;
  if (state.status === 'accepted') return <p role="status">{t('recipes.pdf.accepted')}</p>;
  return (
    <section className="recipe-pdf-review" aria-label={t('recipes.pdf.heading')}>
      {state.status === 'reading' && <p role="status">{t('recipes.pdf.reading')}</p>}
      {state.status === 'error' && <p role="alert">{t(errors[state.errorCode] ?? errors.PDF_READ_FAILED)} {t('recipes.pdf.manualFallback')}</p>}
      {state.status === 'review' && (
        <>
          <h3>{t('recipes.pdf.recognized')}</h3>
          {state.result.titleCandidate && <b>{state.result.titleCandidate}</b>}
          <p>{t('recipes.pdf.summary', { ingredients: formats.formatNumber(state.result.draft.recipeIngredients.length, { useGrouping: false }), steps: formats.formatNumber(state.result.draft.recipeSteps.length, { useGrouping: false }), servings: state.result.draft.recipeServings ? formats.formatNumber(Number(state.result.draft.recipeServings), { useGrouping: false }) : t('recipes.pdf.unknownServings') })}</p>
          {state.result.warnings.includes('partial-pdf') && <p role="alert">{t('recipes.pdf.partial')}</p>}
          {state.result.warnings.length > 0 && <p>{t('recipes.pdf.ambiguous')}</p>}
          <details>
            <summary>{t('recipes.pdf.sourceText')}</summary>
            <pre>{state.result.sourceText}</pre>
          </details>
          <p>{t('recipes.pdf.replacementHint')}</p>
          <Button onClick={onAccept}>{t('recipes.pdf.accept')}</Button>
        </>
      )}
      <Button variant="secondary" onClick={onSkip}>{t('recipes.pdf.skip')}</Button>
    </section>
  );
}
