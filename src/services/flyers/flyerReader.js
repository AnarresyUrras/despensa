import { verifiedManualFlyerMetadata } from '../../domain/newsletterOffers.js';
import { extractFlyerPage, inspectFlyerLayout, matchFlyerLayoutProfiles, validFlyerLayoutProfile, createFlyerLayoutProfile } from '../../domain/flyers/flyerEvidence.js';
import { paddleReaderAvailable } from '../receipts/paddleReceiptReader.js';

const error=code=>Object.assign(new Error('Flyer reader unavailable'),{code});
const safeFailureCode=cause=>typeof cause?.code==='string'&&['FLYER_FILE','FLYER_PAGE_LIMIT','FLYER_PAGE_SELECTION','FLYER_DIMENSIONS','FLYER_TIMEOUT','FLYER_OCR_UNAVAILABLE','FLYER_CANDIDATE_LIMIT','FLYER_PREVIEW'].includes(cause.code)?cause.code:'FLYER_READ_FAILED';
const check=signal=>{if(signal?.aborted)throw error('FLYER_ABORT');};
const root=()=>new URL((import.meta.env?.BASE_URL??'/')+'paddle-ocr/0.4.2/',location.origin);
const MAX_FILES=80,MAX_FILE=80*1024*1024,MAX_IMAGE=20*1024*1024;
export function selectFlyerPdfPages(count,requested){
  if(!Number.isSafeInteger(count)||count<1||count>200)throw error('FLYER_PAGE_LIMIT');
  if(requested===undefined){
    if(count>MAX_FILES)throw error('FLYER_PAGE_SELECTION');
    return Array.from({length:count},(_,i)=>i+1);
  }
  if(!Array.isArray(requested)||!requested.length||requested.length>MAX_FILES||new Set(requested).size!==requested.length||requested.some(p=>!Number.isSafeInteger(p)||p<1||p>count))throw error('FLYER_PAGE_SELECTION');
  return requested;
}
export function pdfFlyerBoxes(items,viewport){
  if(!Array.isArray(items)||items.length>12000)return [];
  return items.flatMap(item=>{
    if(typeof item.str!=='string'||!item.str.trim()||item.str.length>400||!Array.isArray(item.transform)||item.transform.length!==6||
      !item.transform.every(Number.isFinite)||Math.abs(item.transform[1])>.01||Math.abs(item.transform[2])>.01||
      !(item.width>0)||!(item.height>0))return [];
    const x=item.transform[4],y=item.transform[5];
    const [x0,y1]=viewport.convertToViewportPoint(x,y),[x1,y0]=viewport.convertToViewportPoint(x+item.width,y+item.height);
    return [{text:item.str,score:1,poly:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]}];
  });
}
function boundedSize(w,h){
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0||w>100000||h>100000||w*h>160000000)throw error('FLYER_DIMENSIONS');
  const scale=Math.min(1,2700/Math.max(w,h),Math.sqrt(4_000_000/(w*h)));
  return {width:Math.max(1,Math.floor(w*scale)),height:Math.max(1,Math.floor(h*scale))};
}
function stageTimeout(signal,work,ms,stop){
  return new Promise((resolve,reject)=>{
    let settled=false;
    const finish=(failure,value)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      if(failure){stop?.();reject(failure);}else resolve(value);
    };
    const abort=()=>finish(error('FLYER_ABORT'));
    const timer=setTimeout(()=>finish(error('FLYER_TIMEOUT')),ms);
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    Promise.resolve().then(work).then(value=>finish(null,value),failure=>finish(failure));
  });
}
function awaitLayoutDecision(signal,decide){
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal?.removeEventListener('abort',abort);reject(error('FLYER_ABORT'));};
    const finish=(failure,value)=>{signal?.removeEventListener('abort',abort);failure?reject(failure):resolve(value);};
    if(signal?.aborted){abort();return;}
    signal?.addEventListener('abort',abort,{once:true});
    Promise.resolve().then(decide).then(value=>finish(null,value),failure=>finish(failure));
  });
}
function previewData(canvas){
  const small=document.createElement('canvas'),scale=Math.min(1,1000/Math.max(canvas.width,canvas.height));
  small.width=Math.max(1,Math.round(canvas.width*scale));small.height=Math.max(1,Math.round(canvas.height*scale));
  try{
    small.getContext('2d',{alpha:false}).drawImage(canvas,0,0,small.width,small.height);
    const url=small.toDataURL('image/jpeg',.65);
    return url.length<=500_000?url:null;
  }finally{small.width=0;small.height=0;}
}
async function imageCanvas(file,signal){
  check(signal);
  const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const png=bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
  const jpg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const webp=String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
  if(!png&&!jpg&&!webp)throw error('FLYER_FILE');
  let bitmap;
  try{
    bitmap=await createImageBitmap(file);check(signal);
    const dimensions=boundedSize(bitmap.width,bitmap.height),canvas=document.createElement('canvas');
    canvas.width=dimensions.width;canvas.height=dimensions.height;
    const context=canvas.getContext('2d',{alpha:false});context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas;
  }finally{bitmap?.close();}
}
export async function readLocalFlyers(files,{metadata,pageNumbers,signal,onProgress,candidateLimit=1000,profiles=[],onLayout,onProfile,loadSdk=()=>import('@paddleocr/paddleocr-js'),loadPdf=()=>import('../pdf/pdfTextEngine.js')}={}){
  check(signal);
  metadata=verifiedManualFlyerMetadata(metadata);
  if(!metadata||!Array.isArray(files)||!files.length||files.length>MAX_FILES||
    files.some(f=>!f||typeof f.arrayBuffer!=='function'||!(f.size>0)||f.size>MAX_FILE)||
    files.reduce((n,f)=>n+f.size,0)>MAX_FILE||!Number.isSafeInteger(candidateLimit)||candidateLimit<1||candidateLimit>1000)throw error('FLYER_FILE');
  const pdf=files.length===1&&files[0].type==='application/pdf';
  if(!pdf&&(pageNumbers!==undefined||files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>MAX_IMAGE)))throw error('FLYER_FILE');
  let documentTask,worker,renderTask,stopped=false;
  const stop=()=>{stopped=true;try{renderTask?.cancel();}catch{/* best effort */}try{worker?.terminate();}catch{/* best effort */}};
  let taskDestroyed=null;
  const destroy=()=>{if(documentTask&&!taskDestroyed)taskDestroyed=Promise.resolve().then(()=>documentTask.destroy()).catch(()=>undefined);return taskDestroyed;};
  const abort=()=>{stop();void destroy();};
  signal?.addEventListener('abort',abort,{once:true});
  const pages=[], candidates=[];
  const usableProfiles=Array.isArray(profiles)?profiles.filter(validFlyerLayoutProfile).slice(0,12):[];
  let sourcePages=files.map((_,i)=>i+1),doc,stage='setup',currentPage=null,layoutAsked=false;
  try{
    if(pdf){
      stage='pdf';
      const bytes=new Uint8Array(await files[0].arrayBuffer());check(signal);
      if(!new TextDecoder().decode(bytes.subarray(0,1024)).includes('%PDF-'))throw error('FLYER_FILE');
      const engine=await loadPdf();check(signal);
      documentTask=engine.getDocument({data:bytes,isEvalSupported:false,stopAtErrors:true,disableFontFace:true,enableXfa:false,disableAutoFetch:true});
      doc=await stageTimeout(signal,()=>documentTask.promise,30000,abort);check(signal);
      sourcePages=selectFlyerPdfPages(doc.numPages,pageNumbers);
    }
    stage='ocr-setup';
    if(!await paddleReaderAvailable({signal}))throw error('FLYER_OCR_UNAVAILABLE');
    const assets=root();if(assets.origin!==location.origin)throw error('FLYER_OCR_UNAVAILABLE');
    const {PaddleOCR}=await loadSdk();check(signal);
    const engine=await stageTimeout(signal,()=>PaddleOCR.create({initialize:false,worker:{createWorker:()=>{
      if(stopped||signal?.aborted)throw error('FLYER_ABORT');
      worker=new Worker(new URL('worker.js',assets),{type:'module'});return worker;
    }},textDetectionModelName:'PP-OCRv6_tiny_det',textRecognitionModelName:'PP-OCRv6_tiny_rec',
      textDetectionModelAsset:{url:new URL('models/PP-OCRv6_tiny_det.tar',assets).href},textRecognitionModelAsset:{url:new URL('models/PP-OCRv6_tiny_rec.tar',assets).href},
      textRecognitionBatchSize:1,ortOptions:{backend:'wasm',wasmPaths:new URL('ort/',assets).href,numThreads:1,simd:true}}),60000,abort);
    for(const [index,number] of sourcePages.entries()){
      check(signal);currentPage=number;onProgress?.({current:index+1,total:sourcePages.length});
      let page,canvas,bitmap;
      try{
        let nativeItems=[];
        if(doc){
          stage='pdf-page';
          page=await stageTimeout(signal,()=>doc.getPage(number),30000,abort);check(signal);
          const initial=page.getViewport({scale:1}),fit=boundedSize(initial.width,initial.height);
          const scale=Math.min(2700/Math.max(initial.width,initial.height),Math.sqrt(4_000_000/(initial.width*initial.height)));
          const viewport=page.getViewport({scale:Number.isFinite(scale)&&scale>0?scale:fit.width/initial.width});
          canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.floor(viewport.width));canvas.height=Math.max(1,Math.floor(viewport.height));
          stage='pdf-render';
          renderTask=page.render({canvas,canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#fff'});
          await stageTimeout(signal,()=>renderTask.promise,30000,abort);renderTask=null;check(signal);
          stage='pdf-text';
          const content=await stageTimeout(signal,()=>page.getTextContent(),15000,abort);check(signal);
          nativeItems=pdfFlyerBoxes(content.items,viewport);
        }else {stage='image';canvas=await stageTimeout(signal,()=>imageCanvas(files[number-1],signal),30000,abort);}
        stage='ocr';check(signal);bitmap=await createImageBitmap(canvas);
        const [recognized]=await stageTimeout(signal,()=>engine.predict(bitmap,{textDetLimitSideLen:1600,textDetLimitType:'max',textDetMaxSideLimit:1600}),90000,abort);
        check(signal);
        stage='preview';const preview=previewData(canvas);if(!preview)throw error('FLYER_PREVIEW');
        const evidence={items:recognized?.items??[],nativeItems,width:canvas.width,height:canvas.height,page:number,metadata};
        // Release large render resources before waiting for a human decision.
        bitmap.close();bitmap=null;canvas.width=0;canvas.height=0;canvas=null;
        let layoutProfile=null,layoutReviewRequired=false;
        if(onLayout){
          stage='evidence';const sample=inspectFlyerLayout(evidence);
          if(sample?.boxes?.length){
            const matches=matchFlyerLayoutProfiles(sample,usableProfiles);
            if(matches?.length){layoutProfile=[...usableProfiles];onProfile?.({page:number,reused:true});}
            else{
              // Prefer a new, uncovered role pattern over asking for a pattern
              // already learned. At most three new patterns can be proposed on
              // one page; ambiguous evidence remains manual after that.
              for(let attempt=0;attempt<3;attempt++){
                const assigned=new Set((matchFlyerLayoutProfiles(sample,usableProfiles,{partial:true})??[]).flatMap(match=>Object.values(match)));
                const proposed=(sample.proposals??[]).find(proposal=>{
                  if(assigned.has(proposal.currentId))return false;
                  const candidate=createFlyerLayoutProfile(sample,proposal);
                  return candidate&&!usableProfiles.some(profile=>JSON.stringify(profile)===JSON.stringify(candidate));
                })??null;
                if(!proposed&&(attempt>0||layoutAsked||usableProfiles.length))break;
                layoutAsked=true;
                const decision=await awaitLayoutDecision(signal,()=>onLayout({sample:{...sample,proposed},preview}));check(signal);
                if(!validFlyerLayoutProfile(decision))break;
                if(usableProfiles.some(profile=>JSON.stringify(profile)===JSON.stringify(decision)))break;
                usableProfiles.unshift(decision);
                if(usableProfiles.length>12)usableProfiles.length=12;
                if(matchFlyerLayoutProfiles(sample,usableProfiles)?.length)break;
              }
              layoutProfile=[...usableProfiles];
              layoutReviewRequired=!matchFlyerLayoutProfiles(sample,usableProfiles)?.length;
            }
          }
        }
        stage='evidence';const rows=extractFlyerPage({...evidence,layoutProfile});
        if(candidates.length+rows.length>candidateLimit)throw error('FLYER_CANDIDATE_LIMIT');
        // Publish a page atomically, only once its visual evidence exists.
        candidates.push(...rows);pages.push({page:number,preview,...(layoutReviewRequired?{layoutReviewRequired:true}:{})});
      }finally{bitmap?.close();if(canvas){canvas.width=0;canvas.height=0;}if(!stopped){try{page?.cleanup();}catch{/* document cleanup still runs */}}}
      // Large PDF image caches can grow across pages even after page.cleanup().
      // Clear shared resources between small sequential groups (never while rendering).
      if(doc&&(index+1)%3===0&&index+1<sourcePages.length){
        stage='pdf-cleanup';currentPage=sourcePages[index+1];
        await stageTimeout(signal,()=>doc.cleanup(),30000,abort);
      }
    }
    return {metadata,candidates,pages};
  }catch(cause){
    check(signal);
    const code=safeFailureCode(cause),completed=new Set(pages.map(page=>page.page));
    const failure={code,stage,page:currentPage,remainingPages:sourcePages.filter(number=>!completed.has(number))};
    if(pages.length&&failure.remainingPages.length)return {metadata,candidates,pages,incomplete:failure};
    throw Object.assign(error(code),{failure});
  }
  finally{signal?.removeEventListener('abort',abort);stop();await destroy();}
}
