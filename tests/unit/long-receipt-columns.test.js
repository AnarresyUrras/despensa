import {describe,expect,it} from 'vitest';
import {planLongReceiptColumns,planLongReceiptRows,planLongReceiptPriceRepairs,assembleLongReceipt,assembleLongReceiptDraft,recoverLongReceiptNamesFromBaseline,recoverLongReceiptMeasuresFromBaseline} from '../../src/services/receipts/longReceiptColumns.js';
import {parseReceipt} from '../../src/domain/receipts/receiptParser.js';
import {parseReceiptOcr} from '../../src/domain/receipts/receiptOcrSelection.js';
import {needsAlternateReceiptReader,preferAlternateReceiptReader} from '../../src/services/receipts/receiptReaderRecovery.js';

const bbox=(x,y,w=100,h=14)=>({x0:x,y0:y,x1:x+w,y1:y+h});
const blocks=lines=>[{paragraphs:[{lines}]}];
const line=(text,x,y,w)=>({text,bbox:bbox(x,y,w),words:[{text,bbox:bbox(x,y,w)}]});
const data=lines=>({text:lines.map(l=>l.text).join('\n'),blocks:blocks(lines),confidence:90});
const amount=i=>i===0?125:i===1?238:100+(i%6)*5;
const euro=n=>(n/100).toFixed(2).replace('.',',');
const total=Array.from({length:24},(_,i)=>amount(i)).reduce((a,b)=>a+b,0);
const names=Array.from({length:24},(_,i)=>i===0?'ÄPFEL TEST':i===1?'BROT TEST':'TESTWARE '+String(i+1));
const at=i=>40+i*48;
const left=names.flatMap((name,i)=>[
  line(name,15,at(i)-4,200),...(i===0?[line('0,500 kg x 2,50 EUR/kg',25,at(i)+18,200)]:
    i===1?[line('2 Stk x 1,19',25,at(i)+18,130)]:[])
]);
const right=names.map((_,i)=>line(euro(amount(i))+' B',12,at(i),80));
const receipt={retailer:'REWE',date:'2026-10-15',totalCents:total};

describe('bounded independent long receipt column recognition',()=>{
  it('plans only an unfinished tall reading with a stable printed amount column',()=>{
    const page=names.map((name,i)=>({...line(name+' '+euro(amount(i)),200,at(i),550),words:[
      {text:name,bbox:bbox(200,at(i),180)},{text:euro(amount(i)),bbox:bbox(700,at(i),60)}]}));
    page.push(line('SUMME EUR '+euro(total),200,1260,550));
    const plan=planLongReceiptColumns(data(page),{...receipt,reconciled:false},{width:1000,height:1500});
    expect(plan).toMatchObject({left:expect.any(Number),split:expect.any(Number),right:expect.any(Number)});
    expect(plan.left).toBeLessThan(200);expect(plan.split).toBeLessThan(700);expect(plan.right).toBeGreaterThan(760);
    expect(planLongReceiptColumns(data(page),{...receipt,reconciled:true},{width:1000,height:1500})).toBeNull();
    expect(planLongReceiptColumns(data(page),{...receipt,totalCents:null},{width:1000,height:1500})).toBeNull();
    expect(planLongReceiptColumns(data(page),receipt,{width:1500,height:1000})).toBeNull();
  });
  it('retains independently printed prices and weighted/multipack details only when arithmetic agrees',()=>{
    const rows=planLongReceiptRows(data(left),data(right),receipt);
    expect(rows).toHaveLength(24);
    const parsed=parseReceipt(assembleLongReceipt(rows,receipt));
    expect(parsed.reconciled).toBe(true);
    expect(parsed.items.map(i=>i.description)).toEqual(names);
    expect(parsed.items.map(i=>i.amountCents)).toEqual(names.map((_,i)=>amount(i)));
    expect(parsed.items[0]).toMatchObject({quantity:.5,unit:'kg',unitPriceCents:250});
    expect(parsed.items[1]).toMatchObject({quantity:2,unit:'stk',unitPriceCents:119});
  });
  it('rejects a missing or contradictory printed price instead of allocating the remaining balance',()=>{
    expect(planLongReceiptRows(data(left),data(right.slice(1)),receipt)).toBeNull();
    const wrong=[...right];wrong[0]=line('1,26 B',12,at(0),80);
    expect(planLongReceiptRows(data(left),data(wrong),receipt)).toBeNull();
  });
  it('rereads only the numeric cell of an amount merged with an adjacent tax mark',()=>{
    const priceLines=right.map((r,i)=>({...r,words:[{text:euro(amount(i)),bbox:bbox(12,at(i),50)},{text:'B',bbox:bbox(75,at(i),10)}]}));
    priceLines[5]={...priceLines[5],text:euro(amount(5))+'8',words:[{text:euro(amount(5))+'8',bbox:bbox(12,at(5),73)}]};
    const columns={height:1400,merchandiseBottom:1300};
    const repairs=planLongReceiptPriceRepairs(data(priceLines),columns);
    expect(repairs).toHaveLength(1);
    expect(repairs[0].rectangle.left+repairs[0].rectangle.width).toBeLessThan(75);
    expect(planLongReceiptRows(data(left),data(priceLines),receipt,columns)).toBeNull();
    const rows=planLongReceiptRows(data(left),data(priceLines),receipt,{...columns,priceRepairs:[{y:repairs[0].y,text:euro(amount(5))}]});
    expect(rows).toHaveLength(24);
    expect(planLongReceiptRows(data(left),data(priceLines),receipt,{...columns,priceRepairs:[{y:repairs[0].y,text:'9,99'}]})).toBeNull();
  });
  it('uses only a confident, spatially unique full-frame name for a missing description',()=>{
    const missing=left.filter(x=>![names[10],names[11],names[12]].includes(x.text));
    const rows=planLongReceiptRows(data(missing),data(right),receipt);
    const baseline=(text,i,confidence)=>({
      ...line(text,20,at(i)-4,200),words:[{text,confidence,bbox:bbox(20,at(i)-4,200)}]
    });
    recoverLongReceiptNamesFromBaseline(rows,data([
      baseline(names[10],10,85),baseline('KURZ',11,95),baseline(names[12],12,45)
    ]),{top:0,bottom:1400,left:0,split:500},{height:1400});
    expect(rows[10].name).toBe(names[10]);
    expect(rows[11].name).toBeNull();
    expect(rows[12].name).toBeNull();
  });
  it('never pairs a missing or ambiguous description by arithmetic',()=>{
    const missing=left.filter(x=>x.text!==names[10]);
    const rows=planLongReceiptRows(data(missing),data(right),receipt);
    expect(rows[10].name).toBeNull();
    expect(assembleLongReceipt(rows,receipt)).toBeNull();
    const draft=assembleLongReceiptDraft(rows,receipt);
    const editable=parseReceiptOcr(draft);
    expect(editable).toMatchObject({totalCents:total,subtotalCents:total,differenceCents:0,reconciled:false,unresolvedDescriptionCount:1});
    expect(editable.items[10]).toMatchObject({description:'',amountCents:amount(10),unresolvedDescription:true});
    const altered={...draft,columnRows:draft.columnRows.map((r,i)=>i===10?{...r,name:'FABRICATED'}:r)};
    expect(parseReceiptOcr(altered).items).toHaveLength(23);
    const duplicate=[...left,line('ANDERE WARE',15,at(10)-4,200)];
    const ambiguous=planLongReceiptRows(data(duplicate),data(right),receipt);
    expect(ambiguous[10].name).toBeNull();
    expect(assembleLongReceipt(ambiguous,receipt)).toBeNull();
  });
});

