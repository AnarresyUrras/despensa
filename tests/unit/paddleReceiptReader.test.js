// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { readPaddleReceipt } from '../../src/services/receipts/paddleReceiptReader.js';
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
