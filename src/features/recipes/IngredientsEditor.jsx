import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { normName } from '../../utils/names.js';
import { parseIngredients } from './ingredientParsing.js';

export function IngredientsEditor({ stock, value, onChange }) {
  const [paste, setPaste] = useState('');
  const set = (i, patch) =>
    onChange(value.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  const importText = () => {
    const list = parseIngredients(paste, stock);
    if (!list.length) return;
    const have = new Set(value.map(v => normName(v.name)));
    onChange([...value, ...list.filter(x => !have.has(normName(x.name)))]);
    setPaste('');
  };

  return (
    <div style={{ margin: '10px 0' }}>
      <b style={{ fontSize: 14 }}>
        Zutaten (Menge in der jeweiligen Vorratseinheit)
      </b>

      {value.map((ing, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, margin: '6px 0', flexWrap: 'wrap' }}>
          <select
            value={ing.stockId}
            onChange={e => {
              const st = stock.find(x => x.id === e.target.value);
              set(i, { stockId: e.target.value, name: st?.name || ing.name });
            }}
          >
            <option value="">Anderes Produkt (nicht im Vorrat)</option>
            {ing.stockId && !stock.some(s => s.id === ing.stockId) && (
              <option value={ing.stockId}>{ing.name} (gelöscht)</option>
            )}
            {stock.map(st => (
              <option key={st.id} value={st.id}>{st.name} ({st.location}, {st.unit})</option>
            ))}
          </select>

          {!ing.stockId && (
            <input
              placeholder="Name der Zutat"
              value={ing.name}
              onChange={e => set(i, { name: e.target.value })}
            />
          )}

          <input
            type="number"
            min="1"
            step="1"
            title="Menge"
            style={{ width: 70 }}
            value={ing.qty}
            onChange={e => set(i, { qty: e.target.value })}
          />

          <button
            type="button"
            className="icon-btn"
            title="Zutat entfernen"
            onClick={() => onChange(value.filter((_, k) => k !== i))}
          >
            <X size={16}/>
          </button>
        </div>
      ))}

      <button
        type="button"
        className="secondary"
        onClick={() => onChange([...value, { stockId: '', name: '', qty: 1 }])}
      >
        <Plus size={15}/> Zutat
      </button>

      <details style={{ marginTop: 8 }}>
        <summary style={{ cursor: 'pointer', fontSize: 14 }}>
          Zutatenliste einfügen (z. B. aus Chefkoch kopiert)
        </summary>
        <textarea
          rows={5}
          placeholder={'200 g Linsen\n2 Zwiebeln\n1 EL Öl'}
          value={paste}
          onChange={e => setPaste(e.target.value)}
          style={{ marginTop: 6 }}
        />
        <button type="button" className="secondary" onClick={importText}>
          Zutaten übernehmen
        </button>
        <small className="muted" style={{ display: 'block' }}>
          Eine Zutat pro Zeile. Mengen werden als 1 Vorratseinheit angesetzt.
          Namen aus dem Vorrat werden automatisch zugeordnet.
          Bitte Mengen und Einheiten danach prüfen.
        </small>
      </details>
    </div>
  );
}
