import { FormField } from '../../components/ui/FormField.jsx';

export function StockPackageFields({
  values,
  onChange,
  showRemaining = true
}) {
  const change = (key, value) => {
    onChange({
      ...values,
      [key]: value
    });
  };

  return (
    <>
      <FormField
        label="Füllmenge"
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
        label="Füllmengeneinheit"
        value={values.packUnit ?? ''}
        onChange={event =>
          change('packUnit', event.target.value)
        }
      >
        <option value="">–</option>
        <option value="g">g</option>
        <option value="ml">ml</option>
        <option value="Stk">Stück</option>
      </FormField>

      {showRemaining && Number(values.opened) > 0 && (
        <FormField
          label="Restmenge (%)"
          type="number"
          min="0"
          max="100"
          step="any"
          inputMode="decimal"
          placeholder="Unbekannt"
          hint="Geschätzter Restinhalt aller geöffneten Packungen. Leer lassen, wenn unbekannt."
          value={values.remainingPercent ?? ''}
          onChange={event =>
            change('remainingPercent', event.target.value)
          }
        />
      )}
    </>
  );
}
