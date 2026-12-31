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

test('shows only a quarantined count, without exposing, retrying or discarding old operations', async () => {
  const retry = vi.fn(), discard = vi.fn();
  render(<OutboxReview t={i18n.forLocale('en').t} read={async () => []} readQuarantined={async () => 2} retry={retry} discard={discard} version={1}/>);
  const region = await screen.findByRole('region', { name: 'Synchronization' });
  expect(region.textContent).toContain('2 local actions from a previous or unidentified membership');
  expect(within(region).queryByRole('button')).toBeNull();
  expect(retry).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});
