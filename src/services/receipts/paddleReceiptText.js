// Merge detector regions into reading-order lines, compensating for mild skew.
export function paddleReceiptText(items){
 const boxes=items.flatMap(item=>{
  if(typeof item?.text!=='string'||!item.text.trim()||!Array.isArray(item.poly)||item.poly.length<4||
      item.poly.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))) return [];
  const xs=item.poly.map(p=>p[0]),ys=item.poly.map(p=>p[1]),edge=item.poly[1][0]-item.poly[0][0];
  const slope=Math.abs(edge)>10?(item.poly[1][1]-item.poly[0][1])/edge:null;
  return [{text:item.text.trim(),x:Math.min(...xs),cx:(Math.min(...xs)+Math.max(...xs))/2,cy:(Math.min(...ys)+Math.max(...ys))/2,h:Math.max(...ys)-Math.min(...ys),slope}];
 });
 const slopes=boxes.map(box=>box.slope).filter(value=>value!==null&&Math.abs(value)<.35).sort((a,b)=>a-b);
 const slope=slopes[Math.floor(slopes.length/2)]??0;
 const ordered=boxes.map(box=>({...box,y:box.cy-slope*box.cx})).sort((a,b)=>a.y-b.y||a.x-b.x);
 const lines=[];
 for(const box of ordered){
  let line=lines.find(entry=>Math.abs(entry.y-box.y)<Math.max(3,Math.min(entry.h,box.h)*.5));
  if(!line){line={y:box.y,h:box.h,parts:[]};lines.push(line);}
  line.parts.push(box);
 }
 return lines.map(line=>line.parts.sort((a,b)=>a.x-b.x).map(box=>box.text).join(' ')).join('\n');
}
