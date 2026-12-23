// Pointer capture keeps a drag active even when the source leaves the viewport.
// A normal click is not a drag; only a deliberate movement starts the gesture.
export function beginFreezerPointerDrag(event, { onStart, onTarget, onFinish }) {
  if (event.button !== 0 || event.isPrimary === false) return null;
  const element = event.currentTarget;
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  const { pointerId, clientX: startX, clientY: startY } = event;
  let x = startX;
  let y = startY;
  let active = false;
  let ended = false;
  let frame = null;
  let preview = null;

  function showPreview() {
    preview = doc.createElement('div');
    preview.setAttribute('aria-hidden', 'true');
    preview.textContent = element.getAttribute('title') || element.textContent;
    Object.assign(preview.style, {
      position: 'fixed', pointerEvents: 'none', zIndex: '10000', maxWidth: '180px',
      padding: '6px 10px', borderRadius: '8px', background: 'var(--color-primary)', color: 'var(--color-on-primary)',
      fontSize: '12px', boxShadow: '0 3px 12px #0003'
    });
    doc.body.append(preview);
  }
  function movePreview() {
    if (!preview) return;
    preview.style.left = `${Math.max(0, Math.min(x + 12, view.innerWidth - preview.offsetWidth - 4))}px`;
    preview.style.top = `${Math.max(0, Math.min(y + 12, view.innerHeight - preview.offsetHeight - 4))}px`;
  }
  function destination() {
    return doc.elementFromPoint?.(x, y)?.closest('[data-freezer-drop-box]')?.dataset.freezerDropBox ?? null;
  }
  function scrollFrame() {
    frame = null;
    if (!active || ended) return;
    const edge = 64;
    const speed = y < edge ? -Math.ceil((edge - y) / 4)
      : y > view.innerHeight - edge ? Math.ceil((y - view.innerHeight + edge) / 4) : 0;
    if (speed) {
      view.scrollBy(0, speed);
      onTarget(destination());
      frame = view.requestAnimationFrame(scrollFrame);
    }
  }
  function move(next) {
    if (next.pointerId !== pointerId || ended) return;
    x = next.clientX;
    y = next.clientY;
    if (!active && Math.hypot(x - startX, y - startY) < 6) return;
    if (!active) {
      active = true;
      onStart();
      showPreview();
    }
    movePreview();
    next.preventDefault();
    onTarget(destination());
    if (frame === null) frame = view.requestAnimationFrame(scrollFrame);
  }
  function cleanup() {
    if (ended) return;
    ended = true;
    doc.removeEventListener('pointermove', move, true);
    doc.removeEventListener('pointerup', finish, true);
    doc.removeEventListener('pointercancel', cancelPointer, true);
    doc.removeEventListener('keydown', keydown, true);
    element.removeEventListener('lostpointercapture', cancelPointer);
    view.removeEventListener('blur', cancel);
    if (frame !== null) view.cancelAnimationFrame(frame);
    preview?.remove();
    if (element.hasPointerCapture?.(pointerId)) element.releasePointerCapture(pointerId);
    if (active) onTarget(null);
  }
  function finish(next) {
    if (next.pointerId !== pointerId || ended) return;
    x = next.clientX;
    y = next.clientY;
    const boxId = active ? destination() : null;
    if (active) next.preventDefault();
    cleanup();
    onFinish(boxId);
  }
  function cancel() {
    if (ended) return;
    cleanup();
    onFinish(null);
  }
  function cancelPointer(next) {
    if (next.pointerId === pointerId) cancel();
  }
  function keydown(next) {
    if (next.key === 'Escape') cancel();
  }

  doc.addEventListener('pointermove', move, { capture: true, passive: false });
  doc.addEventListener('pointerup', finish, true);
  doc.addEventListener('pointercancel', cancelPointer, true);
  doc.addEventListener('keydown', keydown, true);
  element.addEventListener('lostpointercapture', cancelPointer);
  view.addEventListener('blur', cancel);
  // Synthetic test events and older browsers may not offer pointer capture.
  try { element.setPointerCapture?.(pointerId); } catch { /* document listeners remain active */ }
  return cancel;
}
