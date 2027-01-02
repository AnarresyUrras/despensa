import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OutboxReview } from '../../src/features/sync/OutboxReview.jsx';
import { i18n } from '../../src/i18n/index.js';

const record = status => ({ operationId: 'fictional-operation', sequence: 1,
  status, payload: { rpc: 'fictional_rpc', request: { name: 'Fictional beans' } } });

test.each([
  ['de', 'Jetzt synchronisieren', 'Lokal gespeichert'],
  ['es', 'Sincronizar ahora', 'Guardado localmente'],
  ['en', 'Sync now', 'Saved locally']
])('localizes a pending operation and its retry in %s', async (locale, retryLabel, state) => {
  const retry = vi.fn();
  render(<OutboxReview t={i18n.forLocale(locale).t} read={async () => [record('pending')]}
    retry={retry} discard={vi.fn()} version={1} disabled={false}/>);
  const panel = await screen.findByRole('region', { name: i18n.forLocale(locale).t('sync.review.heading') });
  expect(within(panel).getByText(state)).toBeTruthy();
  expect(panel.textContent).not.toContain('Fictional beans');
  expect(panel.querySelector('pre')).toBeNull();
  fireEvent.click(within(panel).getByRole('button', { name: retryLabel }));
  expect(retry).toHaveBeenCalledOnce();
});

test('announces a queue read failure and clears it when a later read succeeds', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('fictional storage error'))
    .mockResolvedValueOnce([record('pending')]);
  const { rerender } = render(<OutboxReview read={read} retry={vi.fn()} discard={vi.fn()} version={1}/>);
  expect((await screen.findByRole('alert')).textContent).toBe('Lokale Warteschlange konnte nicht gelesen werden.');
  rerender(<OutboxReview read={read} retry={vi.fn()} discard={vi.fn()} version={2}/>);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByText('Lokal gespeichert')).toBeTruthy();
});

test('retries a failed local inspection without dispatching or discarding operations', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('fictional storage error')).mockResolvedValueOnce([record('pending')]);
  const retry = vi.fn(), discard = vi.fn();
  render(<OutboxReview t={i18n.forLocale('es').t} read={read} retry={retry} discard={discard} version={1}/>);
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Volver a leer la cola' }));
  expect(await screen.findByText('Guardado localmente')).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(2);
  expect(retry).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});

test('requires a localized confirmation before discarding a conflicted operation', async () => {
  const discard = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    const conflicted = { ...record('conflict'), revision: 1, attempts: 1,
      failure: { kind: 'conflict' }, receipt: null };
    render(<OutboxReview t={i18n.forLocale('es').t} read={async () => [conflicted]}
      retry={vi.fn()} discard={discard} version={1}/>);
    const action = await screen.findByRole('button', { name: 'Descartar el conflicto y las entradas pendientes' });
    expect(screen.getByRole('alert').textContent).toBe('Conflicto de sincronización');
    fireEvent.click(action);
    expect(confirm.mock.calls[0][0]).toContain('¿Descartar 1 operaciones locales?');
    expect(discard).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(action);
    expect(discard).toHaveBeenCalledOnce();
  } finally {
    confirm.mockRestore();
  }
});

test('shows only a quarantined count, without exposing, retrying or discarding old operations', async () => {
  const retry = vi.fn(), discard = vi.fn();
  render(<OutboxReview t={i18n.forLocale('en').t} read={async () => []} readQuarantined={async () => 2} retry={retry} discard={discard} version={1}/>);
  const region = await screen.findByRole('region', { name: 'Synchronization' });
  expect(region.textContent).toContain('2 local actions from a previous or unidentified membership');
  expect(within(region).queryByRole('button')).toBeNull();
  expect(retry).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});

const manualConflict = (code, extra = {}) => ({
  ...record('conflict'), revision: 2, attempts: 1,
  payload: { rpc: 'create_normalized_manual_stock', request: { name: 'Fictional pepper' } },
  receipt: null, failure: { kind: 'conflict', code }, ...extra
});

