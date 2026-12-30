import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { stagePaddleAssets, loadModel, validateModel, MODEL_ARCHIVES, VERSION, requirePaddleAssets } from './prepare-paddle-ocr-assets.mjs';
test('model downloads are verified and unavailability fails closed without blocking Tesseract', async () => {
 assert.throws(()=>validateModel(Buffer.alloc(MODEL_ARCHIVES[0][1]),MODEL_ARCHIVES[0]),/Unverified/);
 const outputDir=await mkdtemp(join(tmpdir(),'paddle-assets-'));
 try {
  assert.equal(await stagePaddleAssets({outputDir,enabled:false}),false);
  assert.deepEqual(JSON.parse(await readFile(join(outputDir,'manifest.json'))),{available:false,version:VERSION});
  let requests=0;assert.equal(await stagePaddleAssets({outputDir,fetchModel:async()=>{requests++;return {ok:false};}}),false);
  assert.equal(requests,2);assert.deepEqual(JSON.parse(await readFile(join(outputDir,'manifest.json'))),{available:false,version:VERSION});
 }finally{await rm(outputDir,{recursive:true,force:true});}
});
test('GitHub Actions requires assets, ordinary and Vercel builds fail closed',()=>{
 assert.equal(requirePaddleAssets({GITHUB_ACTIONS:'true'}),true);
 assert.equal(requirePaddleAssets({PADDLE_OCR_REQUIRE_ASSETS:'true'}),true);
 assert.equal(requirePaddleAssets({CI:'true',VERCEL:'1'}),false);
 assert.equal(requirePaddleAssets({}),false);
});

const fixtureBytes=Buffer.from('synthetic pinned model archive');
const fixtureModel=['test-model',fixtureBytes.length,createHash('sha256').update(fixtureBytes).digest('hex')];
const fixtureName=fixtureModel[0]+'.tar';
const fixtureResponse=bytes=>({ok:true,arrayBuffer:async()=>bytes});
const wait=async()=>{};
async function withModelDirs(run){
 const root=await mkdtemp(join(tmpdir(),'paddle-model-cache-'));
 try{
  const output=join(root,'public'),cacheDir=join(root,'cache'),sourceDir=join(root,'source');
  await Promise.all([output,cacheDir,sourceDir].map(dir=>mkdir(dir)));
  await run({output,cacheDir,sourceDir,root});
 }finally{await rm(root,{recursive:true,force:true});}
}

test('cold cache obtains only the pinned archive from the official source; warm cache requires no network',async()=>{
 await withModelDirs(async({output,cacheDir})=>{
  let requests=0;
  const bytes=await loadModel(output,fixtureModel,{cacheDir,fetchModel:async(url,options)=>{
   requests++;
   assert.equal(url,'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/test-model_onnx_infer.tar');
   assert.equal(options.redirect,'error');
   assert.ok(options.signal instanceof AbortSignal);
   return fixtureResponse(fixtureBytes);
  }});
  assert.deepEqual(bytes,fixtureBytes);
  assert.equal(requests,1);
  // CI saves only the two verified archives after successful preparation.
  await writeFile(join(cacheDir,fixtureName),bytes);
  const warm=await loadModel(output,fixtureModel,{cacheDir,fetchModel:async()=>{assert.fail('Warm verified cache must not download');}});
  assert.deepEqual(warm,fixtureBytes);
 });
});

test('same-length cache corruption, non-regular files and wrong publisher bytes never become trusted',async()=>{
 await withModelDirs(async({output,cacheDir})=>{
  const corrupt=Buffer.alloc(fixtureBytes.length);
  const cached=join(cacheDir,fixtureName);
  await writeFile(cached,corrupt);
  let downloads=0;
  assert.deepEqual(await loadModel(output,fixtureModel,{cacheDir,fetchModel:async()=>{downloads++;return fixtureResponse(fixtureBytes);}}),fixtureBytes);
  assert.equal(downloads,1);
  assert.deepEqual(await readFile(cached),corrupt,'advisory cache is not rewritten by the application');
  await assert.rejects(loadModel(output,fixtureModel,{cacheDir,fetchModel:async()=>fixtureResponse(corrupt)}),/Unverified PaddleOCR model archive/);
  await rm(cached);
  await mkdir(cached);
  downloads=0;
  assert.deepEqual(await loadModel(output,fixtureModel,{cacheDir,fetchModel:async()=>{downloads++;return fixtureResponse(fixtureBytes);}}),fixtureBytes);
  assert.equal(downloads,1,'a non-regular cache entry is rejected');
 });
});

test('a symlink is not accepted as a cache archive',async t=>{
 await withModelDirs(async({output,cacheDir,root})=>{
  const alias=join(root,'alias'),cached=join(cacheDir,fixtureName);
  await writeFile(alias,fixtureBytes);
  try{await symlink(alias,cached);}catch(error){
   if(process.platform==='win32'&&error.code==='EPERM'){t.skip('Windows runner does not allow symlinks');return;}
   throw error;
  }
  let downloads=0;
  assert.deepEqual(await loadModel(output,fixtureModel,{cacheDir,fetchModel:async()=>{downloads++;return fixtureResponse(fixtureBytes);}}),fixtureBytes);
  assert.equal(downloads,1);
 });
});

