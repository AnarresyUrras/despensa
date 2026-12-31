export async function syntheticFlyer(page,{quantity='Je 500 ml',price='0,99',triplet=false}={}) {
  const data=await page.evaluate(({quantity,price,triplet})=>{
    const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=1500;
    const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,1000,1500);
    c.fillStyle='#111';c.font='bold 34px Arial';c.fillText('Fixture milk',100,245);
    c.font='30px Arial';c.fillText(quantity,100,289);
    if(triplet){c.font='bold 60px Arial';c.fillText('-0,20 €',125,375);c.font='bold 45px Arial';c.fillText('1,19',155,435);c.fillStyle='#a22222';c.font='bold 85px Arial';c.fillText(price,150,525);}
    else{c.fillText('-20%',100,334);c.fillStyle='#a22222';c.font='bold 100px Arial';c.fillText(price,150,445);}
    return canvas.toDataURL('image/png').split(',')[1];
  },{quantity,price,triplet});
  return {name:'synthetic-flyer.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')};
}
// A local, generated PDF: no copyrighted flyer artwork or actual retailer data.
export function syntheticFlyerPdf(count=102,{allPages=false,ambiguousPage=0}={}) {
  const stream='BT /F1 24 Tf 55 630 Td (Fixture milk) Tj 0 -35 Td (Je 500 ml) Tj 0 -35 Td (-20%) Tj /F1 75 Tf 35 -82 Td (0,99) Tj ET';
  const pageIds=Array.from({length:count},(_,i)=>4+i*2);
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count '+count+' /Kids ['+pageIds.map(id=>id+' 0 R').join(' ')+'] >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
  for(const [i,id] of pageIds.entries()){
    const uncertain='BT /F1 24 Tf 55 630 Td (Fixture cereal) Tj 0 -35 Td (Je 500 g) Tj /F1 45 Tf 10 -40 Td (-0,20) Tj 25 -45 Td (1,19) Tj /F1 75 Tf -15 -63 Td (1,09) Tj ET';
    const content=i+1===ambiguousPage?uncertain:(allPages||i===count-1)?stream:'';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 750] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(id+1)+' 0 R >>');
    objects.push('<< /Length '+Buffer.byteLength(content)+' >>\nstream\n'+content+'\nendstream');
  }
  let pdf='%PDF-1.4\n';const offsets=[0];
  for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';}
  const xref=Buffer.byteLength(pdf);
  pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';
  return {name:'synthetic-long-flyer.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf,'ascii')};
}
export async function prepareFlyerForm(panel,file,day='2027-01-05') {
  await panel.getByLabel('Gültige PLZ des Markts (oder DE für bundesweit)',{exact:true}).fill('12345');
  await panel.getByLabel('Gültig ab',{exact:true}).fill(day);await panel.getByLabel('Gültig bis',{exact:true}).fill(day);
  await panel.getByLabel('Prospektdateien',{exact:true}).setInputFiles(file);
}

export async function confirmFlyerLayout(panel){
  const format=panel.getByRole('region',{name:'Prospektformat prüfen',exact:true});
  await format.waitFor({state:'visible',timeout:110000});
  await format.getByRole('button',{name:'Format bestätigen und weiterlesen',exact:true}).click();
}
