import React from 'react';
import { useState } from 'react';
import { Check, Plus, Snowflake, X } from 'lucide-react';
import { badgeStyle } from '../../components/ui/presentation.js';
import { IngredientsEditor } from '../recipes/IngredientsEditor.jsx';

export function CookPicker({ slot, current, meals, stock, fileUrls, onPick, onCreate, onClose, message, saving }) {
  const [mode, setMode] = useState('pick'); // 'pick' | 'new'
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', recipeUrl: '' });
  const [photo, setPhoto] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [ings, setIngs] = useState([]);

  const list = [...meals]
    .filter(m => m.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));

  const submit = async e => {
    e.preventDefault();
    if (!form.name.trim() || busy || saving) return;
    setBusy(true);
    const id = await onCreate({ ...form, photo, pdf, ingredients: ings });
    setBusy(false);
    if (id) {
      setMode('pick');
      setForm({ name: '', recipeUrl: '' });
      setPhoto(null);
      setPdf(null);
      setIngs([]);
      onPick(id);
    }
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12
      }}
    >
      <div
        className="card"
        style={{
          background: '#fff', maxWidth: 560, width: '100%',
          maxHeight: '90vh', overflowY: 'auto', padding: 16
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b style={{ fontSize: 17 }}>Rezept für „Kochen {slot}“</b>
          <button type="button" className="icon-btn" disabled={busy || saving} onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {message && <p className="notice" role="status">{message}</p>}
        <div style={{ display: 'flex', gap: 8, margin: '10px 0' }}>
          <button
            type="button"
            className={mode === 'pick' ? 'primary' : 'secondary'}
            disabled={busy || saving} onClick={() => setMode('pick')}
          >
            Vorhandenes Rezept
          </button>
          <button
            type="button"
            className={mode === 'new' ? 'primary' : 'secondary'}
            disabled={busy || saving} onClick={() => setMode('new')}
          >
            <Plus size={15}/> Neues Rezept
          </button>
        </div>

        {mode === 'pick' && (
          <>
            <input
              placeholder="Rezept suchen…"
              value={q}
              onChange={e => setQ(e.target.value)}
              style={{ marginBottom: 8 }}
            />

            {!list.length && <p className="muted">Keine Rezepte gefunden.</p>}

            {list.map(m => {
              const url = fileUrls[m.photoPath];
              const n = (m.ingredients || []).length;
              const on = current?.mealId === m.id;
              return (
                <button
                  type="button"
                  key={m.id}
                  disabled={busy || saving} onClick={() => onPick(m.id)}
                  style={{
                    display: 'flex', gap: 10, alignItems: 'center', width: '100%',
                    textAlign: 'left', padding: 8, marginBottom: 6, borderRadius: 10,
                    cursor: 'pointer', color: 'inherit',
                    border: on ? '2px solid #2f6f4f' : '1px solid #dfe2d8',
                    background: on ? '#eef6f0' : '#fff'
                  }}
                >
                  {url
                    ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }}/>
                    : <Snowflake size={26}/>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{m.name}</b>
                    <small style={{ display: 'block' }}>
                      {m.category ? m.category + ' · ' : ''}
                      {m.portions > 0 ? `${m.portions} Portionen im Gefrierschrank` : 'nicht im Gefrierschrank'}
                    </small>
                  </div>
                  <span style={badgeStyle(n ? 'info' : 'warn')}>
                    {n ? `${n} Zutaten` : 'keine Zutaten'}
                  </span>
                </button>
              );
            })}
          </>
        )}

        {mode === 'new' && (
          <form onSubmit={submit}>
            <fieldset disabled={busy || saving} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="form-grid">
              <label>
                Name des Rezepts
                <input
                  required
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  placeholder="z. B. Linseneintopf"
                />
              </label>

              <label>
                Rezept-Link (optional)
                <input
                  value={form.recipeUrl}
                  onChange={e => setForm({ ...form, recipeUrl: e.target.value })}
                  placeholder="z. B. chefkoch.de/…"
                />
              </label>

              <label>
                Foto (optional)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={e => setPhoto(e.target.files?.[0] || null)}
                />
              </label>

              <label>
                PDF (optional)
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={e => setPdf(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <IngredientsEditor stock={stock} value={ings} onChange={setIngs}/>

            <button className="primary" disabled={busy}>
              <Check size={16}/> {busy ? 'Speichern…' : 'Rezept speichern und wählen'}
            </button>
            </fieldset>
          </form>
        )}
      </div>
    </div>
  );
}
