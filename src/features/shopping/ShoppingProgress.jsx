import { useAppLocale } from '../../i18n/appLocale.js';
import { ShoppingCart } from 'lucide-react';
import { shoppingNumber } from './shoppingPresentation.js';

// Counts projected list entries, not quantities or confirmed inventory purchases.
export function ShoppingProgress({ totalCount, doneCount, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const openCount = totalCount - doneCount;
  const done = shoppingNumber(formats, doneCount);
  const total = shoppingNumber(formats, totalCount);
  const summary = t('shopping.progress.summary', { done, total });

  return (
    <section className="shopping-progress" aria-label={t('shopping.progress.label')}>
      <div className="shopping-progress-heading">
        <h2><ShoppingCart size={20} aria-hidden="true"/> {t('shopping.progress.heading')}</h2>
        <strong className="shopping-progress-count" aria-hidden="true">{t('shopping.progress.ratio', { done, total })}</strong>
      </div>
      {totalCount > 0 && (
        <progress className="shopping-progress-bar" aria-label={t('shopping.progress.heading')}
          aria-valuetext={summary} max={totalCount} value={doneCount}/>
      )}
      <div className="shopping-progress-summary" role="status">
        <span className="shopping-progress-detail">{summary}</span>
        <strong>{totalCount === 0 ? t('shopping.progress.empty') :
          openCount === 0 ? t('shopping.progress.allDone') : t('shopping.progress.open', { count: shoppingNumber(formats, openCount) })}</strong>
      </div>
    </section>
  );
}
