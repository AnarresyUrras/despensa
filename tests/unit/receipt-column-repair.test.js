import { describe, expect, it, vi } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { planReceiptColumnRepair, repairReceiptColumn } from '../../src/services/receipts/receiptColumnRepair.js';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

function line(text, y, price = null, x = 70) {
  const box = { x0:x,y0:y,x1:400,y1:y+24 };
  const words = [{ text, bbox:box }];
  if (price) words.push({ text:price, bbox:{x0:650,y0:y+3,x1:735,y1:y+27} },
    {text:'A',bbox:{x0:750,y0:y+3,x1:768,y1:y+27}});
  return { text:price ? text+' '+price+' A' : text, bbox:price?{...box,x1:768,y1:y+27}:box, words };
}
const header=[line('ORM',80),line('Www.norma-on!| Ine. de',140)];
const merchandise=[line('Mineralwasser Pr ir',220),line('4 x 0.95 a Naturell',251,'3,96€'),
  line('MW-Pfand 1 Flasche',284),line('4 x 0,08',315,'0,32€'),
  line('Reis',345,'2,89€'),line('Kekse',375,'2,49€'),line('Brot',405,'2,99€')];
const footer=[line('Einkaufswert 12,65 €',470),line('Summe 12,65 €',510),line('MasterCard 12,65 €',570)];
const build = (lines,confidence=74) => ({text:lines.map(l=>l.text).join('\n'),confidence,blocks:[{paragraphs:[{lines}]}]});
const original=build([...header,...merchandise,...footer]);
const reread=build([line('Mineralwasser Premium Naturell',220),line('4x 0,99 €',251),
  line('MW-Pfand 1 Flasche',284),line('4 x 0,08',315),line('Reis',345),line('Kekse',375),line('Brot',405)]);
const size={width:900,height:800};

describe('receipt column repair on camera-like skewed monetary rows',()=>{
  it('re-reads only missing description and quantity, retains exact printed amounts and valid lines',()=>{
    const receipt=parseReceipt(original.text);
    expect(receipt).toMatchObject({retailer:'NORMA',totalCents:1265,reconciled:false});
    expect(receipt.items).toHaveLength(4);
    const plan=planReceiptColumnRepair(original,receipt,size);
    expect(plan.rectangle).toMatchObject({top:205});
    const result=repairReceiptColumn(original,receipt,plan,reread);
    expect(parseReceipt(result.text)).toMatchObject({retailer:'NORMA',totalCents:1265,reconciled:true,
      items:[{description:'Mineralwasser Premium Naturell',quantity:4,amountCents:396,unitPriceCents:99},
        {kind:'deposit',amountCents:32,quantity:4},{amountCents:289},{amountCents:249},{amountCents:299}]});
    expect(result.text).toContain('MasterCard 12,65 €');
  });

  it('rejects wrong reread unit prices and misaligned lines rather than inferring quantities',()=>{
    const receipt=parseReceipt(original.text);
    const plan=planReceiptColumnRepair(original,receipt,size);
    const wrong=build([line('Mineralwasser Premium Naturell',220),line('4x 0,98 €',251)]);
    expect(repairReceiptColumn(original,receipt,plan,wrong)).toBeNull();
    const misaligned=build([line('Mineralwasser Premium Naturell',220),line('4x 0,99 €',291)]);
    expect(repairReceiptColumn(original,receipt,plan,misaligned)).toBeNull();
  });

  it('uses adaptive recovery without another full-page pass when repair proves reconciliation', async()=>{
    const worker={setParameters:vi.fn(async()=>{}),recognize:vi.fn()
      .mockResolvedValueOnce({data:original}).mockResolvedValueOnce({data:reread}),terminate:vi.fn(async()=>{})};
    const prepare=async (photo,{onDimensions})=>{onDimensions(size,size);return photo;};
    const preprocess=vi.fn();
    const diagnostics=vi.fn();
    const result=await recognizeReceipt(new Blob(['fictional']),{strategy:'adaptive',prepare,preprocess,
      loadEngine:async()=>({createWorker:async()=>worker}),onDiagnostics:diagnostics});
    expect(parseReceipt(result.text)).toMatchObject({totalCents:1265,reconciled:true});
    expect(worker.recognize).toHaveBeenCalledTimes(2);
    expect(worker.recognize.mock.calls[1][1].rectangle).toBeDefined();
    expect(preprocess).not.toHaveBeenCalled();
    expect(diagnostics).toHaveBeenCalledWith(expect.objectContaining({strategy:'adaptive',passCount:2,selectedSource:'description-column'}));
  });
  it('retries incomplete high-confidence results automatically, with no fabricated date or total', async()=>{
    const complete='REWE\nReis 2,89 A\nBrot 2,99 A\nSumme 5,88';
    const worker={setParameters:vi.fn(async()=>{}),recognize:vi.fn()
      .mockResolvedValueOnce({data:{text:'fragment 2,89',confidence:96}})
      .mockResolvedValueOnce({data:{text:complete,confidence:89}}),terminate:vi.fn(async()=>{})};
    const result=await recognizeReceipt(new Blob(['fictional']),{strategy:'adaptive',
      prepare:async photo=>photo,preprocess:async photo=>photo,
      loadEngine:async()=>({createWorker:async()=>worker})});
    expect(parseReceipt(result.text)).toMatchObject({retailer:'REWE',date:null,totalCents:588,reconciled:true});
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('keeps a well-read purchase on one pass', async()=>{
    const text='NORMA\nReis 2,89 € A\nSumme 2,89 €';
    const worker={setParameters:vi.fn(async()=>{}),recognize:vi.fn().mockResolvedValue({data:{text,confidence:97}}),
      terminate:vi.fn(async()=>{})};
    const preprocess=vi.fn();
    const result=await recognizeReceipt(new Blob(['fictional']),{strategy:'adaptive',
      prepare:async photo=>photo,preprocess,loadEngine:async()=>({createWorker:async()=>worker})});
    expect(parseReceipt(result.text)).toMatchObject({retailer:'NORMA',totalCents:289,reconciled:true});
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(preprocess).not.toHaveBeenCalled();
  });

});
