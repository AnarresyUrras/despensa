// Prompt-based controls follow the existing app's portion-entry convention.
// A cancelled prompt never creates an operation. The service validates all payloads.
function collect(fields) {
  const values = {};
  for (const [key, label, initial, number] of fields) {
    const value = globalThis.prompt(label, String(initial ?? ''));
    if (value === null) return null;
    values[key] = number ? (value.trim() === '' ? -1 : Number(value)) : value.trim();
  }
  return values;
}
const count = (key, label, initial = 1) => [key, label, initial, true];
const field = (key, label, initial = '') => [key, label, initial, false];
const cents = text => /^\d+(?:[,.]\d{1,2})?$/.test(text) ? Number(text.replace(',', '.').split('.')[0]) * 100 + Number((text.replace(',', '.').split('.')[1] ?? '').padEnd(2, '0')) : -1;
function Button({ children, disabled, onClick }) {
  return <button type="button" className="secondary" disabled={disabled} onClick={onClick}>{children}</button>;
}
export function StockBatchControls({ product, batch, editable, send }) {
  function quantity(action, which) {
    const values = collect([count('quantity', 'Anzahl')]);
    if (values) send({ type: 'stock', payload: { action, productId: product.id, batchId: batch?.id ?? null, which, ...values } });
  }
  function receive() {
    const values = collect([count('closed', 'Geschlossene Packungen'), count('opened', 'Geöffnete Packungen', 0), field('expiry', 'MHD (JJJJ-MM-TT, optional)'), field('location', 'Lagerort')]);
    if (values) send({ type: 'stock', payload: { action: 'receive', productId: product.id, ...values, expiry: values.expiry || null, location: values.location || null, notes: '' } });
  }
  function move() {
    const values = collect([count('closed', 'Geschlossene Packungen verschieben', batch.closed), count('opened', 'Geöffnete Packungen verschieben', batch.opened), field('location', 'Neuer Lagerort', batch.location)]);
    if (values) send({ type: 'stock', payload: { action: 'move', productId: product.id, batchId: batch.id, ...values } });
  }
  return <div>
    {!batch && <Button disabled={!editable} onClick={receive}>Charge hinzufügen</Button>}
    <Button disabled={!editable || !!batch?.expired || batch?.closed === 0} onClick={() => quantity('open', 'closed')}>Öffnen</Button>
    <Button disabled={!editable || !!batch?.expired || batch?.closed === 0} onClick={() => quantity('consume', 'closed')}>Geschlossen verbrauchen</Button>
    <Button disabled={!editable || !!batch?.expired || batch?.opened === 0} onClick={() => quantity('consume', 'opened')}>Geöffnet verbrauchen</Button>
    {batch && <Button disabled={!editable || batch.closed + batch.opened === 0} onClick={move}>Charge verschieben</Button>}
  </div>;
}
export function CookingControl({ recipe, cookId = null, day, editable, send }) {
  function cook() {
    const values = collect([count('medium', 'M-Portionen einfrieren', 0), count('small', 'S-Portionen einfrieren', 0), field('preparedOn', 'Zubereitet am (JJJJ-MM-TT)', day), field('location', 'Lagerort'), field('box', 'Box')]);
    if (!values) return;
    const frozenOn = values.medium + values.small > 0 ? globalThis.prompt('Eingefroren am (JJJJ-MM-TT)', day) : '';
    if (frozenOn === null) return;
    send({ type: 'cook', payload: { recipeId: recipe.id, cookId, ...values, frozenOn: frozenOn.trim() || null } });
  }
  return <Button disabled={!editable} onClick={cook}>Kochen</Button>;
}
export function CookedBatchControls({ recipe, batch, editable, send, day }) {
  function consume(size) {
    const values = collect([count('quantity', 'Portionen entnehmen')]);
    if (values) send({ type: 'freezer', payload: { action: 'consume', recipeId: recipe.id, batchId: batch?.id ?? null, size, ...values } });
  }
  function move() {
    const values = collect([count('medium', 'M-Portionen verschieben', batch.medium), count('small', 'S-Portionen verschieben', batch.small), field('location', 'Neuer Lagerort', batch.location), field('box', 'Box', batch.box)]);
    if (values) send({ type: 'freezer', payload: { action: 'move', recipeId: recipe.id, batchId: batch.id, ...values } });
  }
  function reserve() {
    const values = collect([field('date', 'Datum (JJJJ-MM-TT)', day), count('medium', 'M-Portionen reservieren'), count('small', 'S-Portionen reservieren', 0)]);
    if (values) send({ type: 'plan', payload: { action: 'save', recipeId: recipe.id, ...values } });
  }
  return <div>
    {!batch && <><CookingControl recipe={recipe} day={day} editable={editable} send={send}/><Button disabled={!editable} onClick={reserve}>Reservieren / Plan ändern</Button></>}
    <Button disabled={!editable || batch?.available.medium === 0} onClick={() => consume('M')}>M entnehmen</Button>
    <Button disabled={!editable || batch?.available.small === 0} onClick={() => consume('S')}>S entnehmen</Button>
    {batch && <Button disabled={!editable || batch.medium + batch.small === 0} onClick={move}>Charge verschieben</Button>}
  </div>;
}
export function PlanControls({ plan, day, editable, send }) {
  const submit = action => send({ type: 'plan', payload: { action, date: plan.date } });
  if (plan.done) return null;
  return <div><Button disabled={!editable} onClick={() => submit('cancel')}>Reservierung aufheben</Button>
    <Button disabled={!editable || plan.date >= day} onClick={() => submit('complete')}>Plan abschließen</Button></div>;
}
export function PurchaseControl({ product, requirement = null, editable, send }) {
  function purchase() {
    const values = collect([count('quantity', 'Einkaufsmenge', requirement?.qty ?? 1), field('price', 'Gesamtpreis in Euro'), field('shop', 'Geschäft'), field('expiry', 'MHD (JJJJ-MM-TT, optional)'), field('location', 'Lagerort')]);
    if (!values) return;
    const { price, ...payload } = values;
    send({ type: 'purchase', payload: { productId: product.id, ...payload, expiry: payload.expiry || null, location: payload.location || null, notes: '', totalCents: cents(price), requirementQuantity: requirement?.qty ?? null } });
  }
  return <Button disabled={!editable} onClick={purchase}>Einkauf erfassen</Button>;
}
