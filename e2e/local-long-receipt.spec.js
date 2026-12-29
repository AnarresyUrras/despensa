import { test, expect } from './local-fixtures.js';
import { requirePaddleAssets } from '../scripts/prepare-paddle-ocr-assets.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
async function openReceipt(page,fixture) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();
  const nav=page.getByRole('navigation',{name:'Hauptnavigation'});
  if(!await button(nav,'Ausgaben').isVisible())await button(nav,'Mehr').click();
  await button(nav,'Ausgaben').click();
  await button(page,'Kassenbon scannen').click();
  const capture=page.getByRole('dialog',{name:'Kassenbon scannen',exact:true});
  const base64=await page.evaluate(({heading,rows,footer,height})=>{
    const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=height;
    const c=canvas.getContext('2d');c.fillStyle='#504f48';c.fillRect(0,0,1200,height);
    c.fillStyle='#fffef5';c.fillRect(220,20,760,height-15);
    c.fillStyle='#131313';c.font='bold 34px monospace';
    let y=90;c.fillText(heading,275,y);c.font='28px monospace';y+=65;c.fillText('15.10.2026 10:11',275,y);y+=70;
    for(const row of rows){c.fillText(row.name,260,y);c.fillText(row.amount,805,y);y+=41;}
    y+=35;
    for(const row of footer){c.fillText(row.name,260,y);if(row.amount)c.fillText(row.amount,805,y);y+=42;}
    return canvas.toDataURL('image/png').split(',')[1];
  },fixture);
  await capture.getByLabel('Kassenbon aus Galerie auswählen').setInputFiles({name:'fictional-long-receipt.png',mimeType:'image/png',buffer:Buffer.from(base64,'base64')});
  await button(capture,'Foto übernehmen').click();
  return page.getByRole('dialog',{name:'Kassenbon vorbereitet',exact:true});
}

test('reads an explicitly long synthetic REWE list without inventing items or amounts',async({page})=>{
  test.setTimeout(150000);
  // Real Tesseract OCR; preserve the independent fallback path used when
  // Paddle cannot read the long layout satisfactorily.
  await page.route('**/paddle-ocr/manifest.json',r=>r.fulfill({json:{available:false,version:'0.4.2'}}));
  const names=['REIS','BROT','ZUCKER','SALZ','MEHL','TEE','KAKAO','KEKSE','NUDELN','SAFT','KAESE','BOHNEN',
    'LINSEN','SENF','OLIVEN','KARTOFFELN','MUESLI','MILCH','HONIG','ERBSEN','GURKEN','TOMATEN','APFEL','BIRNEN'];
  const rows=names.map((name,i)=>({name:'TEST '+name,amount:i%2?'1,20 B':'1,10 B'}));
  const review=await openReceipt(page,{heading:'REWE',rows,footer:[{name:'SUMME EUR',amount:'27,60'}],height:1400});
  await expect(review.getByRole('status').filter({hasText:/^Positionen:/u})).toContainText('24',{timeout:90000});
  await expect(review.getByRole('status').filter({hasText:/^Positionen:/u})).toContainText('27,60');
  await button(review,'Foto verwerfen').click();
  await expect(review).toHaveCount(0);
});

test('reads numeric VAT suffixes on a synthetic DM receipt and ignores loyalty balances',async({page,request})=>{
  test.setTimeout(150000);
  const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
  if(requirePaddleAssets(process.env))expect(available).toBe(true);
  test.skip(!available,'Paddle assets unavailable');
  const rows=[{name:'TEST WATTE',amount:'2,35 1'},{name:'TEST SCHWAMM',amount:'1,20 1'},
    {name:'2x 1,05 TESTBEUTEL',amount:'2,10 1'},{name:'TEST BUERSTE',amount:'1,50 1'},
    {name:'TEST SEIFE',amount:'2,75 1'},{name:'TEST TUCH',amount:'1,40 1'},{name:'TEST CREME',amount:'3,30 1'}];
  const review=await openReceipt(page,{heading:'dm-drogerie markt',rows,height:1000,footer:[
    {name:'SUMME EUR',amount:'14,60'},{name:'MasterCard EUR',amount:'-14,60'},{name:'Deine PAYBACK Karte'},
    {name:'Dieser Punktestand entspricht:',amount:'2,00'}]});
  await expect(review.getByRole('status').filter({hasText:/^Positionen:/u})).toContainText('7',{timeout:90000});
  await expect(review.getByRole('status').filter({hasText:/^Positionen:/u})).toContainText('14,60');
  await button(review,'Foto verwerfen').click();
  await expect(review).toHaveCount(0);
});