test('verified prior output is preferred to an advisory cache; explicit imports are strict',async()=>{
 await withModelDirs(async({output,cacheDir,sourceDir})=>{
  await writeFile(join(output,fixtureName),fixtureBytes);
  const noNetwork=async()=>{assert.fail('must not fetch')};
  assert.deepEqual(await loadModel(output,fixtureModel,{cacheDir,fetchModel:noNetwork}),fixtureBytes);
  await writeFile(join(sourceDir,fixtureName),Buffer.alloc(fixtureBytes.length));
  await assert.rejects(loadModel(output,fixtureModel,{sourceDir,cacheDir,fetchModel:noNetwork}),/Unverified PaddleOCR model archive/);
 });
});

test('cold download retries transient network or 503 once, but not HTTP 404 or hash mismatches',async()=>{
 await withModelDirs(async({output,cacheDir})=>{
  for(const firstFailure of [async()=>{throw new Error('test timeout');},async()=>({ok:false,status:503})]){
   let attempts=0;
   assert.deepEqual(await loadModel(output,fixtureModel,{cacheDir,wait,fetchModel:async()=>{
    attempts++;
    return attempts===1?firstFailure():fixtureResponse(fixtureBytes);
   }}),fixtureBytes);
   assert.equal(attempts,2);
  }
  let attempts=0;
  await assert.rejects(loadModel(output,fixtureModel,{cacheDir,wait,fetchModel:async()=>{attempts++;throw new Error('test timeout');}}),/after 2 attempts/);
  assert.equal(attempts,2);
  attempts=0;
  await assert.rejects(loadModel(output,fixtureModel,{cacheDir,wait,fetchModel:async()=>{attempts++;return {ok:false,status:404};}}),/HTTP 404/);
  assert.equal(attempts,1);
  attempts=0;
  await assert.rejects(loadModel(output,fixtureModel,{cacheDir,wait,fetchModel:async()=>{attempts++;return fixtureResponse(Buffer.alloc(fixtureBytes.length));}}),/Unverified PaddleOCR model archive/);
  assert.equal(attempts,1);
 });
});

test('unverified runner cache and failed publisher verification never publish an available manifest',async()=>{
 await withModelDirs(async({output,cacheDir})=>{
  const modelDir=join(output,VERSION,'models');
  await mkdir(modelDir,{recursive:true});
  await writeFile(join(modelDir,'stale.tar'),'stale');
  for(const [name,size] of MODEL_ARCHIVES)await writeFile(join(cacheDir,name+'.tar'),Buffer.alloc(size));
  assert.equal(await stagePaddleAssets({
   outputDir:output,cacheDir,wait,
   fetchModel:async()=>fixtureResponse(Buffer.alloc(1))
  }),false);
  assert.deepEqual(JSON.parse(await readFile(join(output,'manifest.json'))),{available:false,version:VERSION});
  await assert.rejects(stat(join(output,VERSION)),{code:'ENOENT'});
 });
});

test('each GitHub build workflow requires verified provisioning and caches only pinned archives',async()=>{
 const action=yaml.load(await readFile(new URL('../.github/actions/verified-paddle-models/action.yml',import.meta.url),'utf8'));
 const [restore,provision,seed,save]=action.runs.steps;
 assert.equal(action.runs.using,'composite');
 assert.equal(restore.id,'restore');
 assert.match(restore.uses,/^actions\/cache\/restore@[a-f0-9]{40}$/);
 assert.match(save.uses,/^actions\/cache\/save@[a-f0-9]{40}$/);
 assert.equal(restore.with['restore-keys'],undefined);
 assert.equal(restore.with.key,save.with.key);
 assert.match(restore.with.key,/hashFiles\('scripts\/prepare-paddle-ocr-assets.mjs'\)/);
 assert.equal(restore.with.path,save.with.path);
 const cacheFiles=restore.with.path.trim().split('\n');
 assert.equal(cacheFiles.length,MODEL_ARCHIVES.length);
 for(const [name] of MODEL_ARCHIVES)assert.ok(cacheFiles.some(path=>path.endsWith('/squiroo-paddle-models/'+name+'.tar')));
 assert.equal(provision.env.PADDLE_OCR_REQUIRE_ASSETS,'true');
 assert.equal(provision['continue-on-error'],undefined);
 assert.equal(provision.run,'node scripts/prepare-paddle-ocr-assets.mjs');
 assert.equal(seed.id,'seed');
 assert.equal(seed.if,"steps.restore.outputs.cache-hit != 'true'");
 assert.equal(save.if,"steps.seed.outcome == 'success'");
 for(const path of ['ci','cloud-e2e','v2-benchmark','v2-focused','v2-preflight']){
  const workflow=yaml.load(await readFile(new URL('../.github/workflows/'+path+'.yml',import.meta.url),'utf8'));
  for(const job of Object.values(workflow.jobs)){
   const index=job.steps.findIndex(step=>step.uses==='./.github/actions/verified-paddle-models');
   assert.ok(index>0,`${path}: verify cached assets before validation`);
   assert.equal(job.steps[index-1].run,'npm ci');
   assert.equal(job.steps[index]['continue-on-error'],undefined);
  }
 }
});
