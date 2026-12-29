import { useId } from 'react';
import { KITCHEN_STORAGE_TYPES } from './kitchenLayoutRules.js';
import { kitchenFurnitureName, kitchenLabelColor } from './kitchenPresentation.js';

// All artwork stays inside the original furniture rectangle. Only the shared
// presentation changes; collision geometry and inventory mapping remain intact.
function Handle({ x = 35, y = 12, width = 30, height = 2.8 }) {
  const vertical = height > width;
  const radius = Math.min(width, height) / 2;
  return <g data-furniture-handle="">
    <rect x={x + .7} y={y + 1.4} width={width} height={height} rx={radius} fill="#39281c" opacity=".25"/>
    <rect x={x} y={y} width={width} height={height} rx={radius} fill="var(--kitchen-brass)" stroke="#86623a" strokeWidth=".25"/>
    <path d={vertical ? `M ${x + .7} ${y + 1.3} v ${height - 2.6}` : `M ${x + 1.5} ${y + .6} h ${width - 3}`}
      stroke="#fff1cf" strokeOpacity=".8" strokeWidth=".55" strokeLinecap="round"/>
  </g>;
}

function Panel({ y = 5, height = 85, color }) {
  return <>
    <rect x="4.7" y={y + 1} width="90.6" height={height} rx="2" fill="#4c3724" opacity=".22"/>
    <rect x="5" y={y} width="90" height={height} rx="2" fill={color} stroke="#493823" strokeOpacity=".3" strokeWidth=".45"/>
    <rect x="5" y={y} width="90" height={height} rx="2" fill="var(--kitchen-sheen)"/>
    <path d={`M 7 ${y + height - 2} V ${y + 2} H 93`} fill="none" stroke="#fff" strokeOpacity=".48" strokeWidth=".7"/>
    <rect x="12" y={y + 6} width="76" height={height - 12} rx="1" fill={color} stroke="#554631" strokeOpacity=".3" strokeWidth=".55"/>
    <rect x="12.5" y={y + 6.5} width="75" height={height - 13} rx=".7" fill="var(--kitchen-recess)"/>
    <path d={`M 12.5 ${y + height - 6} H 88 V ${y + 6}`} fill="none" stroke="#fff" strokeOpacity=".65" strokeWidth=".8"/>
  </>;
}

function Plinth({ color }) {
  return <>
    <rect x="6" y="90" width="88" height="7" fill={color}/>
    <rect x="6" y="90" width="88" height="7" fill="var(--kitchen-plinth)"/>
    <path d="M 7 96 H 93" stroke="#fff" strokeOpacity=".22" strokeWidth=".65"/>
  </>;
}

// These decorative silhouettes are part of the artwork, not stock records.
function ShelfDecor() {
  return <g data-furniture-decoration="" opacity=".9">
    <g>
      <rect x="17" y="19" width="13" height="15" rx="2" fill="#d5b894"/>
      <rect x="18" y="17" width="11" height="3" rx="1" fill="#936c43"/>
      <path d="M 20 21 V 31" stroke="#fff4da" strokeOpacity=".55" strokeWidth="1.2"/>
      <rect x="34" y="15" width="12" height="19" rx="2" fill="#e6d9bb"/>
      <rect x="35" y="13.5" width="10" height="3" rx="1" fill="#aa8258"/>
      <path d="M 37 18 V 31" stroke="#fff" strokeOpacity=".5" strokeWidth="1.1"/>
      <path d="M 60 26 Q 73 35 86 26 L 83 32 Q 73 36 63 32 Z" fill="#f0e5d3" stroke="#a48d70" strokeWidth=".55"/>
      <ellipse cx="73" cy="26" rx="13" ry="2.5" fill="#baa88f"/>
      <ellipse cx="73" cy="25.6" rx="10" ry="1.3" fill="#f7eddb"/>
    </g>
    <path d="M 17 75 H 84 L 78 88 Q 50 91 23 88 Z" fill="#bc9567" stroke="#8f6947" strokeWidth=".6"/>
    <path d="M 28 76 Q 25 68 33 68 Q 39 68 39 76 M 63 76 Q 62 68 70 68 Q 77 68 76 76" fill="none" stroke="#8f6947" strokeWidth="1.6"/>
    {[78, 81, 84, 87].map(y => <path key={y} d={`M 23 ${y} H 78`} stroke="#f4d8ac" strokeOpacity=".65" strokeWidth=".8" strokeDasharray="2 1"/>)}
  </g>;
}

