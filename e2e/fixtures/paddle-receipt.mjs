export async function syntheticPhoto(page){
 const base64=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1536;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#77736b';ctx.fillRect(0,0,1536,1536);
  ctx.translate(650,768);ctx.rotate(-.021);ctx.fillStyle='#faf9f0';ctx.fillRect(-570,-800,1140,1600);
  ctx.fillStyle='#222';ctx.font='bold 44px monospace';
  const lines=['NORMA','BERLIN','BUDWEISER LAGER','4 x 0,99 3,96 B','MW-PFAND 1 FLASCHE','4 x 0,08 0,32 B','NUERNBERGER OBLATEN 2,89 A','MIX MAX KLEINKUCHEN 2,49 A','DOMINOSTEINE 2,99 A','BAGUETTE-BROETCHEN','2 x 0,59 1,18 A','EINKAUFSWERT 13,83','SUMME 13,83','GEGEBEN','MASTERCARD 13,83'];
  lines.forEach((line,i)=>ctx.fillText(line,-510,-690+i*94));return canvas.toDataURL('image/png').split(',')[1];
 });
 return {name:'synthetic-square-receipt.png',mimeType:'image/png',buffer:Buffer.from(base64,'base64')};
}

// Fictional small-print receipt with distant amount column, mild tilt and
// alternating blur/contrast. No photographed receipt or customer data.
export async function hardSyntheticPhoto(page){
 const base64=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=3072;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#77736b';ctx.fillRect(0,0,3072,3072);
  ctx.translate(1500,1536);ctx.rotate(-.07);ctx.fillStyle='#e8e4d8';ctx.fillRect(-650,-1200,1300,2400);ctx.font='24px monospace';
  const rows=['NORMA','BERLIN','BUDWEISER LAGER','4 x 0,99 3,96 B','MW-PFAND 1 FLASCHE','4 x 0,08 0,32 B','NUERNBERGER OBLATEN 2,89 A','MIX MAX KLEINKUCHEN 2,49 A','DOMINOSTEINE 2,99 A','BAGUETTE-BROETCHEN','2 x 0,59 1,18 A','EINKAUFSWERT 13,83','SUMME 13,83','GEGEBEN','MASTERCARD 13,83'];
  rows.forEach((s,i)=>{ctx.fillStyle=i%3===2?'#aaa59a':'#68655e';ctx.filter=i%3===2?'blur(1.7px)':'blur(.6px)';const parts=s.match(/^(.*?)(?:\s+)(\d+,\d{2}(?: [AB])?)$/);if(parts){ctx.fillText(parts[1],-540,-1050+i*125);ctx.fillText(parts[2],100,-1050+i*125);}else ctx.fillText(s,-540,-1050+i*125);});
  return canvas.toDataURL('image/png').split(',')[1];
 });
 return {name:'fictional-small-print-receipt.png',mimeType:'image/png',buffer:Buffer.from(base64,'base64')};
}
