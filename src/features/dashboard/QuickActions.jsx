import { Archive, ArrowUpRight, ChefHat, ScanLine } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';

function QuickAction({ label, description, icon: Icon, section, disabled, onClick }) {
  const descriptionId = `dashboard-action-${section}-description`;
  return (
    <Button variant="outline" className="dashboard-quick-action" data-action={section}
      aria-label={label} aria-describedby={descriptionId} disabled={disabled} onClick={onClick}>
      <span className="dashboard-quick-icon" aria-hidden="true"><Icon size={22}/></span>
      <span className="dashboard-quick-copy">
        <span className="dashboard-quick-label">{label}</span>
        <small id={descriptionId}>{description}</small>
      </span>
      <ArrowUpRight size={16} className="dashboard-quick-arrow" aria-hidden="true"/>
    </Button>
  );
}

export function QuickActions({ disabled, receiptDisabled, cookingFull, onScanReceipt, onAddStock, onCook }) {
  return (
    <section className="dashboard-quick-actions" aria-labelledby="dashboard-quick-heading">
      <h2 id="dashboard-quick-heading">Schnellaktionen</h2>
      <div className="dashboard-quick-grid">
        <QuickAction label="Kassenbon scannen" description="Einkauf erfassen" icon={ScanLine}
          section="receipt" disabled={disabled || receiptDisabled} onClick={onScanReceipt}/>
        <QuickAction label="Einlagern" description="Produkt zum Vorrat hinzufügen" icon={Archive}
          section="pantry" disabled={disabled} onClick={onAddStock}/>
        <QuickAction label="Kochen" description={cookingFull ? 'Wochenplan ansehen' : 'Rezept für diese Woche wählen'}
          icon={ChefHat} section="cooking" disabled={disabled} onClick={onCook}/>
      </div>
    </section>
  );
}