test.each([
  ['de', 'MANUAL_STOCK_DUPLICATE', /demselben Namen oder Barcode/],
  ['es', 'MANUAL_STOCK_DUPLICATE', /mismo nombre o código de barras/],
  ['en', 'MANUAL_STOCK_DUPLICATE', /same name or barcode/],
  ['de', 'MANUAL_STOCK_LOCATION_CHANGED', /gewählte Lagerort/],
  ['es', 'MANUAL_STOCK_LOCATION_CHANGED', /ubicación seleccionada/],
  ['en', 'MANUAL_STOCK_LOCATION_CHANGED', /selected location/],
  ['de', 'MANUAL_STOCK_FREEZER_BOX_CHANGED', /gewählte Fach/],
  ['es', 'MANUAL_STOCK_FREEZER_BOX_CHANGED', /compartimento seleccionado/],
  ['en', 'MANUAL_STOCK_FREEZER_BOX_CHANGED', /selected compartment/],
  ['de', 'MANUAL_STOCK_FREEZER_AMBIGUOUS', /nicht eindeutig/],
  ['es', 'MANUAL_STOCK_FREEZER_AMBIGUOUS', /ubicación inequívoca/],
  ['en', 'MANUAL_STOCK_FREEZER_AMBIGUOUS', /freezer location is ambiguous/]
])('shows a useful, localized %s reason and keeps explicit resolution for %s', async (locale, code, message) => {
  const t = i18n.forLocale(locale).t;
  const retry = vi.fn(), discard = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    render(<OutboxReview t={t} read={async () => [manualConflict(code)]}
      retry={retry} discard={discard} version={1}/>);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText(t('sync.review.conflict'))).toBeNull();
    expect(screen.queryByRole('button', { name: t('sync.review.retry') })).toBeNull();
    expect(screen.queryByText(code)).toBeNull();
    expect(discard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('sync.review.discardConflict') }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
  } finally { confirm.mockRestore(); }
});

test.each([
  manualConflict('CONFLICT'), // old queue record
  manualConflict('MANUAL_STOCK_DUPLICATE', { revision: 4, attempts: 2 }),
  manualConflict('MANUAL_STOCK_DUPLICATE', { payload: { rpc: 'fictional_rpc', request: {} } }),
  manualConflict('private conflicting record')
])('keeps generic messaging for old, uncertain or unrelated records', async conflicted => {
  const t = i18n.forLocale('en').t;
  render(<OutboxReview t={t} read={async () => [conflicted]} retry={vi.fn()} discard={vi.fn()} version={1}/>);
  expect(await screen.findByText(t('sync.review.conflict'))).toBeTruthy();
  expect(screen.queryByText(/same name or barcode/)).toBeNull();
  expect(screen.queryByText('private conflicting record')).toBeNull();
});

const recipeRecord=(code='RECIPE_CHANGED',extra={})=>({
  ...record('conflict'),revision:2,attempts:1,receipt:null,failure:{kind:'conflict',code},
  payload:{rpc:'mutate_normalized_recipe',request:{p_payload:{
    id:'fixture-recipe',expected:{id:'fixture-recipe',name:'Fixture soup',recipeIngredients:[{name:'Onion',qty:150,unit:'g'}]},
    changes:{recipeIngredients:[{name:'Onion',qty:1,unit:'Stk'}]}
  }}},...extra
});

test.each([
  ['de','Rezept bearbeiten: Fixture soup',/Rezept auf dem Server hat sich seit dem Öffnen geändert/],
  ['es','Editar receta: Fixture soup',/receta del servidor ha cambiado desde que la abriste/],
  ['en','Edit recipe: Fixture soup',/recipe on the server has changed since you opened it/]
])('gives a specific reason and named action in %s without raw JSON',async(locale,title,reason)=>{
  const t=i18n.forLocale(locale).t,discard=vi.fn(),retry=vi.fn();
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  try{
    render(<OutboxReview read={async()=>[recipeRecord()]} t={t} retry={retry} discard={discard} panelId="sync-recovery-panel" version={1}/>);
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.getByRole('region').id).toBe('sync-recovery-panel');
    expect(screen.queryByText('mutate_normalized_recipe')).toBeNull();
    expect(screen.queryByText('RECIPE_CHANGED')).toBeNull();
    expect(document.querySelector('pre')).toBeNull();
    expect(screen.queryByRole('button',{name:t('sync.review.retry')})).toBeNull();
    expect(screen.getByRole('button',{name:t('sync.review.copyRecipeDraft')})).toBeTruthy();
    const action=screen.getByRole('button',{name:t('sync.review.discardRecipeLocal')});
    fireEvent.click(action);
    expect(discard).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(action);
    expect(discard).toHaveBeenCalledExactlyOnceWith([{operationId:'fictional-operation',revision:2}]);
    expect(retry).not.toHaveBeenCalled();
  }finally{confirm.mockRestore();}
});

