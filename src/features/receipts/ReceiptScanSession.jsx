import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { ReceiptCapture } from './ReceiptCapture.jsx';
import { ReceiptPreparation } from './ReceiptPreparation.jsx';

export function ReceiptScanSession({ onClose, catalog = [], locations = [], purchases = [], purchaseData, onConfirm, canConfirm, pending, busy, message, onRetry, syncControls, onNormalizedPurchase, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const [photo, setPhoto] = useState(null);

  if (photo === null) {
    return <ReceiptCapture t={t} onComplete={setPhoto} onClose={onClose} />;
  }

  // Keep the original File available for recognition and later sharing.
  return <ReceiptPreparation t={t} formats={formats}
    photo={photo} catalog={catalog} locations={locations} purchases={purchases} purchaseData={purchaseData}
    onNormalizedPurchase={onNormalizedPurchase} onConfirm={onConfirm} canConfirm={canConfirm} pending={pending} busy={busy}
    message={message} onRetry={onRetry} syncControls={syncControls}
    onRetake={() => setPhoto(null)} onClose={onClose}
  />;
}
