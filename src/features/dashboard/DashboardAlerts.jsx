import { AlertTriangle, ArrowUpRight, CheckCircle, Clock } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { fmtDate } from '../../utils/dates.js';
import { expiryInfo } from '../../utils/expiry.js';

export function DashboardAlerts({ expiring, lowCount, navigationDisabled, onNavigate }) {
  const hasAlerts = expiring.length > 0 || lowCount > 0;

  return (
    <section className="card dashboard-alerts" aria-labelledby="dashboard-alerts-heading">
      <div className="dashboard-alerts-heading">
        <h2 id="dashboard-alerts-heading"><Clock size={20} aria-hidden="true"/> Läuft bald ab</h2>
        {hasAlerts && (
          <Button variant="secondary" disabled={navigationDisabled} onClick={() => onNavigate('stock')}>
            Vorrat ansehen <ArrowUpRight size={16} aria-hidden="true"/>
          </Button>
        )}
      </div>
      {expiring.length > 0 ? (
        <ul className="dashboard-expiry-list">
          {expiring.map(item => {
            const info = expiryInfo(item.expiry);
            return (
              <li key={item.id} className="dashboard-expiry-item" data-severity={info?.kind === 'bad' ? 'danger' : 'warning'}>
                <AlertTriangle size={20} aria-hidden="true"/>
                <div className="dashboard-expiry-copy">
                  <b>{item.name}</b>
                  <small>MHD {fmtDate(item.expiry)} · {item.closed + item.opened} {item.unit}</small>
                </div>
                {info && <span className="dashboard-expiry-status">{info.text}</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="dashboard-alert-empty"><CheckCircle size={18} aria-hidden="true"/> In den nächsten 14 Tagen läuft nichts ab.</p>
      )}
      {lowCount > 0 && (
        <div className="dashboard-low-stock">
          <AlertTriangle size={20} aria-hidden="true"/>
          <div>
            <b>{lowCount} {lowCount === 1 ? 'Produkt' : 'Produkte'} unter Mindestbestand</b>
            <small>Prüft euren Vorrat vor dem nächsten Einkauf.</small>
          </div>
        </div>
      )}
    </section>
  );
}
