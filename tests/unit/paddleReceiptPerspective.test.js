import {describe,it,expect} from 'vitest';
import {paddleReceiptText,paddlePerspectiveText} from '../../src/services/receipts/paddleReceiptText.js';
import {preferPaddleCandidate} from '../../src/services/receipts/paddleReceiptSelection.js';
import {parseReceiptOcr} from '../../src/domain/receipts/receiptOcrSelection.js';
const box=([text,x,y,w,s])=>({text,poly:[[x,y],[x+w,y+s*w],[x+w,y+s*w+26],[x,y+26]]});
// Fictional alternating local slopes and remote right-column prices.
const rows=[['NORMA',700,260,150,0],['BUDWEISER LAGER',200,540,470,.01],['3,96 B',1180,550,110,.01],['4 x 0,99',200,600,190,.008],['MW-PFAND 1 FLASCHE',200,655,500,.005],['0,32 B',1180,660,110,.005],['4 x 0,08',200,715,180,-.02],['NUERNBERGER OBLATEN',200,765,570,-.031],['2,89 A',1180,735,110,-.031],['MIX MAX KLEINKUCHEN',200,824,570,-.03],['2,49 A',1180,795,110,-.03],['DOMINOSTEINE',200,878,400,-.023],['2,99 A',1180,855,110,-.023],['BAGUETTE-BROETCHEN',200,937,500,-.015],['2 x 0,59',200,997,190,-.012],['1,18 A',1180,985,110,-.012],['EINKAUFSWERT',170,1120,340,0],['13,83',1170,1120,110,0],['SUMME',170,1200,180,0],['13,83',1170,1200,110,0]];
describe('local receipt perspective evidence',()=>{
 it('recovers all six observed amounts from three, including printed quantity-line math',()=>{
  const boxes=rows.map(box),previous={text:paddleReceiptText(boxes)},candidate={text:paddlePerspectiveText(boxes)};
  expect(parseReceiptOcr(previous).items).toHaveLength(3);
  expect(parseReceiptOcr(candidate)).toMatchObject({totalCents:1383,reconciled:true,date:null});
  expect(parseReceiptOcr(candidate).items.map(i=>[i.amountCents,i.quantity])).toEqual([[396,4],[32,4],[289,null],[249,null],[299,null],[118,2]]);
  expect(preferPaddleCandidate(previous,candidate)).toBe(true);
 });
 it('rejects new candidates that change known names or printed totals even if balanced',()=>{
  const boxes=rows.map(box),previous={text:paddleReceiptText(boxes)},candidate={text:paddlePerspectiveText(boxes)};
  expect(preferPaddleCandidate(previous,{text:candidate.text.replace('BUDWEISER LAGER','UNRELATED PRODUCT')})).toBe(false);
  expect(preferPaddleCandidate(previous,{text:candidate.text.replaceAll('13,83','13,84')})).toBe(false);
 });
 it('does not pair a price with two equally plausible product rows',()=>{
  const synthetic=[['ONE',10,20,90,0],['TWO',10,40,90,0],['1,99 A',500,30,70,0],['2,99 A',500,90,70,0],['3,99 A',500,150,70,0]].map(box);
  const text=paddlePerspectiveText(synthetic);
  expect(text).toBeNull();
 });
});

it('accepts a reconciled whole reading retaining the three partial amounts and enriching missing deposit quantity',()=>{
 const previous={text:'NORMA\nMW-Pfand 1 Flasche 0,32 € B\nNürnberger Obl aten- 2,89 € A\nDominosteine Zartbitter 2,99 € A\nSumme 13,83 €'};
 const candidate={text:'NORMA\n1 BUDWEISER Premi um Lager\n4×0,99 € 3,96 €B\nMW-Pfand 1 Flasche 0,32 € B\n4 × 0,08\nNürnberger Obl aten- 2,89 € A\nMix Max Kleinkuchen 2,49 €A\nDominosteine Zartbitter 2,99 € A\nBaguette-Brötchen\n2× 0,59 € 1.18€A\nEinkaufswert 13,83 €\nSumme 13,83 €'};
 expect(preferPaddleCandidate(previous,candidate)).toBe(true);
 expect(preferPaddleCandidate({text:previous.text.replace('0,32 € B','0,32 € B\n2 × 0,16')},candidate)).toBe(false);
 expect(preferPaddleCandidate(previous,{text:candidate.text.replace('Summe 13,83','Summe 13,836')})).toBe(false);
 // A separate recognition pass has a differing leading product marker and an
 // unreadable printed Summe. Do not silently drop/change that name; the user
 // can compare the independently reconciled candidate and explicitly choose it.
 const second={text:'NORMA\nC BUDWEISER Premi um Lager\n4 ×0,99 € 3,96 € B\nMw-Pfand 1 Flasche\n4 × 0,08 0,32 € B\nNürnberger Obl aten- 2,89 € A\nMix Max Kleinkuchen 2,49 €A\nDominosteine Zartbitter 2.99 € A\nBaguette-Brötchen\n2× 0,59 € 1.18€A\n1 Einkaufswert 13,83 €\nSumme 13,836\nArtikel 9\nGegeben\nMasterCard 13.83 €'};
 expect(parseReceiptOcr(second).items).toHaveLength(6);
 expect(preferPaddleCandidate(second,candidate)).toBe(false);
});
