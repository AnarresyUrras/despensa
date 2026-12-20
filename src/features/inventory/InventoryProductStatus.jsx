import { inventoryQuantity, useInventoryLocale } from './inventoryLocale.js';
import { AlertTriangle, CalendarDays } from 'lucide-react';
import { getInventoryProductStatus } from './inventoryPresentation.js';

export function InventoryProductStatus({ product }) {
  const { t, formats } = useInventoryLocale();
  const { expiry, total, low } = getInventoryProductStatus(product);

  if (!product.expiry && !low) return null;

  const statusKey = expiry?.days < 0 ? 'inventory.product.expired'
    : expiry?.days === 0 ? 'inventory.product.expiringToday' : 'inventory.product.expiryRemaining';
  const expiryTone = expiry?.kind === 'bad' ? 'danger' : expiry?.kind === 'warn' ? 'warning' : 'neutral';

  return (
    <div className="inventory-product-status">
      {product.expiry && (
        <span className={`inventory-product-badge inventory-product-badge--${expiryTone}`}>
          <CalendarDays size={14} aria-hidden="true"/>
          <span>
            {t('inventory.product.expiryDate', { date: formats.formatDate(product.expiry) })}{expiry ? ' · ' + t(statusKey, { days: inventoryQuantity(formats, Math.abs(expiry.days)) }) : ''}
          </span>
        </span>
      )}
      {low && (
        <span className="inventory-product-badge inventory-product-badge--warning">
          <AlertTriangle size={14} aria-hidden="true"/>
          <span>{t('inventory.product.lowStock', { total: inventoryQuantity(formats, total), minimum: inventoryQuantity(formats, product.min) })}</span>
        </span>
      )}
    </div>
  );
}
