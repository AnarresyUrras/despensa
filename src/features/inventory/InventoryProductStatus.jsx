import { AlertTriangle, CalendarDays } from 'lucide-react';
import { getInventoryProductStatus } from './inventoryPresentation.js';
import { fmtDate } from '../../utils/dates.js';

export function InventoryProductStatus({ product }) {
  const { expiry, total, low } = getInventoryProductStatus(product);

  if (!product.expiry && !low) return null;

  const expiryTone = expiry?.kind === 'bad' ? 'danger' : expiry?.kind === 'warn' ? 'warning' : 'neutral';

  return (
    <div className="inventory-product-status">
      {product.expiry && (
        <span className={`inventory-product-badge inventory-product-badge--${expiryTone}`}>
          <CalendarDays size={14} aria-hidden="true"/>
          <span>
            MHD {fmtDate(product.expiry)}{expiry ? ` · ${expiry.text}` : ''}
          </span>
        </span>
      )}
      {low && (
        <span className="inventory-product-badge inventory-product-badge--warning">
          <AlertTriangle size={14} aria-hidden="true"/>
          <span>Unter Mindestbestand: {total} / {product.min}</span>
        </span>
      )}
    </div>
  );
}