describe('receipt engine comparison',()=>{
 const text=(count,markup='REWE')=>[markup,...names.map((name,i)=>i<count?name+' '+euro(amount(i)):name),'SUMME EUR '+euro(total)].join('\n');
 it('understands currency-before-total even without a verified store adapter',()=>{
  expect(parseReceipt('UNBEKANNT\nTESTWARE 1,25 B\nSUMME EUR 1,25')).toMatchObject({retailer:null,totalCents:125,reconciled:true});
 });
 it('compares a very incomplete long receipt, not a short or reconciled receipt',()=>{
  expect(needsAlternateReceiptReader({text:text(2)})).toBe(true);
  expect(needsAlternateReceiptReader({text:text(24)})).toBe(false);
  expect(needsAlternateReceiptReader({text:'REWE\nTESTWARE 1,25\nSUMME EUR 3,00'})).toBe(false);
  expect(preferAlternateReceiptReader({text:text(2)},{text:text(24)})).toBe(true);
  expect(preferAlternateReceiptReader({text:text(2)},{text:text(20)})).toBe(true);
  expect(preferAlternateReceiptReader({text:text(2)},{text:text(4)})).toBe(false);
  expect(preferAlternateReceiptReader({text:text(2)},{text:text(24,'LIDL')})).toBe(false);
 });
});

it('recovers a missing weighed detail only from independent same-row name, price and arithmetic evidence', () => {
  const rows = planLongReceiptRows(data(left.filter(l => !l.text.includes('EUR/kg'))), data(right), receipt);
  expect(rows[0].detail).toBeNull();
  const baseline = [
    { ...line('ÄPFEL TEST 1,25 B', 15, at(0)-4, 500), confidence: 90 },
    { ...line('0.500 kg x 2.50 EUR/kg', 25, at(0)+18, 220), confidence: 85 }
  ];
  const plan = {top:0,bottom:1400,left:0,split:500}, columns={height:1400};
  recoverLongReceiptMeasuresFromBaseline(rows, data(baseline), plan, columns);
  expect(rows[0].detail).toBe('0.500 kg x 2.50 EUR/kg');
  expect(parseReceiptOcr(assembleLongReceiptDraft(rows,receipt)).items[0]).toMatchObject({quantity:.5,unit:'kg',unitPriceCents:250});
  for (const invalid of [
    [{...baseline[0],text:'OTHER PRODUCT 1,25 B'},baseline[1]],
    [{...baseline[0],text:'ÄPFEL TEST 1,26 B'},baseline[1]],
    [baseline[0],{...baseline[1],text:'0.500 kg x 2.50 EUR/l'}],
    [baseline[0],{...baseline[1],confidence:25}],
    [baseline[0],{...baseline[1],bbox:bbox(25,at(2),220)}]
  ]) {
    rows[0].detail=null;
    recoverLongReceiptMeasuresFromBaseline(rows,data(invalid),plan,columns);
    expect(rows[0].detail).toBeNull();
  }
});
