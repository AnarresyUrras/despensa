// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { readPaddleReceipt, paddleReaderAvailable } from '../../src/services/receipts/paddleReceiptReader.js';
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
function fixture(){
 const terminate=vi.fn(),worker={terminate},createWorker=vi.fn(()=>worker),close=vi.fn();
 vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:2000,height:1000,close})));
 vi.stubGlobal('OffscreenCanvas',class {getContext(){return {drawImage:vi.fn()};}transferToImageBitmap(){return {close};}});
 const create=vi.fn(async options=>({predict:async()=>{options.worker.createWorker();return new Promise(()=>{});}}));
 return {terminate,createWorker,loadSdk:async()=>({PaddleOCR:{create}}),create};
}
describe('Paddle reader lifecycle',()=>{
 it('terminates the official worker if cancelled and never transforms the original file',async()=>{
  const f=fixture(),controller=new AbortController(),photo=new Blob(['fictional']);
  const promise=readPaddleReceipt(photo,{...f,signal:controller.signal,base:'/'});
  const rejection=expect(promise).rejects.toMatchObject({code:'PADDLE_ABORT'});
  await vi.waitFor(()=>expect(f.createWorker).toHaveBeenCalledTimes(1));
  expect(f.createWorker.mock.calls[0][0].origin).toBe(location.origin);
  expect(globalThis.createImageBitmap).toHaveBeenCalledWith(photo);
  controller.abort();await rejection;expect(f.terminate).toHaveBeenCalledOnce();
 });
 it('rejects pre-aborted requests without loading the SDK or photo',async()=>{
  const controller=new AbortController();controller.abort();const loadSdk=vi.fn();
  await expect(readPaddleReceipt(new Blob(),{signal:controller.signal,loadSdk})).rejects.toMatchObject({code:'PADDLE_ABORT'});
  expect(loadSdk).not.toHaveBeenCalled();
 });
});

const detected=(lines)=>({items:lines.map((text,index)=>({text,score:.95,poly:[[10,index*50],[250,index*50],[250,index*50+20],[10,index*50+20]]}))});
it('retries incomplete receipts at bounded detail and selects only a reconciled whole candidate',async()=>{
 const f=fixture(),photo=new Blob(['fictional']);
 const predict=vi.fn().mockResolvedValueOnce([detected(['NORMA','Brot 1,00 A','SUMME 3,00'])]).mockResolvedValueOnce([detected(['NORMA','Brot 1,00 A','Milch 2,00 A','SUMME 3,00'])]);
 f.create.mockImplementation(async options=>{options.worker.createWorker();return {predict};});
 const result=await readPaddleReceipt(photo,f);
 expect(result.stage).toBe('detail');expect(result.diagnostics.stages.map(s=>[s.stage,s.lineCount,s.reconciled])).toEqual([['standard',1,false],['detail',2,true]]);
 expect(predict.mock.calls.map(c=>c[1].textDetLimitSideLen)).toEqual([736,1280]);expect(f.terminate).toHaveBeenCalledOnce();
});
it('cancels the worker during detail retry and does not return the earlier draft',async()=>{
 const f=fixture(),controller=new AbortController();
 const predict=vi.fn().mockResolvedValueOnce([detected(['NORMA','Brot 1,00 A','SUMME 3,00'])]).mockImplementationOnce(()=>new Promise(()=>{}));
 f.create.mockImplementation(async options=>{options.worker.createWorker();return {predict};});
 const result=readPaddleReceipt(new Blob(['fictional']),{...f,signal:controller.signal});const rejection=expect(result).rejects.toMatchObject({code:'PADDLE_ABORT'});
 await vi.waitFor(()=>expect(predict).toHaveBeenCalledTimes(2));controller.abort();await rejection;expect(f.terminate).toHaveBeenCalledOnce();
});


it('bounds a stalled offline availability fetch and propagates cancellation',async()=>{
 const f=fixture();
 vi.stubGlobal('Worker',class {});
 const fetchImpl=vi.fn((_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true})));
 expect(await paddleReaderAvailable({fetchImpl,timeoutMs:10})).toBe(false);expect(fetchImpl).toHaveBeenCalledOnce();
 const controller=new AbortController(),pending=paddleReaderAvailable({fetchImpl,signal:controller.signal});controller.abort();expect(await pending).toBe(false);
 expect(f.createWorker).not.toHaveBeenCalled();
});
