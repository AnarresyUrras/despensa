import { useState } from 'react';
import { STOCK_UNITS } from '../../constants/units.js';

// Editing the entity never changes any physical batch. Remount an open editor
// when its authoritative entity changes, so stale forms cannot overwrite it.
export function MasterDataEditor({ kind, record = null, products = [], editable, send }) {
  const [form, setForm] = useState(null);
  const [ingredients, setIngredients] = useState(null);
  const [fileEdits, setFileEdits] = useState({});
  const [error, setError] = useState('');
  const product = kind === 'product';
  const title = product ? 'Produkt' : 'Rezept';
  function open() {
    setError('');
    setIngredients(null);
    setFileEdits({});
    setForm(product
      ? { name: record?.name ?? '', unit: record?.unit ?? STOCK_UNITS[0], min: String(record?.min ?? 0), ean: record?.ean ?? '' }
      : { name: record?.name ?? '', category: record?.category ?? '', recipeText: record?.recipeText ?? '', recipeUrl: record?.recipeUrl ?? '' });
  }
  function field(key, value) { setForm(previous => ({ ...previous, [key]: value })); }
  function ingredient(index, change) { setIngredients(previous => previous.map((item, i) => i === index ? { ...item, ...change } : item)); }
  async function submit(event) {
    event.preventDefault();
    if (!editable || !form) return;
    const changes = { ...form, name: form.name.trim() };
    if (product) {
      if (!/^\d+$/.test(form.min) || !Number.isSafeInteger(Number(form.min))) { setError('Ungültiger Mindestbestand.'); return; }
      changes.min = Number(form.min);
      if (record) delete changes.unit;
    } else if (ingredients !== null || !record) {
      const entries = ingredients ?? [];
      if (entries.some(item => !/^\d+$/.test(String(item.qty)) || !Number.isSafeInteger(Number(item.qty)) || Number(item.qty) <= 0 || !item.name?.trim())) { setError('Bitte gültige Zutaten und Mengen eingeben.'); return; }
      changes.ingredients = entries.map(item => ({ ...item, name: item.name.trim(), qty: Number(item.qty) }));
    }
    if (!changes.name) { setError('Name fehlt.'); return; }
    if (record) {
      for (const key of Object.keys(changes)) {
        const original = record[key] ?? (key === 'min' ? 0 : key === 'ingredients' ? [] : '');
        if (JSON.stringify(changes[key]) === JSON.stringify(original)) delete changes[key];
      }
      if (!Object.keys(changes).length && !Object.values(fileEdits).some(Boolean)) { setForm(null); return; }
    }
    const command = { type: 'master', payload: { kind, id: record?.id ?? null, changes } };
    if (!product && Object.values(fileEdits).some(Boolean)) command.fileEdits = fileEdits;
    if (await send(command) === false) return;
    setForm(null);
    setIngredients(null);
  }
  if (!form) return <button type="button" className="secondary" disabled={!editable} onClick={open}>{title} {record ? 'bearbeiten' : 'anlegen'}</button>;
  return <form className="form-card" onSubmit={submit}>
    <fieldset disabled={!editable}>
      <legend>{title} {record ? 'bearbeiten' : 'anlegen'}</legend>
      <label>Name <input required value={form.name} onChange={event => field('name', event.target.value)}/></label>
      {product ? <>
        {!record && <label>Einheit <select value={form.unit} onChange={event => field('unit', event.target.value)}>{STOCK_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>}
        <label>Mindestbestand <input type="number" min="0" step="1" required value={form.min} onChange={event => field('min', event.target.value)}/></label>
        <label>Barcode <input value={form.ean} onChange={event => field('ean', event.target.value)}/></label>
      </> : <>
        <label>Kategorie <input value={form.category} onChange={event => field('category', event.target.value)}/></label>
        <label>Anleitung <textarea value={form.recipeText} onChange={event => field('recipeText', event.target.value)}/></label>
        <label>Rezeptfoto <input type="file" accept="image/jpeg,image/png,image/webp" disabled={!!fileEdits.removePhoto} onChange={event => setFileEdits(previous => ({ ...previous, photo: event.target.files?.[0] ?? null }))}/></label>
        {record?.photoPath && <label><input type="checkbox" checked={!!fileEdits.removePhoto} disabled={!!fileEdits.photo} onChange={event => setFileEdits(previous => ({ ...previous, removePhoto: event.target.checked }))}/> Foto entfernen</label>}
        <label>Rezept-PDF <input type="file" accept="application/pdf" disabled={!!fileEdits.removePdf} onChange={event => setFileEdits(previous => ({ ...previous, pdf: event.target.files?.[0] ?? null }))}/></label>
        {record?.pdfPath && <label><input type="checkbox" checked={!!fileEdits.removePdf} disabled={!!fileEdits.pdf} onChange={event => setFileEdits(previous => ({ ...previous, removePdf: event.target.checked }))}/> PDF entfernen</label>}
        <small>Maximal 5 MiB je Datei.</small>
        <label>Rezeptlink <input type="url" value={form.recipeUrl} onChange={event => field('recipeUrl', event.target.value)}/></label>
        {ingredients === null ? <button type="button" className="secondary" onClick={() => setIngredients(structuredClone(record?.ingredients ?? []))}>Zutaten bearbeiten</button> : <>
          {ingredients.map((item, index) => <fieldset key={index}>
            <legend>Zutat {index + 1}</legend>
            <label>Vorratsprodukt <select value={item.productId ?? ''} onChange={event => {
              const selected = products.find(entry => entry.id === event.target.value);
              ingredient(index, selected ? { productId: selected.id, name: selected.name, unit: selected.unit } : { productId: null, unit: null });
            }}><option value="">Freie Zutat</option>{products.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.unit})</option>)}</select></label>
            <label>Zutatenname <input required value={item.name ?? ''} onChange={event => ingredient(index, { name: event.target.value })}/></label>
            <label>Menge <input type="number" min="1" step="1" required value={item.qty ?? ''} onChange={event => ingredient(index, { qty: event.target.value })}/></label>
            <button type="button" className="secondary" onClick={() => setIngredients(previous => previous.filter((_, i) => i !== index))}>Zutat entfernen</button>
          </fieldset>)}
          <button type="button" className="secondary" onClick={() => setIngredients(previous => [...previous, { productId: null, name: '', qty: 1 }])}>Zutat hinzufügen</button>
        </>}
      </>}
      {error && <p role="alert">{error}</p>}
      <button className="primary" type="submit">Speichern</button>
      <button className="secondary" type="button" onClick={() => setForm(null)}>Abbrechen</button>
    </fieldset>
  </form>;
}
