import { Camera, ReceiptText } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';

// Capture, review and confirmation remain owned by the existing receipt workflow.
export function ShoppingReceiptEntry({ disabled, onScanReceipt }) {
  return (
    <section className="shopping-receipt-entry" aria-label="Einkauf erfassen">
      <div className="shopping-receipt-intro">
        <span className="shopping-receipt-icon"><ReceiptText size={22} aria-hidden="true"/></span>
        <div>
          <h2>Einkauf erfassen</h2>
          <p>Erfasse deinen Einkauf entweder manuell oder per Kassenbon, nicht auf beiden Wegen.</p>
        </div>
      </div>
      <Button variant="secondary" className="shopping-receipt-button" disabled={disabled} onClick={onScanReceipt}>
        <Camera size={18} aria-hidden="true"/> Kassenbon scannen
      </Button>
    </section>
  );
}
