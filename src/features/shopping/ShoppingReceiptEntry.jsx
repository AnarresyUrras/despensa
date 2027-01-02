import { useId } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { Camera, ReceiptText } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';

// Capture, review and confirmation remain owned by the existing receipt workflow.
export function ShoppingReceiptEntry({ disabled, onScanReceipt, pdfAvailable = false, t: translator }) {
  const { t } = useAppLocale(translator);
  const formatId = useId();
  return (
    <section className="shopping-receipt-entry" aria-label={t('shopping.receipt.heading')}>
      <div className="shopping-receipt-intro">
        <span className="shopping-receipt-icon"><ReceiptText size={22} aria-hidden="true"/></span>
        <div>
          <h2>{t('shopping.receipt.heading')}</h2>
          <p>{t('shopping.receipt.hint')}</p>
        </div>
      </div>
      <div className="shopping-receipt-actions">
        <Button variant="secondary" className="shopping-receipt-button" disabled={disabled} onClick={onScanReceipt} aria-describedby={formatId}>
          <Camera size={18} aria-hidden="true"/> {t('shopping.receipt.scan')}
        </Button>
        <small id={formatId}>{t(pdfAvailable ? 'shopping.receipt.formats' : 'shopping.receipt.photo')}</small>
      </div>
    </section>
  );
}
