import { useEffect, useRef } from 'react';

// Native modal semantics contain keyboard focus and make the page inert.
// The open attribute fallback is only for DOM environments without showModal.
export function ModalSurface({ children, labelledBy, onClose, closeDisabled = false, getReturnFocus, className = '', style }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = getReturnFocus?.() ?? document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector('[data-modal-initial-focus]')?.focus();
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
      // The opener can be disabled while the dialog is mounted.
      queueMicrotask(() => {
        if (previous?.isConnected && !document.querySelector('dialog[open]')) previous.focus();
      });
    };
  // Mount/unmount only: changes in the draft must not reopen the modal.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <dialog ref={ref} className={`card modal-surface ${className}`} aria-labelledby={labelledBy}
    aria-modal="true" style={style} onCancel={event => {
      event.preventDefault();
      if (!closeDisabled) onClose();
    }}>{children}</dialog>;
}
