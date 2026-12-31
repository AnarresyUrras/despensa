// A tiny reproducible, synthetic two-page PDF. The layout is generated using
// PDF text matrices, not a copied real receipt or household information.
export function deliveryInvoicePdf() {
  const hex = s => Buffer.from(s.replace(/€/gu,'\u0080'),'latin1').toString('hex');
  const at=(s,x,y)=>`BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm <${hex(s)}> Tj ET\n`;
  const table=(values,y)=>values.map((s,i)=>at(s,[60,290,345,422,485][i],y)).join('');
  const header=y=>table(['Bezeichnung','Menge','MwSt.','Einzelpreis','Summe Pos.'],y);
  const first=at('REWE Markt GmbH',60,750)+at('Rechnung FIXTURE-TEST-1',330,750)+at('Lieferdatum:',330,730)+at('20.12.2026',441,730)+
    at('PRIVATE FIXTURE ADDRESS',60,720)+header(600)+table(['Fixture dry beans 500g','3','B','1,00 €','3,00 €'],580)+at('1 von 2',530,100);
  const second=header(750)+table(['Fixture apples','250g','B','4,00 €/kg','1,00 €'],730)+
    table(['Pfandtasche','-1','A','0,50 €','-0,50 € *'],714)+table(['Liefergebühr','1','A/B','0,50 €','0,50 €'],698)+
    at('Summe',60,650)+at('4,00 €',485,650)+at('Gesamtbetrag',60,570)+at('4,00 €',485,570)+
    at('Eingelöstes Bonus-Guthaben',60,530)+at('1,00 €',485,530)+at('Kreditkarte',60,510)+at('3,00 €',485,510);
  const stream=content=>`<< /Length ${Buffer.byteLength(content,'latin1')} >>\nstream\n${content}endstream`;
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',stream(first),
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',stream(second),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  let content='%PDF-1.4\n';const offsets=[0];for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(content,'latin1'));content+=`${i+1} 0 obj\n${obj}\nendobj\n`;}
  const xref=Buffer.byteLength(content,'latin1');content+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return {name:'fictional-delivery-invoice.pdf',mimeType:'application/pdf',buffer:Buffer.from(content,'latin1')};
}
