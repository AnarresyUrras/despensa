import { ArrowUpRight, CheckCircle, ShoppingCart } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';

const PREVIEW_LIMIT = 5;

export function ShoppingPreview({ shopping, navigationDisabled, onNavigate }) {
  const openItems = shopping.filter(item => !item.done);
  const remaining = Math.max(0, openItems.length - PREVIEW_LIMIT);

  return (
    <section className="card dashboard-shopping-preview" aria-labelledby="dashboard-shopping-heading">
      <div className="dashboard-shopping-heading">
        <h2 id="dashboard-shopping-heading">
          <ShoppingCart size={20} aria-hidden="true"/> Offene Einkaufsliste
        </h2>
        <span className="dashboard-shopping-count">{openItems.length} offen</span>
      </div>
      {openItems.length > 0 ? (
        <ul className="dashboard-shopping-items">
          {openItems.slice(0, PREVIEW_LIMIT).map(item => (
            <li key={item.id}>
              <span className="dashboard-shopping-marker" aria-hidden="true"/>
              <b>{item.qty > 1 ? `${item.qty}× ` : ''}{item.name}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dashboard-shopping-empty">
          <CheckCircle size={18} aria-hidden="true"/> Keine offenen Produkte.
        </p>
      )}
      {remaining > 0 && (
        <p className="dashboard-shopping-remaining">
          {remaining === 1 ? '1 weiteres Produkt' : `${remaining} weitere Produkte`}
        </p>
      )}
      <Button variant="secondary" className="dashboard-shopping-link"
        disabled={navigationDisabled} onClick={() => onNavigate('shopping')}>
        Einkaufsliste öffnen <ArrowUpRight size={16} aria-hidden="true"/>
      </Button>
    </section>
  );
}
