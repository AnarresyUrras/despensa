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

// Alternative only: match printed right-column amounts against the local
// top-edge direction of left-column evidence. Do not invent prices, and
// leave ambiguous/overlapping matches alone. Final acceptance is in the parser.
const amountOnly = /^([-+]?\d+[,.]\d{2})\s*(?:€|EUR)?\s*[A-Z]?$/iu;
const quantityOnly = /^(\d+)\s*[x×]\s*(\d+[,.]\d{2})\s*€?$/iu;
const cents = text => Math.round(Number(text.replace(',','.'))*100);
export function paddlePerspectiveText(items){
 const boxes=items.flatMap((item,index)=>{
  if(typeof item?.text!=='string'||!item.text.trim()||!Array.isArray(item.poly)||item.poly.length<4||item.poly.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))return [];
  const xs=item.poly.map(p=>p[0]),ys=item.poly.map(p=>p[1]);const [x0,y0]=item.poly[0],[x1,y1]=item.poly[1];
  return [{index,text:item.text.trim(),cx:(Math.min(...xs)+Math.max(...xs))/2,cy:(Math.min(...ys)+Math.max(...ys))/2,x:Math.min(...xs),right:Math.max(...xs),h:Math.max(...ys)-Math.min(...ys),slope:Math.abs(x1-x0)>10?(y1-y0)/(x1-x0):null}];
 });
 const prices=boxes.filter(b=>amountOnly.test(b.text));
 if(prices.length<3)return null;
 const left=boxes.filter(b=>!amountOnly.test(b.text)&&b.right<Math.min(...prices.map(p=>p.x))&&b.slope!==null&&Math.abs(b.slope)<.12);
 const claims=[];
 for(const price of prices){
  const candidates=left.map(b=>({b,residual:Math.abs(price.cy-(b.cy+b.slope*(price.cx-b.cx)))})).sort((a,b)=>a.residual-b.residual);
  const first=candidates[0],second=candidates[1];
  if(first&&first.residual<Math.min(first.b.h,price.h)*.7&&(!second||second.residual-first.residual>Math.min(first.b.h,price.h)*.3))claims.push({price,left:first.b});
 }
 // A price must have one unique row and a row only one price. Do not resolve
 // competing claims using the amount or by guessing a missing sum.
 const unique=claims.filter(c=>claims.filter(k=>k.left.index===c.left.index).length===1);
 if(unique.length!==prices.length)return null;
 const used=new Set(),merged=[];
 for(const {price,left:row} of unique){
  let target=row;
  // Some receipts print the amount next to the product, and the multiplication
  // just below. Move the observed amount to that quantity line only when both
  // printed numbers multiply exactly to it and that next row has no other price.
  const next=left.filter(b=>b.cy>row.cy).sort((a,b)=>a.cy-b.cy)[0];
  const qty=next&&quantityOnly.exec(next.text);
  if(qty&&!quantityOnly.test(row.text)&&next.cy-row.cy<Math.max(row.h,next.h)*3.5&&
    !unique.some(c=>c.left.index===next.index)&&Number(qty[1])*cents(qty[2])===cents(price.text.match(amountOnly)[1]))target=next;
  if(used.has(target.index))continue;
  used.add(target.index);used.add(price.index);merged.push({...items[target.index],text:target.text+' '+price.text});
 }
 return paddleReceiptText([...items.filter((_,index)=>!used.has(index)),...merged]);
}