test('old unknown reason is truthful; later/gateway ambiguous conflict has no retry or discard',async()=>{
  const t=i18n.forLocale('es').t,discard=vi.fn(),retry=vi.fn();
  const {rerender}=render(<OutboxReview read={async()=>[recipeRecord('CONFLICT')]} t={t} retry={retry} discard={discard} version={1}/>);
  expect(await screen.findByText(/No se guardó el motivo concreto/)).toBeTruthy();
  rerender(<OutboxReview read={async()=>[recipeRecord('RECIPE_UNCERTAIN_CONFLICT',{revision:4,attempts:2})]} t={t} retry={retry} discard={discard} version={2}/>);
  expect(await screen.findByText(/No se ha podido confirmar un envío anterior/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:t('sync.review.discardRecipeLocal')})).toBeNull();
  expect(screen.queryByRole('button',{name:t('sync.review.retry')})).toBeNull();
  expect(discard).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
});

test('multiple pending operations are preserved unless the full reviewed set is explicitly confirmed',async()=>{
  const t=i18n.forLocale('es').t,discard=vi.fn(),retry=vi.fn();
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  const tail={...record('pending'),operationId:'other-operation',sequence:2,revision:0,attempts:0,receipt:null};
  try{
    render(<OutboxReview read={async()=>[tail,recipeRecord('RECIPE_SHOPPING_RECALCULATE')]} t={t} retry={retry} discard={discard} version={1}/>);
    expect(await screen.findByText(/Esta receta tiene elementos vinculados/)).toBeTruthy();
    expect(screen.getByText(/Operaciones pendientes después de esta: 1/)).toBeTruthy();
    expect(screen.queryByRole('button',{name:t('sync.review.discardRecipeLocal')})).toBeNull();
    expect(discard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(t('sync.review.inspect')));
    const action=screen.getByRole('button',{name:'Descartar las 2 operaciones locales'});
    expect(screen.getByText(/incluidas las posteriores/)).toBeTruthy();
    fireEvent.click(action);
    expect(discard).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(action);
    expect(discard).toHaveBeenCalledExactlyOnceWith([{operationId:'fictional-operation',revision:2},{operationId:'other-operation',revision:0}]);
    expect(retry).not.toHaveBeenCalled();
  }finally{confirm.mockRestore();}
});

test('copies readable local ingredient edits and only reveals exact local payload through explicit technical details',async()=>{
  const t=i18n.forLocale('en').t,copy=vi.fn().mockResolvedValue(undefined);
  const prior=Object.getOwnPropertyDescriptor(navigator,'clipboard');
  Object.defineProperty(navigator,'clipboard',{value:{writeText:copy},configurable:true});
  try{
    render(<OutboxReview read={async()=>[recipeRecord()]} t={t} retry={vi.fn()} discard={vi.fn()} version={1}/>);
    fireEvent.click(await screen.findByRole('button',{name:'Copy my recipe changes'}));
    expect(await screen.findByText('Recipe changes copied.')).toBeTruthy();
    expect(copy).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('1 Stk Onion'));
    expect(copy.mock.calls[0][0]).not.toContain('150 g Onion');
    expect(document.querySelector('pre')).toBeNull();
    fireEvent.click(screen.getByText(t('sync.review.inspect')));
    const tech=screen.getByText(t('sync.review.technicalDetails')).parentElement;
    tech.open=true;
    fireEvent(tech,new Event('toggle',{bubbles:false}));
    expect(await screen.findByText(/"fixture-recipe"/)).toBeTruthy();
  }finally{
    if(prior)Object.defineProperty(navigator,'clipboard',prior);
    else delete navigator.clipboard;
  }
});
