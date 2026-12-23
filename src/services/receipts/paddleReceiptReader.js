const VERSION='0.4.2';
const FEATURE_ENABLED=import.meta.env?.VITE_PADDLE_OCR!=='false';
const assetRoot=base=>new URL((base??import.meta.env?.BASE_URL??'/')+'paddle-ocr/',globalThis.location.origin);
export function paddleReaderCompatible(){
 return FEATURE_ENABLED&&typeof Worker==='function'&&typeof WebAssembly==='object'&&typeof OffscreenCanvas==='function'&&typeof createImageBitmap==='function';
}
export async function paddleReaderAvailable({signal,fetchImpl=fetch,base}={}){
 if(!paddleReaderCompatible())return false;
 try{
  const root=assetRoot(base);if(root.origin!==location.origin)return false;
  const response=await fetchImpl(new URL('manifest.json',root),{signal,cache:'no-store',credentials:'same-origin'});
  const data=response.ok?await response.json():null;
  return data?.available===true&&data.version===VERSION;
 }catch{return false;}
}
const error=code=>Object.assign(new Error('Experimental receipt OCR unavailable'),{code});
export function readPaddleReceipt(photo,{signal,timeoutMs=90000,base,createWorker=url=>new Worker(url,{type:'module'}),loadSdk=()=>import('@paddleocr/paddleocr-js')}={}){
 if(signal?.aborted)return Promise.reject(error('PADDLE_ABORT'));
 return new Promise((resolve,reject)=>{
  let worker,timer,settled=false,bitmap,input;
  const finish=(failure,result)=>{
   if(settled)return;
   settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   worker?.terminate();bitmap?.close();input?.close();
   if(failure)reject(error(failure));else resolve(result);
  };
  const abort=()=>finish('PADDLE_ABORT');
  signal?.addEventListener('abort',abort,{once:true});
  timer=setTimeout(()=>finish('PADDLE_TIMEOUT'),timeoutMs);
  void (async()=>{
   try{
    const root=assetRoot(base);if(root.origin!==location.origin)throw Error('Invalid OCR asset origin');
    const assets=new URL(VERSION+'/',root);
    const [{PaddleOCR},{paddleReceiptText}]=await Promise.all([loadSdk(),import('./paddleReceiptText.js')]);
    if(settled)return;
    bitmap=await createImageBitmap(photo);
    if(settled){bitmap.close();return;}
    const scale=Math.min(1,1536/Math.max(bitmap.width,bitmap.height));
    const canvas=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
    canvas.getContext('2d',{alpha:false}).drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();bitmap=null;
    const engine=await PaddleOCR.create({initialize:false,worker:{createWorker:()=>{
      if(settled)throw error('PADDLE_ABORT');
      worker=createWorker(new URL('worker.js',assets));return worker;
    }},textDetectionModelName:'PP-OCRv6_tiny_det',textRecognitionModelName:'PP-OCRv6_tiny_rec',
    textDetectionModelAsset:{url:new URL('models/PP-OCRv6_tiny_det.tar',assets).href},
    textRecognitionModelAsset:{url:new URL('models/PP-OCRv6_tiny_rec.tar',assets).href},
    textRecognitionBatchSize:1,ortOptions:{backend:'wasm',wasmPaths:new URL('ort/',assets).href,numThreads:1,simd:true}});
    if(settled)return;
    input=canvas.transferToImageBitmap();
    const [recognized]=await engine.predict(input,{textDetLimitSideLen:736,textDetLimitType:'max',textDetMaxSideLimit:960});
    if(settled)return;
    const text=paddleReceiptText(recognized.items);
    const scores=recognized.items.map(item=>item.score).filter(Number.isFinite);
    const confidence=scores.length?Math.round(scores.reduce((sum,n)=>sum+n,0)/scores.length*100):null;
    if(!text.trim())throw Error('Empty OCR');
    finish(null,{text,confidence,engine:'paddle-tiny'});
   }catch{finish('PADDLE_FAILED');}
  })();
 });
}
