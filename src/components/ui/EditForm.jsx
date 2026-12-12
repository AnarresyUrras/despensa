import { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';

export function EditForm({ fields, initial, onSave, onCancel, extra, busy, renderField }) {
  const [f, setF] = useState(() =>
    Object.fromEntries(fields.map(([k]) => [k, initial[k] ?? '']))
  );
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  return (
    <form
      className="form-card card"
      onSubmit={e => { e.preventDefault(); onSave(f); }}
    >
      <h2><Pencil size={18}/> Bearbeiten</h2>

      <div className="form-grid">
        {fields.map(([k, label, type, opts]) => {
          const custom = renderField?.(k, f, setF);
          if (custom !== undefined) return custom;
          return <label key={k}>
            {label}
            {type === 'select' ? (
              <select value={f[k]} onChange={e => set(k, e.target.value)}>
                {[...new Set([f[k], ...opts])].map(o => (
                  <option key={o} value={o}>{o || '–'}</option>
                ))}
              </select>
            ) : type === 'textarea' ? (
              <textarea
                rows={3}
                value={f[k]}
                onChange={e => set(k, e.target.value)}
              />
            ) : (
              <input
                type={type}
                step={type === 'number' ? 'any' : undefined}
                min={type === 'number' ? '0' : undefined}
                value={f[k]}
                onChange={e => set(k, e.target.value)}
              />
            )}
          </label>;
        })}
      </div>

      {extra}

      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button className="primary" disabled={busy}>
          <Check size={16}/> {busy ? 'Speichern…' : 'Speichern'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          <X size={16}/> Abbrechen
        </button>
      </div>
    </form>
  );
}
