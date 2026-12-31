import { useState } from 'react';
import { buildPurchasePackageCorrection, purchasePackageCandidates } from '../../domain/purchasePackageCorrection.js';
import { Button } from '../../components/ui/Button.jsx';
import { catalogPresentation } from './catalogPresentation.js';

export function PurchasePackageCorrection({ product, data, voided, today, busy, onSubmit, onCancel, t, formats, suggestedPackage }) {
  // Retain the exact snapshots that were reviewed, rather than silently updating
  // a selected row if another member edits or voids its purchase.
  const [rows] = useState(() => purchasePackageCandidates(data, voided, product.id, today));
  const [selected, setSelected] = useState({});
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [crossConfirmed, setCrossConfirmed] = useState(false);
  const current = purchasePackageCandidates(data, voided, product.id, today);
  const changed = Object.keys(selected).some(key => {
    const row = rows.find(candidate => candidate.key === key);
    const latest = current.find(candidate => candidate.key === key);
    return !latest || JSON.stringify(latest.purchase) !== JSON.stringify(row?.purchase);
  });
  const request = buildPurchasePackageCorrection(product.id, rows, selected);
  const crossed = Object.entries(selected).some(([key, draft]) => draft.packUnit !== rows.find(row => row.key === key)?.line.packUnit);
  const locked = busy || working;
  const display = catalogPresentation(t, formats);
  const key = name => t('purchasePackageCorrection.' + name);
  const price = (line, packSize, packUnit) => display.unitPrice(line.amountCents / line.packageCount / 100, packSize, packUnit === 'pieces' ? 'Stk' : packUnit);
  const savedSuggestion = suggestedPackage && Number.isFinite(suggestedPackage.packSize) && suggestedPackage.packSize >= 1e-9 &&
    ['g','ml','pieces'].includes(suggestedPackage.packUnit) &&
    (suggestedPackage.packUnit !== 'pieces' || Number.isSafeInteger(suggestedPackage.packSize)) ? suggestedPackage : null;
  function toggle(row, checked) {
    setFailed(false);
    setCrossConfirmed(false);
    setSelected(previous => {
      const next = {...previous};
      if (checked) next[row.key] = { packSize: String(savedSuggestion?.packSize ?? row.line.packSize), packUnit: savedSuggestion?.packUnit ?? row.line.packUnit };
      else delete next[row.key];
      return next;
    });
  }
  function update(row, field, value) {
    setFailed(false);
    setCrossConfirmed(false);
    setSelected(previous => ({ ...previous, [row.key]:{ ...previous[row.key], [field]:value } }));
  }
  async function submit(event) {
    event.preventDefault();
    if (locked || changed || !request || (crossed && !crossConfirmed)) return;
    setWorking(true);
    setFailed(false);
    try {
      if (await onSubmit(request) === false) setFailed(true);
      else onCancel();
    } catch { setFailed(true); }
    finally { setWorking(false); }
  }
  return <form className="card purchase-package-correction" aria-label={key('heading')} onSubmit={submit}>
    <h3>{key('heading')}</h3>
    <p>{key('hint')}</p>
    {suggestedPackage && <p>{key('editorHint')}</p>}
    {!rows.length && <p role="status">{key('empty')}</p>}
    <fieldset disabled={locked}>
      {rows.map(row => {
        const { line,purchase } = row;
        const draft = selected[row.key];
        const quantity = draft && Number(String(draft.packSize).replace(',','.'));
        const newPrice = draft && Number.isFinite(quantity) && quantity > 0 ? price(line,quantity,draft.packUnit) : '–';
        return <section className="purchase-package-correction-row" key={row.key}>
          <label><input type="checkbox" checked={Boolean(draft)} onChange={event => toggle(row,event.target.checked)}/>{formats.formatDate(purchase.date)} · {purchase.store} · {line.description}</label>
          <p>{display.number(line.packageCount)} × {display.number(line.packSize)} {line.packUnit} · {display.eur(line.amountCents/100)} · {price(line,line.packSize,line.packUnit)}</p>
          {draft && <div className="form-grid">
            <label>{key('size')}<input inputMode="decimal" value={draft.packSize} onChange={event => update(row,'packSize',event.target.value)}/></label>
            <label>{key('unit')}<select value={draft.packUnit} onChange={event => update(row,'packUnit',event.target.value)}>
              {['g','ml','pieces'].map(unit => <option key={unit} value={unit}>{unit === 'pieces' ? t('spending.unit.pieces') : unit}</option>)}
            </select></label>
            <p>{key('corrected')} {newPrice}</p>
          </div>}
        </section>;
      })}
      {crossed && <label><input type="checkbox" checked={crossConfirmed} onChange={event => setCrossConfirmed(event.target.checked)}/>{key('cross')}</label>}
    </fieldset>
    {changed && <p role="alert">{key('changed')}</p>}
    {failed && <p role="alert">{key('failed')}</p>}
    <div className="ux07-actions">
      <Button type="submit" disabled={locked || changed || !request || (crossed && !crossConfirmed)}>{key('save')}</Button>
      <Button type="button" variant="outline" onClick={onCancel} disabled={locked}>{t('common.actions.cancel')}</Button>
    </div>
  </form>;
}
