import { useAppLocale } from '../../i18n/appLocale.js';
import { ArrowUpRight, CheckCircle, ShoppingCart } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { dashboardAmount } from './dashboardFormatting.js';

const PREVIEW_LIMIT = 5;

export function ShoppingPreview({ shopping, navigationDisabled, onNavigate, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const openItems = shopping.filter(item => !item.done);
  const remaining = Math.max(0, openItems.length - PREVIEW_LIMIT);

  return (
    <section className="card dashboard-shopping-preview" aria-labelledby="dashboard-shopping-heading">
      <div className="dashboard-shopping-heading">
        <h2 id="dashboard-shopping-heading">
          <ShoppingCart size={20} aria-hidden="true"/> {t('dashboard.shopping.heading')}
        </h2>
        <span className="dashboard-shopping-count">{t('dashboard.shopping.openCount', { count: dashboardAmount(formats, openItems.length) })}</span>
      </div>
      <Button variant="secondary" className="dashboard-shopping-link"
        disabled={navigationDisabled} onClick={() => onNavigate('shopping')}>
        {t('dashboard.shopping.openList')} <ArrowUpRight size={16} aria-hidden="true"/>
      </Button>
      {openItems.length > 0 ? (
        <ul className="dashboard-shopping-items">
          {openItems.slice(0, PREVIEW_LIMIT).map(item => (
            <li key={item.id}>
              <span className="dashboard-shopping-marker" aria-hidden="true"/>
              <b>{item.qty > 1
                ? t('dashboard.shopping.itemQuantity', { count: dashboardAmount(formats, item.qty), name: String(item.name ?? '') })
                : item.name}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dashboard-shopping-empty">
          <CheckCircle size={18} aria-hidden="true"/> {t('dashboard.shopping.empty')}
        </p>
      )}
      {remaining > 0 && (
        <p className="dashboard-shopping-remaining">
          {t('dashboard.shopping.remaining', { count: remaining, formattedCount: dashboardAmount(formats, remaining) })}
        </p>
      )}

    </section>
  );
}
