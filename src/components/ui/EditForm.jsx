import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { Button } from './Button.jsx';
import { FormField } from './FormField.jsx';
import { LocationSelect } from './LocationSelect.jsx';

export function EditForm({ fields, initial, onSave, onCancel, extra, busy, renderField, renderExtra, t: translator }) {
  const { t } = useAppLocale(translator);
  const [f, setF] = useState(() =>
    Object.fromEntries(fields.map(([k]) => [k, initial[k] ?? '']))
  );
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  return (
    <form
      className="form-card card"
      onSubmit={e => { e.preventDefault(); if (!busy) onSave(f); }}
    >
      <h2><Pencil size={18}/> {t('shared.form.edit')}</h2>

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
                {[...new Set([f[k], ...opts])].map(o => (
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

      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <Button type="submit" pending={busy}>
          <Check size={16}/> {t(busy ? 'common.actions.saving' : 'common.actions.save')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          <X size={16}/> {t('common.actions.cancel')}
        </Button>
      </div>
    </form>
  );
}
