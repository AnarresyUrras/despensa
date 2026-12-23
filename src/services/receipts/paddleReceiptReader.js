import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';
import { preferPaddleCandidate } from './paddleReceiptSelection.js';
const VERSION='0.4.2';
const FEATURE_ENABLED=import.meta.env?.VITE_PADDLE_OCR!=='false';
const assetRoot=base=>new URL((base??import.meta.env?.BASE_URL??'/')+'paddle-ocr/',globalThis.location.origin);
export function paddleReaderCompatible(){
 return FEATURE_ENABLED&&typeof Worker==='function'&&typeof WebAssembly==='object'&&typeof OffscreenCanvas==='function'&&typeof createImageBitmap==='function';
}
export async function paddleReaderAvailable({signal,fetchImpl=fetch,base,timeoutMs=6000}={}){
 if(!paddleReaderCompatible()||signal?.aborted)return false;
 const controller=new AbortController();const abort=()=>controller.abort();
 signal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(abort,timeoutMs);
 try{
  const root=assetRoot(base);if(root.origin!==location.origin)return false;
  const response=await fetchImpl(new URL('manifest.json',root),{signal:controller.signal,cache:'no-store',credentials:'same-origin'});
  const data=response.ok?await response.json():null;
  return !controller.signal.aborted&&data?.available===true&&data.version===VERSION;
 }catch{return false;}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
const error=code=>Object.assign(new Error('Experimental receipt OCR unavailable'),{code});
export function readPaddleReceipt(photo,{signal,timeoutMs=90000,base,createWorker=url=>new Worker(url,{type:'module'}),loadSdk=()=>import('@paddleocr/paddleocr-js')}={}){
 if(signal?.aborted)return Promise.reject(error('PADDLE_ABORT'));
 return new Promise((resolve,reject)=>{
  let worker,timer,settled=false,bitmap,input,best;
  const started=performance.now(),stages=[],alternatives=[];
  const resultWithDiagnostics=()=>({...best,alternatives:alternatives.filter(candidate=>candidate.stage!==best.stage),diagnostics:{engine:'paddle-tiny',totalMs:Math.round(performance.now()-started),selected:best.stage,stages:[...stages]}});
  const finish=(failure,result)=>{
   if(settled)return;
   settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   worker?.terminate();bitmap?.close();input?.close();
   if(failure)reject(error(failure));else resolve(result);
  };
  const abort=()=>finish('PADDLE_ABORT');
  signal?.addEventListener('abort',abort,{once:true});
  timer=setTimeout(()=>{if(best){stages.push({stage:'timeout',status:'error'});finish(null,resultWithDiagnostics());}else finish('PADDLE_TIMEOUT');},timeoutMs);
  void (async()=>{
   try{
    const root=assetRoot(base);if(root.origin!==location.origin)throw Error('Invalid OCR asset origin');
    const assets=new URL(VERSION+'/',root);
    const [{PaddleOCR},{paddleReceiptText,paddlePerspectiveText}]=await Promise.all([loadSdk(),import('./paddleReceiptText.js')]);
    if(settled)return;
    bitmap=await createImageBitmap(photo);
    if(settled){bitmap.close();return;}
    const engine=await PaddleOCR.create({initialize:false,worker:{createWorker:()=>{
      if(settled)throw error('PADDLE_ABORT');
      worker=createWorker(new URL('worker.js',assets));return worker;
    }},textDetectionModelName:'PP-OCRv6_tiny_det',textRecognitionModelName:'PP-OCRv6_tiny_rec',
    textDetectionModelAsset:{url:new URL('models/PP-OCRv6_tiny_det.tar',assets).href},
    textRecognitionModelAsset:{url:new URL('models/PP-OCRv6_tiny_rec.tar',assets).href},
    textRecognitionBatchSize:1,ortOptions:{backend:'wasm',wasmPaths:new URL('ort/',assets).href,numThreads:1,simd:true}});
    if(settled)return;
    const tryPass=async(stage,maxSide,detLimit,detMax)=>{
      const stageStart=performance.now();
      const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
      const canvas=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
      canvas.getContext('2d',{alpha:false}).drawImage(bitmap,0,0,canvas.width,canvas.height);
      input=canvas.transferToImageBitmap();
      try{
        const [recognized]=await engine.predict(input,{textDetLimitSideLen:detLimit,textDetLimitType:'max',textDetMaxSideLimit:detMax});
        if(settled)return;
        const scores=recognized.items.map(item=>item.score).filter(Number.isFinite);
        const confidence=scores.length?Math.round(scores.reduce((sum,n)=>sum+n,0)/scores.length*100):null;
        const raw=paddleReceiptText(recognized.items),data={stage,width:canvas.width,height:canvas.height,detLimit,boxCount:recognized.items.length,confidence,ms:Math.round(performance.now()-stageStart)};
        const candidate={text:raw,confidence,engine:'paddle-tiny',stage};
        const parsed=parseReceiptOcr(candidate);
        if(raw.trim())alternatives.push(candidate);
        stages.push({...data,status:'ok',lineCount:parsed.items.length,reconciled:parsed.reconciled});
        if(raw.trim()&&(!best||preferPaddleCandidate(best,candidate)))best=candidate;
        if(!parsed.reconciled){
          const perspective=paddlePerspectiveText(recognized.items);
          if(perspective&&perspective!==raw){
            const alternate={...candidate,text:perspective,stage:stage+'-perspective'};
            const altParsed=parseReceiptOcr(alternate);
            alternatives.push(alternate);
            stages.push({...data,stage:alternate.stage,ms:0,status:'ok',lineCount:altParsed.items.length,reconciled:altParsed.reconciled});
            if(preferPaddleCandidate(candidate,alternate)&&(!best||preferPaddleCandidate(best,alternate)))best=alternate;
          }
        }
      }catch{if(!settled)stages.push({stage,status:'error',ms:Math.round(performance.now()-stageStart)});}
      finally{input?.close();input=null;}
    };
    await tryPass('standard',1536,736,960);
    if(!settled&&(!best||!parseReceiptOcr(best).reconciled))await tryPass('detail',2048,1280,1280);
    if(settled)return;
    if(!best)throw Error('Empty OCR');
    finish(null,resultWithDiagnostics());
   }catch{if(best)finish(null,resultWithDiagnostics());else finish('PADDLE_FAILED');}
  })();
 });
}