function FurnitureDetails({ type, color }) {
  switch (type) {
    case 'upper-cabinet':
      return <><rect x="5" y="93" width="90" height="6" rx="1" fill="var(--kitchen-plinth)"/>
        <Panel y={4} height={89} color={color}/><Handle y={83}/></>;
    case 'lower-cabinet':
    case 'tall-cabinet':
      return <><Panel color={color}/><Handle y={13}/><Plinth color={color}/></>;
    case 'drawer':
      return <>
        <Panel y={4} height={26} color={color}/><Handle y={11}/>
        <Panel y={32} height={28} color={color}/><Handle y={39}/>
        <Panel y={62} height={28} color={color}/><Handle y={69}/><Plinth color={color}/>
      </>;
    case 'shelf':
      return <>
        <rect x="8" y="6" width="84" height="85" fill="#59432d" opacity=".24"/>
        <rect x="8" y="6" width="84" height="85" fill="var(--kitchen-recess)"/>
        <ShelfDecor/>
        {[8, 34, 64, 89].map(y => <g key={y}>
          <rect x="5" y={y} width="90" height="5" fill={color}/>
          <rect x="5" y={y} width="90" height="1" fill="#fff" opacity=".55"/>
          <rect x="5" y={y + 4} width="90" height="1" fill="#473522" opacity=".25"/>
        </g>)}
        <rect x="4" y="4" width="5" height="92" fill={color}/>
        <rect x="91" y="4" width="5" height="92" fill={color}/>
      </>;
    case 'refrigerator':
      return <>
        <rect x="4" y="4" width="92" height="27" rx="3" fill="var(--kitchen-sheen)"/>
        <rect x="4" y="34" width="92" height="62" rx="3" fill="var(--kitchen-sheen)"/>
        <rect x="4" y="31" width="92" height="2.5" fill="#353b3b" opacity=".35"/>
        <path d="M 5 6 V 29 M 5 36 V 94" stroke="#fff" strokeOpacity=".65" strokeWidth="1.2"/>
        <Handle x={13} y={13} width={3.5} height={12}/><Handle x={13} y={42} width={3.5} height={19}/>
      </>;
    case 'oven':
      return <>
        <rect x="5" y="5" width="90" height="20" rx="2" fill="var(--kitchen-metal)"/>
        {[17, 34, 66, 83].map(x => <g key={x}>
          <circle cx={x} cy="14" r="4" fill="#45494a"/><path d={`M ${x} 11 v 2`} stroke="#e9e9e3" strokeWidth="1"/>
        </g>)}
        <rect x="43" y="10" width="14" height="8" rx="1" fill="#333b38"/>
        <rect x="7" y="29" width="86" height="63" rx="3" fill="#424646" stroke="#242b28"/>
        <rect x="11" y="37" width="78" height="48" rx="2" fill="#202b28" stroke="#afb4ae" strokeOpacity=".55" strokeWidth=".65"/>
        <rect x="13" y="39" width="74" height="44" rx="2" fill="var(--kitchen-glass)"/>
        <path d="M 21 75 H 79 M 21 68 H 79" stroke="#d7ddd4" strokeOpacity=".12" strokeWidth=".8"/>
        <path d="M 18 67 L 49 41 H 72 L 30 81 H 18 Z" fill="#fff" opacity=".10"/>
        <rect x="20" y="31" width="60" height="4" rx="1.8" fill="var(--kitchen-metal)"/>
      </>;
    case 'sink':
      return <>
        <rect x="3" y="22" width="94" height="60" rx="4" fill="var(--kitchen-metal)" stroke="#626d6c" strokeOpacity=".6"/>
        <rect x="9" y="29" width="53" height="42" rx="7" fill="#8b9b9c" stroke="#f6f7f3" strokeWidth="1.5"/>
        <rect x="14" y="34" width="43" height="32" rx="5" fill="var(--kitchen-basin)"/>
        <path d="M 18 37 H 53" stroke="#e9f1ef" strokeOpacity=".36" strokeWidth="1" strokeLinecap="round"/>
        <circle cx="35" cy="54" r="3.4" fill="#354643" stroke="#d7dcd9" strokeWidth=".9"/>
        <path d="M 33 54 H 37 M 35 52 V 56" stroke="#bac7c3" strokeWidth=".5"/>
        {[32, 40, 48, 56, 64].map(y => <path key={y} d={`M 69 ${y} H 90`} stroke="#7c8b8b" strokeWidth="1.3" strokeLinecap="round"/>)}
        <path d="M 32 31 V 13 Q 32 4 41 4 Q 50 4 50 13 V 18" fill="none" stroke="#667473" strokeWidth="4" strokeLinecap="round"/>
        <path d="M 31 30 V 13 Q 31 5 41 5 Q 49 5 49 14" fill="none" stroke="#f4f4ed" strokeWidth="1.2"/>
      </>;
    case 'window':
      return <>
        <rect x="8" y="7" width="84" height="84" rx="1" fill="#c4dce4"/>
        <path d="M 9 57 L 47 8 H 65 L 9 80 Z M 53 89 L 91 40 V 55 L 65 89 Z" fill="#fff" opacity=".34"/>
        <path d="M 50 8 V 91 M 8 50 H 92" stroke={color} strokeWidth="5"/>
        <path d="M 5 94 H 95" stroke="#81766a" strokeOpacity=".4" strokeWidth="3"/>
      </>;
    case 'hood':
      return <>
        <path d="M 34 3 H 66 V 41 L 98 67 V 97 H 2 V 67 L 34 41 Z" fill={color}/>
        <path d="M 34 3 H 66 V 41 L 98 67 V 97 H 2 V 67 L 34 41 Z" fill="var(--kitchen-metal)" opacity=".72"/>
        <path d="M 34 41 H 66 M 2 67 H 98" stroke="#667473" strokeOpacity=".6" strokeWidth="1"/>
        <rect x="5" y="84" width="90" height="8" fill="#505957" opacity=".65"/>
        {[42, 50, 58].map(x => <circle key={x} cx={x} cy="88" r="1.5" fill="#f4f2dc"/>)}
      </>;
    case 'fruit-bowl':
      return <>
        <ellipse cx="50" cy="90" rx="33" ry="5" fill="#665b4b" opacity=".22"/>
        <circle cx="31" cy="38" r="15" fill="#b8503f"/>
        <circle cx="64" cy="34" r="17" fill="#d9a64a"/>
        <circle cx="48" cy="28" r="14" fill="#8ca254"/>
        <path d="M 12 48 Q 18 86 50 86 Q 82 86 88 48 Z" fill={color} stroke="#665b4b" strokeWidth="2"/>
        <ellipse cx="50" cy="48" rx="38" ry="5" fill="#fff" opacity=".35"/>
      </>;
    case 'storage-object':
      return <>
        <path d="M 12 25 H 88 L 80 90 H 20 Z" fill={color} stroke="#665b4b" strokeWidth="2"/>
        <rect x="8" y="18" width="84" height="13" rx="4" fill={color} stroke="#665b4b" strokeWidth="2"/>
        <path d="M 24 40 H 76 M 26 54 H 74 M 28 68 H 72" stroke="#665b4b" strokeOpacity=".35" strokeWidth="2"/>
      </>;
    case 'countertop':
      return <>
        <rect x="2" y="7" width="96" height="85" rx="1.5" fill={color}/>
        <rect x="2" y="7" width="96" height="85" rx="1.5" fill="var(--kitchen-wood)"/>
        {[18, 26, 34, 43, 53, 62, 74].map((y, index) => <path key={y}
          d={`M 3 ${y} C 18 ${y - 5} 31 ${y + 4} 48 ${y} S 77 ${y - 4 + index % 3} 97 ${y}`}
          fill="none" stroke={index % 2 ? '#f5e1c1' : '#714a28'} strokeOpacity=".27" strokeWidth=".85"/>)}
        <path d="M 3 12 H 97" stroke="#fff1d7" strokeOpacity=".66" strokeWidth="3"/>
        <rect x="2" y="78" width="96" height="14" fill="var(--kitchen-plinth)"/>
      </>;
    default:
      return null;
  }
}

