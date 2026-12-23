import { useAppLocale } from '../../i18n/appLocale.js';
import { AlertTriangle, ArrowUpRight, CheckCircle, Clock } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { expiryStatus } from '../../utils/expiry.js';
import { dashboardAmount } from './dashboardFormatting.js';

export function DashboardAlerts({ expiring, lowCount, navigationDisabled, onNavigate, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const hasAlerts = expiring.length > 0 || lowCount > 0;

  return (
    <section className="card dashboard-alerts" aria-labelledby="dashboard-alerts-heading">
      <div className="dashboard-alerts-heading">
        <h2 id="dashboard-alerts-heading"><Clock size={20} aria-hidden="true"/> {t('dashboard.alerts.heading')}</h2>
        {hasAlerts && (
          <Button variant="secondary" disabled={navigationDisabled} onClick={() => onNavigate('stock')}>
            {t('dashboard.alerts.viewStock')} <ArrowUpRight size={16} aria-hidden="true"/>
          </Button>
        )}
      </div>
      <Button variant="outline" disabled={navigationDisabled} onClick={() => onNavigate('notifications')}>{t('notificationCenter.title')}</Button>
      {expiring.length > 0 ? (
        <ul className="dashboard-expiry-list">
          {expiring.map(item => {
            const info = expiryStatus(item.expiry);
            const statusKey = info?.days < 0 ? 'dashboard.alerts.expired'
              : info?.days === 0 ? 'dashboard.alerts.today' : 'dashboard.alerts.remaining';
            return (
              <li key={item.id} className="dashboard-expiry-item" data-severity={info?.kind === 'bad' ? 'danger' : 'warning'}>
                <AlertTriangle size={20} aria-hidden="true"/>
                <div className="dashboard-expiry-copy">
                  <b>{item.name}</b>
                  <small>{t('dashboard.alerts.itemDetails', {
                    date: formats.formatDate(item.expiry),
                    amount: dashboardAmount(formats, item.closed + item.opened),
                    unit: String(item.unit ?? '')
                  })}</small>
                </div>
                {info && <span className="dashboard-expiry-status">{t(statusKey, { days: dashboardAmount(formats, Math.abs(info.days)) })}</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="dashboard-alert-empty"><CheckCircle size={18} aria-hidden="true"/> {t('dashboard.alerts.empty')}</p>
      )}
      {lowCount > 0 && (
        <div className="dashboard-low-stock">
          <AlertTriangle size={20} aria-hidden="true"/>
          <div>
            <b>{t('dashboard.alerts.lowStock', { count: lowCount, formattedCount: dashboardAmount(formats, lowCount) })}</b>
            <small>{t('dashboard.alerts.lowStockHint')}</small>
          </div>
        </div>
      )}
    </section>
  );
}
