import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { ModalSurface } from '../../src/components/ui/ModalSurface.jsx';

test('modal gives focus to a named control and blocks Escape during a pending save', () => {
  const close = vi.fn();
  const view = pending => <ModalSurface labelledBy="test-title" onClose={close} closeDisabled={pending}>
    <h2 id="test-title">Fictional modal</h2>
    <button data-modal-initial-focus>Close</button>
  </ModalSurface>;
  const rendered = render(view(true));
  const dialog = screen.getByRole('dialog', { name: 'Fictional modal' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  const cancel = () => fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(cancel()).toBe(false);
  expect(close).not.toHaveBeenCalled();
  rendered.rerender(view(false));
  expect(cancel()).toBe(false);
  expect(close).toHaveBeenCalledOnce();
});