const plaqueTypes = new Set(['sink', 'window', 'hood', 'oven', 'countertop', 'shelf', 'drawer', 'refrigerator', 'fruit-bowl', 'storage-object']);
const lowerLabel = new Set(['sink', 'window', 'hood', 'oven']);
const productCount = count => `${count} ${count === 1 ? 'Produkt' : 'Produkte'}`;

export function KitchenFurnitureDrawing({ item, wallName, active = false, showLabel = true }) {
  const id = useId();
  const { x = 0, y = 0, width, height, color, type } = item;
  const name = wallName ? kitchenFurnitureName(wallName, item.name) : item.name;
  const foreground = kitchenLabelColor(color);
  // Use the warmer green only on very light finishes; preserve the existing
  // high-contrast fallback for arbitrary custom colors.
  const lightFinish = [1, 3, 5].every(offset => parseInt(color.slice(offset, offset + 2), 16) >= 160);
  const labelColor = lightFinish ? '#20382d' : foreground;
  const showCount = showLabel && KITCHEN_STORAGE_TYPES.includes(type) && Boolean(item.location) &&
    Array.isArray(item.items) && height >= 2;
  const labelSize = Math.min(0.50, width / Math.max(3, name.length) * 1.18, height * 0.22);
  const countText = showCount ? productCount(item.items.length) : '';
  const countSize = Math.min(0.37, width / Math.max(3, countText.length) * 1.18, height * 0.16);
  // Leave room for both label backgrounds, even on a two-unit-high cabinet.
  const labelY = height * (lowerLabel.has(type) ? 0.73 : showCount ? 0.35 : 0.5);
  const countY = height * 0.68;
  const plaque = plaqueTypes.has(type);
  const labelWidth = Math.min(width * .94, labelSize * (name.length * .63 + 1.4));
  const badgeWidth = Math.min(width * .94, countSize * (countText.length * .62 + 1.5));
  const outline = { fill: color, stroke: '#665b4b', strokeOpacity: .45, strokeWidth: .75, strokeLinejoin: 'round' };
  const hoodPath = 'M 34 3 H 66 V 41 L 98 67 V 97 H 2 V 67 L 34 41 Z';
  const body = !['hood', 'fruit-bowl', 'storage-object'].includes(type);
  return <svg x={x} y={y} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    overflow="hidden" data-furniture-drawing={type} aria-hidden="true" focusable="false"
    style={{ '--kitchen-sheen': `url(#${id}-sheen)`, '--kitchen-metal': `url(#${id}-metal)`, '--kitchen-glass': `url(#${id}-glass)`,
      '--kitchen-brass': `url(#${id}-brass)`, '--kitchen-recess': `url(#${id}-recess)`, '--kitchen-plinth': `url(#${id}-plinth)`,
      '--kitchen-basin': `url(#${id}-basin)`, '--kitchen-wood': `url(#${id}-wood)` }}>
    <defs>
      <linearGradient id={`${id}-sheen`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity=".38"/><stop offset=".50" stopColor="#fff" stopOpacity=".03"/>
        <stop offset="1" stopColor="#6b4c2b" stopOpacity=".20"/>
      </linearGradient>
      <linearGradient id={`${id}-metal`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f9f8f2"/><stop offset=".45" stopColor="#ccd1ce"/><stop offset="1" stopColor="#8c9997"/>
      </linearGradient>
      <linearGradient id={`${id}-glass`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#65706e"/><stop offset="1" stopColor="#242e2d"/>
      </linearGradient>
      <linearGradient id={`${id}-brass`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f3d9a1"/><stop offset=".45" stopColor="#bc965f"/><stop offset="1" stopColor="#8c663b"/>
      </linearGradient>
      <linearGradient id={`${id}-recess`} x1="0" y1="0" x2=".18" y2="1">
        <stop offset="0" stopColor="#5f4329" stopOpacity=".19"/><stop offset=".16" stopColor="#5f4329" stopOpacity=".04"/>
        <stop offset="1" stopColor="#fff5e0" stopOpacity=".17"/>
      </linearGradient>
      <linearGradient id={`${id}-plinth`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#47301e" stopOpacity=".48"/><stop offset="1" stopColor="#47301e" stopOpacity=".13"/>
      </linearGradient>
      <radialGradient id={`${id}-basin`} cx=".47" cy=".36" r=".77">
        <stop offset="0" stopColor="#839793"/><stop offset="1" stopColor="#435755"/>
      </radialGradient>
      <linearGradient id={`${id}-wood`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#e5b97e" stopOpacity=".48"/><stop offset=".5" stopColor="#b78650" stopOpacity=".28"/>
        <stop offset="1" stopColor="#81532b" stopOpacity=".36"/>
      </linearGradient>
    </defs>
    {/* Keep the whole rectangle draggable, including empty corners. */}
    <rect width={width} height={height} fill="transparent"/>
    <g transform={`scale(${width / 100} ${height / 100})`} pointerEvents="none">
      {body ? <>
        <rect x="3" y="4" width="96" height="95" rx="3" fill="#36291c" opacity=".15"/>
        <rect x="1" y="1" width="96" height="96" rx="2.5" {...outline}/>
        <rect x="1" y="1" width="96" height="96" rx="2.5" fill="var(--kitchen-sheen)"/>
      </> : type === 'hood' ? <path d={hoodPath} {...outline}/> : null}
      <FurnitureDetails type={type} color={color}/>
    </g>
    {active && <rect x={.04} y={.04} width={width - .08} height={height - .08} rx=".08" fill="none"
      stroke="var(--color-primary)" strokeWidth=".09" pointerEvents="none"/>}
    {showLabel && <g pointerEvents="none">
      {plaque && <rect x={(width - labelWidth) / 2} y={labelY - labelSize * .78} width={labelWidth}
        height={labelSize * 1.56} rx={labelSize * .65} fill="#f9f5eb" opacity=".97"/>}
      <text x={width / 2} y={labelY} dominantBaseline="middle" textAnchor="middle"
        fontSize={labelSize} fontWeight="500" fill={plaque ? '#263f35' : labelColor}>{name}</text>
    </g>}
    {showCount && <g pointerEvents="none">
      <rect x={(width - badgeWidth) / 2} y={countY - countSize * .8} width={badgeWidth}
        height={countSize * 1.6} rx={countSize * .75} fill="#e4eadb" stroke="#bccbb7" strokeWidth=".025"/>
      <text x={width / 2} y={countY} dominantBaseline="middle" textAnchor="middle"
        fontSize={countSize} fill="#244e3d" data-furniture-product-count="">{countText}</text>
    </g>}
  </svg>;
}
