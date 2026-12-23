import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stagePaddleAssets, validateModel, MODEL_ARCHIVES, VERSION, requirePaddleAssets } from './prepare-paddle-ocr-assets.mjs';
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
