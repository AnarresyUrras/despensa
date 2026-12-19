import { useState } from 'react';
import { ReceiptCapture } from './ReceiptCapture.jsx';
import { ReceiptPreparation } from './ReceiptPreparation.jsx';

export function ReceiptScanSession({ onClose, catalog = [], locations = [], purchases = [], purchaseData, onConfirm, canConfirm, pending, busy, message, onRetry, syncControls, onNormalizedPurchase }) {
  const [photo, setPhoto] = useState(null);

  if (photo === null) {
    return <ReceiptCapture onComplete={setPhoto} onClose={onClose} />;
  }

  // Keep the original File available for recognition and later sharing.
  return <ReceiptPreparation
    photo={photo} catalog={catalog} locations={locations} purchases={purchases} purchaseData={purchaseData}
    onNormalizedPurchase={onNormalizedPurchase} onConfirm={onConfirm} canConfirm={canConfirm} pending={pending} busy={busy}
    message={message} onRetry={onRetry} syncControls={syncControls}
    onRetake={() => setPhoto(null)} onClose={onClose}
  />;
}
