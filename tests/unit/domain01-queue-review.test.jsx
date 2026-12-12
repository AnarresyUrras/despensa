import { test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DomainQueueReview } from '../../src/features/household/DomainQueueReview.jsx';

const head = { operationId: 'old', revision: 4, status: 'domain_review', payload: { rpc: 'adjust_inventory_quantity', request: { p_delta: -1 } } };
test('archival requires an explicit confirmation and sends the reviewed identity', () => {
  const resolve = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    render(<DomainQueueReview head={head} archived={[]} disabled={false} onResolve={resolve}/>);
    const archive = screen.getByRole('button', { name: 'Alten Vorgang archivieren' });
    fireEvent.click(archive);
    expect(resolve).not.toHaveBeenCalled();
    fireEvent.click(archive);
    expect(resolve).toHaveBeenCalledWith({ operationId: 'old', revision: 4 }, 'archive');
    fireEvent.click(screen.getByRole('button', { name: 'Serverbestätigung prüfen' }));
    expect(resolve).toHaveBeenLastCalledWith({ operationId: 'old', revision: 4 }, 'recheck');
  } finally { confirm.mockRestore(); }
});
test('disabled review cannot send actions and archived requests remain visible', () => {
  const resolve = vi.fn();
  render(<DomainQueueReview head={head} archived={[{ ...head, status: 'completed' }]} disabled onResolve={resolve}/>);
  expect(screen.getByRole('button', { name: 'Alten Vorgang archivieren' }).disabled).toBe(true);
  expect(screen.getByText('Archivierte lokale Vorgänge (1)')).toBeTruthy();
  expect(screen.getByText(/p_delta/)).toBeTruthy();
  expect(resolve).not.toHaveBeenCalled();
});
