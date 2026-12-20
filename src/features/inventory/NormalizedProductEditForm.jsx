import { EditForm } from '../../components/ui/EditForm.jsx';
import { stockPackageFormValues } from './stockPackageForm.js';

export function NormalizedProductEditForm({ product, fields, onSave, onCancel }) {
  const editable = fields.filter(([key]) =>
    ['name', 'closed', 'opened', 'min', 'expiry', 'notes'].includes(key) ||
    (key === 'remainingPercent' && product.packSize != null)
  );
  return <EditForm fields={editable} initial={{ ...product, ...stockPackageFormValues(product) }}
    onSave={onSave} onCancel={onCancel}
    extra={<p className="muted">Der Produktname gilt an allen Lagerorten. Lagerort und Packungsgröße bleiben hier unverändert.</p>}/>;
}
