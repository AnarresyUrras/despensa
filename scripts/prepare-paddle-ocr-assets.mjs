import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile, rm, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const VERSION = '0.4.2';
export const requirePaddleAssets=env=>env.GITHUB_ACTIONS==='true'||env.PADDLE_OCR_REQUIRE_ASSETS==='true';
export const MODEL_ARCHIVES = Object.freeze([
  ['PP-OCRv6_tiny_det',1792000,'ff6ab415b0a6e0c488550f2fb5d5046f1719848df220b2dc21b56402a65bc05d'],
  ['PP-OCRv6_tiny_rec',4526080,'1e13b22717b1edd89d4cde4fda272b6c17d5b505c97c2baea99da1a3a2d54b29']
]);
const base='https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';
const root=fileURLToPath(new URL('../',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function validateModel(bytes,[,size,hash]){
 if(bytes.length!==size||sha(bytes)!==hash)throw Error('Unverified PaddleOCR model archive');return bytes;
}
async function loadModel(output,model,sourceDir,fetchModel){
 const name=model[0]+'.tar';if(sourceDir)return validateModel(await readFile(join(sourceDir,name)),model);
 try{return validateModel(await readFile(join(output,name)),model);}catch{/* missing or stale */}
 const response=await fetchModel(base+model[0]+'_onnx_infer.tar',{signal:AbortSignal.timeout(45000),redirect:'error'});
 if(!response.ok)throw Error('PaddleOCR model download unavailable');return validateModel(Buffer.from(await response.arrayBuffer()),model);
}
const runtimeFiles=[['ort-wasm-simd-threaded.jsep.wasm','2e0a3d0e3f6b7c13ecfaba38c13691fd19c9ed470e72f9d7d8416ca59ab6dbcd'],['ort-wasm-simd-threaded.jsep.mjs','9a99acd12acc495184c9ea4d458ac9424f8180aacfbc7b8371ed64f9351e4a81']];
export async function stagePaddleAssets({outputDir,sourceDir,runtimeDir,workerFile,licensesDir,dependencyLicenses=[],enabled=true,fetchModel=fetch}={}){
 const versionDir=join(outputDir,VERSION),modelsDir=join(versionDir,'models');await mkdir(outputDir,{recursive:true});
 await writeFile(join(outputDir,'manifest.json'),JSON.stringify({available:false,version:VERSION}));
 if(!enabled){await rm(versionDir,{recursive:true,force:true});return false;}
 try{
  const models=await Promise.all(MODEL_ARCHIVES.map(model=>loadModel(modelsDir,model,sourceDir,fetchModel)));
  const runtime=await Promise.all(runtimeFiles.map(async([name,hash])=>{const bytes=await readFile(join(runtimeDir,name));if(sha(bytes)!==hash)throw Error('Unverified ONNX Runtime asset');return bytes;}));
  const worker=await readFile(workerFile);if(sha(worker)!=='477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52')throw Error('Unverified SDK worker');
  const ortDir=join(versionDir,'ort'),targetLicenses=join(versionDir,'licenses');await Promise.all([modelsDir,ortDir,targetLicenses].map(dir=>mkdir(dir,{recursive:true})));
  for(let i=0;i<models.length;i++)await writeFile(join(modelsDir,MODEL_ARCHIVES[i][0]+'.tar'),models[i]);
  await writeFile(join(versionDir,'worker.js'),worker);
  for(let i=0;i<runtime.length;i++)await writeFile(join(ortDir,runtimeFiles[i][0]),runtime[i]);
  const licenses=(await readdir(licensesDir)).filter(name=>name.startsWith('paddle'));if(!licenses.length)throw Error('Missing PaddleOCR licenses');
  for(const name of licenses)await copyFile(join(licensesDir,name),join(targetLicenses,name));
  for(const [source,name] of dependencyLicenses)await copyFile(source,join(targetLicenses,name));
  await writeFile(join(outputDir,'manifest.json'),JSON.stringify({available:true,version:VERSION}));return true;
 }catch{await rm(versionDir,{recursive:true,force:true});console.warn('Experimental PaddleOCR reader unavailable; regular receipt OCR remains enabled.');return false;}
}
async function main(){
 const require=createRequire(import.meta.url),runtimeDir=dirname(require.resolve('onnxruntime-web')),openCvDir=dirname(require.resolve('@techstark/opencv-js/package.json')),yamlDir=dirname(require.resolve('js-yaml/package.json'));
 const ok=await stagePaddleAssets({outputDir:join(root,'public/paddle-ocr'),sourceDir:process.env.PADDLE_OCR_MODEL_DIR,runtimeDir,workerFile:fileURLToPath(new URL('./assets/worker-entry-C9UNuyOJ.js',import.meta.resolve('@paddleocr/paddleocr-js'))),licensesDir:join(root,'docs/licenses'),dependencyLicenses:[[join(openCvDir,'LICENSE'),'opencv-LICENSE.txt'],[join(yamlDir,'LICENSE'),'js-yaml-LICENSE.txt']],enabled:process.env.VITE_PADDLE_OCR!=='false'});
 if(!ok&&requirePaddleAssets(process.env))throw Error('Verified PaddleOCR assets are required for this validation run.');
 console.log(ok?'Prepared verified local experimental PaddleOCR assets.':'PaddleOCR experimental reader unavailable.');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
