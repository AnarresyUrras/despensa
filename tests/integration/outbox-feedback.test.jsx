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
  expect(panel.textContent).toContain('Fictional beans');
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
