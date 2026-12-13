import { KITCHEN_STORAGE_TYPES } from './kitchenLayoutRules.js';
import { kitchenLabelColor } from './kitchenPresentation.js';

// Draw the same elevation in the catalog, editor and read-only view. Details
// are relative to the furniture rectangle, not new collision geometry.
function FurnitureDetails({ type, foreground }) {
  const line = { stroke: foreground, strokeWidth: 1.5, strokeOpacity: 0.55, fill: 'none' };
  const handle = (x1, x2, y) => <line data-furniture-handle="" x1={x1} x2={x2} y1={y} y2={y}
    stroke={foreground} strokeWidth="3" strokeOpacity="0.7" strokeLinecap="round"/>;
  switch (type) {
    case 'upper-cabinet':
    case 'lower-cabinet':
    case 'tall-cabinet':
      return handle(64, 87, 12);
    case 'refrigerator':
      return <>
        <path d="M 3 28 H 97" {...line}/>
        {handle(65, 87, 12)}
        <line data-furniture-handle="" x1="87" x2="87" y1="35" y2="47"
          stroke={foreground} strokeWidth="3" strokeOpacity="0.7" strokeLinecap="round"/>
      </>;
    case 'drawer':
      return <>
        <path d="M 3 28 H 97 M 3 76 H 97" {...line}/>
        {handle(39, 61, 13)}{handle(39, 61, 87)}
      </>;
    case 'shelf':
      return <path d="M 9 10 V 90 M 91 10 V 90 M 9 26 H 91 M 9 76 H 91" {...line}/>;
    case 'oven':
      return <>
        {[20, 40, 60, 80].map(x => <circle key={x} cx={x} cy="12" r="3" fill={foreground} opacity="0.65"/>)}
        <rect x="12" y="25" width="76" height="61" rx="4" {...line}/>
        <path d="M 29 32 H 71" {...line} strokeWidth="2.5" strokeLinecap="round"/>
      </>;
    case 'sink':
      return <>
        <rect x="9" y="13" width="47" height="43" rx="7" {...line}/>
        <path d="M 30 23 V 9 Q 30 4 38 4 Q 46 4 46 12 M 65 20 H 90 M 65 31 H 90 M 65 42 H 90 M 65 53 H 90" {...line} strokeLinecap="round"/>
      </>;
    case 'window':
      return <path d="M 7 8 H 93 V 91 H 7 Z M 50 8 V 53 M 7 53 H 93" {...line}/>;
    case 'hood':
      return <path d="M 38 3 V 42 M 62 3 V 42 M 8 88 H 92" {...line}/>;
    case 'countertop':
      return <path d="M 3 80 H 97" {...line}/>;
    default:
      return null;
  }
}

const lowerLabel = new Set(['sink', 'window', 'hood', 'oven']);
const productCount = count => `${count} ${count === 1 ? 'Produkt' : 'Produkte'}`;

export function KitchenFurnitureDrawing({ item, active = false, showLabel = true }) {
  const { x = 0, y = 0, width, height, color, type, name } = item;
  const foreground = kitchenLabelColor(color);
  const showCount = showLabel && KITCHEN_STORAGE_TYPES.includes(type) && Boolean(item.location) &&
    Array.isArray(item.items) && height >= 2;
  const labelSize = Math.min(0.7, width / Math.max(3, name.length) * 1.5, height * 0.22);
  const countText = showCount ? productCount(item.items.length) : '';
  const countSize = Math.min(0.52, width / Math.max(3, countText.length) * 1.5, height * 0.18);
  const labelY = height * (lowerLabel.has(type) ? 0.72 : showCount ? 0.43 : 0.5);
  const outline = { fill: color, stroke: active ? 'var(--color-primary)' : 'var(--color-control-border)',
    strokeWidth: active ? 2 : 1.3, strokeLinejoin: 'round' };
  return <svg x={x} y={y} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    overflow="hidden" data-furniture-drawing={type} aria-hidden="true" focusable="false">
    {/* Keep the whole rectangle draggable, including the empty corners of a hood. */}
    <rect width={width} height={height} fill="transparent"/>
    <g transform={`scale(${width / 100} ${height / 100})`} pointerEvents="none">
      {type === 'hood'
        ? <path d="M 34 3 H 66 V 41 L 98 67 V 97 H 2 V 67 L 34 41 Z" {...outline}/>
        : <rect x="2" y="2" width="96" height="96" rx="4" {...outline}/>}
      <FurnitureDetails type={type} foreground={foreground}/>
    </g>
    {showLabel && <text x={width / 2} y={labelY} dominantBaseline="middle" textAnchor="middle"
      fontSize={labelSize} fontWeight="600" fill={foreground}>{name}</text>}
    {showCount && <text x={width / 2} y={height * 0.62} dominantBaseline="middle" textAnchor="middle"
      fontSize={countSize} fill={foreground} data-furniture-product-count="">{countText}</text>}
  </svg>;
}
