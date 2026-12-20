import { useInventoryLocale } from './inventoryLocale.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { stockPackageFormValues } from './stockPackageForm.js';

export function NormalizedProductEditForm({ product, fields, onSave, onCancel }) {
  const { t } = useInventoryLocale();
  const editable = fields.filter(([key]) =>
    ['name', 'closed', 'opened', 'min', 'expiry', 'notes'].includes(key) ||
    (key === 'remainingPercent' && product.packSize != null)
  );
  return <EditForm t={t} fields={editable} initial={{ ...product, ...stockPackageFormValues(product) }}
    onSave={onSave} onCancel={onCancel}
    extra={<p className="muted">{t('inventory.product.normalizedEditHint')}</p>}/>;
}
