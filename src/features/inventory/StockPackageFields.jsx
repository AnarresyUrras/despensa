import { useInventoryLocale } from './inventoryLocale.js';
import { FormField } from '../../components/ui/FormField.jsx';

export function StockPackageFields({
  values,
  onChange,
  showRemaining = true
}) {
  const { t } = useInventoryLocale();
  const change = (key, value) => {
    onChange({
      ...values,
      [key]: value
    });
  };

  return (
    <>
      <FormField
        label={t('inventory.form.packSize')}
        type="number"
        min="0"
        step="any"
        inputMode="decimal"
        value={values.packSize ?? ''}
        onChange={event =>
          change('packSize', event.target.value)
        }
      />

      <FormField
        as="select"
        label={t('inventory.form.packUnit')}
        value={values.packUnit ?? ''}
        onChange={event =>
          change('packUnit', event.target.value)
        }
      >
        <option value="">–</option>
        <option value="g">g</option>
        <option value="ml">ml</option>
        <option value="Stk">{t('inventory.form.pieces')}</option>
      </FormField>

      {showRemaining && Number(values.opened) > 0 && (
        <FormField
          label={t('inventory.form.remainingPercent')}
          type="number"
          min="0"
          max="100"
          step="any"
          inputMode="decimal"
          placeholder={t('inventory.form.unknown')}
          hint={t('inventory.form.remainingHint')}
          value={values.remainingPercent ?? ''}
          onChange={event =>
            change('remainingPercent', event.target.value)
          }
        />
      )}
    </>
  );
}
