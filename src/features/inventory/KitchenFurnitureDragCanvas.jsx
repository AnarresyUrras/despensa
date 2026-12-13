import { useId, useRef, useState } from 'react';
import { kitchenLabelColor } from './kitchenPresentation.js';
import { kitchenPointerChanges, updateKitchenFurniture } from './kitchenLayoutRules.js';

// Pointer gestures preview a draft; only a valid release updates that draft.
// The numeric editor remains the keyboard and precision alternative.
export function KitchenFurnitureDragCanvas({ layout, wall, categories, disabled, onChange, onError }) {
  const gridId = useId();
  const [preview, setPreview] = useState(null);
  const gesture = useRef(null);

  function point(event, svg) {
    const bounds = svg.getBoundingClientRect();
    if (!(bounds.width > 0 && bounds.height > 0)) return null;
    return { x: (event.clientX - bounds.left) * wall.width / bounds.width,
      y: (event.clientY - bounds.top) * wall.height / bounds.height };
  }

  function start(event, item, mode) {
    if (disabled || gesture.current || event.button !== 0 || event.isPrimary === false) return;
    const svg = event.currentTarget.ownerSVGElement;
    const origin = point(event, svg);
    if (!origin) return;
    event.preventDefault();
    gesture.current = { pointerId: event.pointerId, origin, item, layout, wallId: wall.id, mode };
    svg.setPointerCapture?.(event.pointerId);
    onError('');
    setPreview({ id: item.id, item, valid: true });
  }

  function candidate(event, active) {
    if (disabled || active.layout !== layout || active.wallId !== wall.id) return null;
    const end = point(event, event.currentTarget);
    if (!end) return null;
    const changes = kitchenPointerChanges(active.item, active.mode, end.x - active.origin.x, end.y - active.origin.y);
    try {
      const next = updateKitchenFurniture(layout, wall.id, active.item.id, changes, categories);
      return { next, item: { ...active.item, ...changes }, valid: true };
    } catch (error) {
      return { item: { ...active.item, ...changes }, valid: false, error };
    }
  }

  function move(event) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const result = candidate(event, active);
    if (result) setPreview({ id: active.item.id, item: result.item, valid: result.valid });
  }

  function finish(event, cancelled = false) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    gesture.current = null;
    setPreview(null);
    const svg = event.currentTarget;
    if (svg.hasPointerCapture?.(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    if (cancelled) return;
    const result = candidate(event, active);
    if (!result) return;
    if (result.valid) {
      const { x, y, width, height } = result.item;
      if (x !== active.item.x || y !== active.item.y || width !== active.item.width || height !== active.item.height) {
        onChange(result.next);
      }
    } else onError(result.error);
  }

  return <>
    <p className="muted kitchen-gesture-hint">Möbel ziehen · Ecke mit Pfeil ziehen, um die Größe zu ändern.</p>
    <svg className="kitchen-elevation kitchen-editor-preview kitchen-gesture-canvas"
      style={{ '--kitchen-wall-ratio': wall.width / wall.height }}
      viewBox={`0 0 ${wall.width} ${wall.height}`} preserveAspectRatio="none" role="img" aria-label={`Entwurf ${wall.name}`}
      onPointerMove={move} onPointerUp={finishPointer} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}>
      <defs>
        <pattern id={gridId} width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M 1 0 H 0 V 1" fill="none" stroke="var(--color-divider)" strokeWidth="0.045"/>
        </pattern>
      </defs>
      <rect width={wall.width} height={wall.height} fill="var(--color-canvas)"/>
      <rect width={wall.width} height={wall.height} fill={`url(#${gridId})`}/>
      {wall.furniture.map(item => {
        const active = preview?.id === item.id;
        // Invalid candidates never displace the last valid rectangle.
        const shown = active && preview.valid ? preview.item : item;
        const gripSize = Math.min(1.6, shown.width * 0.46, shown.height * 0.46);
        const gripX = shown.x + shown.width - gripSize - 0.05;
        const gripY = shown.y + shown.height - gripSize - 0.05;
        return <g key={item.id} className="kitchen-gesture-furniture" data-furniture-id={item.id}
          onPointerDown={event => start(event, item, 'move')}>
          <rect x={shown.x + 0.05} y={shown.y + 0.05} width={shown.width - 0.1} height={shown.height - 0.1} rx="0.12"
            fill={item.color} stroke={active ? 'var(--color-primary)' : 'var(--color-control-border)'} strokeWidth={active ? '0.14' : '0.08'}/>
          <text x={shown.x + shown.width / 2} y={shown.y + shown.height / 2} textAnchor="middle" dominantBaseline="middle"
            fontSize={Math.min(0.65, shown.width / Math.max(3, item.name.length) * 1.6)}
            fill={kitchenLabelColor(item.color)}>{item.name}</text>
          <g className="kitchen-resize-grip" data-resize-handle={item.id}
            transform={`translate(${gripX} ${gripY}) scale(${gripSize})`}
            onPointerDown={event => { event.stopPropagation(); start(event, item, 'resize'); }}>
            <rect width="1" height="1" rx="0.12" fill="var(--color-primary)"/>
            <path d="M .22 .22 L .78 .78 M .22 .48 V .22 H .48 M .52 .78 H .78 V .52"
              fill="none" stroke="var(--color-on-primary)" strokeWidth="0.09" strokeLinecap="round" strokeLinejoin="round"/>
          </g>
        </g>;
      })}
      {preview && !preview.valid && preview.item.width > 0 && preview.item.height > 0 &&
        <rect className="kitchen-gesture-invalid" x={preview.item.x} y={preview.item.y} width={preview.item.width} height={preview.item.height}
          fill="none" stroke="var(--color-danger)" strokeWidth="0.15" strokeDasharray="0.3 0.15"/>}
    </svg>
    {preview && <p className="kitchen-gesture-hint" role="status">{preview.valid
      ? `Position ${preview.item.x}, ${preview.item.y} · ${preview.item.width} × ${preview.item.height}`
      : 'Ungültige Position oder Größe – Änderung wird nicht übernommen.'}</p>}
  </>;

  function finishPointer(event) { finish(event); }
  function cancelPointer(event) { finish(event, true); }
}
