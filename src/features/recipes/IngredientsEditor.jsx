import { ingredientStockOrder } from './ingredientStockOrder.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { normName } from '../../utils/names.js';
import { parseIngredients } from './ingredientParsing.js';

export function IngredientsEditor({ stock, value, onChange, normalized = false, t: translator }) {
  const { t, formats } = useAppLocale(translator);
  const options = [...stock].sort(ingredientStockOrder(formats.locale));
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
        {t('recipes.legacy.heading')}
      </b>

      {value.map((ing, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, margin: '6px 0', flexWrap: 'wrap' }}>
          <select
            value={ing.stockId}
            onChange={e => {
              const st = stock.find(x => x.id === e.target.value);
              set(i, { stockId: e.target.value, name: st?.name || ing.name, ...(normalized ? { productId: st?.productId, productEan: st?.ean, catalogProductId: undefined } : {}) });
            }}
          >
            <option value="">{t('recipes.legacy.otherProduct')}</option>
            {ing.stockId && !stock.some(s => s.id === ing.stockId) && (
              <option value={ing.stockId}>{t('recipes.legacy.deleted', { name: ing.name })}</option>
            )}
            {options.map(st => (
              <option key={st.id} value={st.id}>{t('recipes.legacy.stockOption', { name: st.name, location: st.location || '', unit: st.unit || '' })}</option>
            ))}
          </select>

          {!ing.stockId && (
            <input
              placeholder={t('recipes.legacy.ingredientName')}
              value={ing.name}
              onChange={e => set(i, { name: e.target.value, ...(normalized ? { productId: undefined, productEan: undefined, catalogProductId: undefined } : {}) })}
            />
          )}

          <input
            type="number"
            min="1"
            step="1"
            title={t('recipes.legacy.qty')}
            style={{ width: 70 }}
            value={ing.qty}
            onChange={e => set(i, { qty: e.target.value })}
          />

          <button
            type="button"
            className="icon-btn"
            title={t('recipes.legacy.remove')}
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
        <Plus size={15}/> {t('recipes.cook.ingredient')}
      </button>

      <details style={{ marginTop: 8 }}>
        <summary style={{ cursor: 'pointer', fontSize: 14 }}>
          {t('recipes.legacy.paste')}
        </summary>
        <textarea
          rows={5}
          placeholder={t('recipes.legacy.pasteExample')}
          value={paste}
          onChange={e => setPaste(e.target.value)}
          style={{ marginTop: 6 }}
        />
        <button type="button" className="secondary" onClick={importText}>
          {t('recipes.legacy.accept')}
        </button>
        <small className="muted" style={{ display: 'block' }}>
          {t('recipes.legacy.help')}
        </small>
      </details>
    </div>
  );
}
