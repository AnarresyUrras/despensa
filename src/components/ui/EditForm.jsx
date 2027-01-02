import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { Button } from './Button.jsx';
import { FormField } from './FormField.jsx';
import { LocationSelect } from './LocationSelect.jsx';

export function EditForm({ fields, initial, onSave, onCancel, extra, busy, renderField, renderExtra, renderActions, t: translator }) {
  const { t, formats } = useAppLocale(translator);
  const [f, setF] = useState(() =>
    Object.fromEntries(fields.map(([k]) => [k, initial[k] ?? '']))
  );
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const pending = busy || submitting;
  const set = (k, v) => { setUnconfirmed(false); setValidationError(''); setF(p => ({ ...p, [k]: v })); };

  async function submit(event) {
    event.preventDefault();
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setUnconfirmed(false);
    setValidationError('');
    try {
      let result = onSave(f);
      if (result && typeof result.then === 'function') {
        setSubmitting(true);
        result = await result;
      }
      if (result === false) setUnconfirmed(true);
      else if (typeof result?.validationError === 'string') setValidationError(result.validationError);
    } catch { setUnconfirmed(true); }
    finally { inFlight.current = false; setSubmitting(false); }
  }

  return (
    <form
      className="form-card card"
      onSubmit={submit}
      aria-busy={pending || undefined}
    >
      <h2><Pencil size={18}/> {t('shared.form.edit')}</h2>

      <fieldset disabled={submitting} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className="form-grid">
        {fields.map(([k, label, type, opts]) => {
          const custom = renderField?.(k, f, setF);
          if (custom !== undefined) return custom;
          const fieldProps = { label, value: f[k], onChange: e => set(k, e.target.value) };
          if (type === 'location') {
            return <FormField key={k} as={LocationSelect} {...fieldProps} locations={opts} t={t}/>;
          }
          if (type === 'select') {
            return (
              <FormField key={k} as="select" {...fieldProps}>
                {(k === 'usualRetailer' ? alphabeticalLabels(new Set([f[k], ...opts]), formats.locale) : [...new Set([f[k], ...opts])]).map(o => (
                  <option key={o} value={o}>{o || '–'}</option>
                ))}
              </FormField>
            );
          }
          if (type === 'textarea') {
            return <FormField key={k} as="textarea" rows={3} {...fieldProps} />;
          }
          return (
            <FormField
              key={k}
              type={type}
              step={type === 'number' ? 'any' : undefined}
              min={type === 'number' ? '0' : undefined}
              {...fieldProps}
            />
          );
        })}
      </div>

      {extra}
      {renderExtra?.(f)}
      </fieldset>

      {validationError && <p className="notice" role="alert">{validationError}</p>}
      {unconfirmed && <p className="notice" role="alert">{t('shared.form.unconfirmed')}</p>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <Button type="submit" pending={pending}>
          <Check size={16}/> {t(pending ? 'common.actions.saving' : 'common.actions.save')}
        </Button>
        <Button variant="secondary" disabled={submitting} onClick={onCancel}>
          <X size={16}/> {t('common.actions.cancel')}
        </Button>
        {renderActions?.({ pending })}
      </div>
    </form>
  );
}
