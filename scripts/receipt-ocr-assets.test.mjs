import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { stageReceiptOcrAssets } from './prepare-receipt-ocr-assets.mjs';
import { receiptOcrWorkerOptions } from '../src/services/receipts/receiptOcrAssets.js';
import { recognizeReceipt } from '../src/services/receipts/ocrService.js';

const variants = ['', '-lstm', '-simd', '-simd-lstm', '-relaxedsimd', '-relaxedsimd-lstm'];
const coreFiles = variants.flatMap(variant => [`tesseract-core${variant}.wasm.js`, `tesseract-core${variant}.wasm`]);

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'receipt-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dirs = Object.fromEntries(['engineDir', 'coreDir', 'languageDir', 'outputDir'].map(name => [name, join(root, name)]));
  const put = async (directory, file, value = file) => {
    const path = join(directory, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, value);
  };
  await put(dirs.engineDir, 'dist/worker.min.js');
  await put(dirs.engineDir, 'dist/worker.min.js.LICENSE.txt');
  await put(dirs.engineDir, 'LICENSE.md');
  await put(dirs.coreDir, 'LICENSE');
  for (const file of coreFiles) await put(dirs.coreDir, file);
  await put(dirs.languageDir, '4.0.0_best_int/deu.traineddata.gz');
  await put(dirs.languageDir, '4.0.0/deu.traineddata.gz', 'wrong model');
  await put(dirs.languageDir, 'package.json', '{"license":"MIT"}');
  await put(dirs.outputDir, 'obsolete.js');
  return dirs;
}

test('copies the installed worker, all six core variants and the unchanged German model', async t => {
  const dirs = await fixture(t);
  await stageReceiptOcrAssets(dirs);
  assert.deepEqual((await readdir(join(dirs.outputDir, 'core'))).sort(), coreFiles.sort());
  assert.equal(await readFile(join(dirs.outputDir, 'worker.min.js'), 'utf8'), 'dist/worker.min.js');
  assert.equal(await readFile(join(dirs.outputDir, 'lang/deu.traineddata.gz'), 'utf8'), '4.0.0_best_int/deu.traineddata.gz');
  assert.equal(await readFile(join(dirs.outputDir, 'licenses/tesseract.js.txt'), 'utf8'), 'LICENSE.md');
  assert.equal(await readFile(join(dirs.outputDir, 'licenses/tesseract.js-core.txt'), 'utf8'), 'LICENSE');
  assert.ok(!(await readdir(dirs.outputDir)).includes('obsolete.js'));
});

test('a missing core variant fails preparation rather than publishing an incomplete set', async t => {
  const dirs = await fixture(t);
  await rm(join(dirs.coreDir, 'tesseract-core-relaxedsimd-lstm.wasm.js'));
  await assert.rejects(stageReceiptOcrAssets(dirs), /tesseract-core-relaxedsimd-lstm/);
  assert.equal(await readFile(join(dirs.outputDir, 'obsolete.js'), 'utf8'), 'obsolete.js');
});

test('missing or empty German data fails rather than falling back to another model', async t => {
  const dirs = await fixture(t);
  const model = join(dirs.languageDir, '4.0.0_best_int/deu.traineddata.gz');
  await rm(model);
  await assert.rejects(stageReceiptOcrAssets(dirs), /deu\.traineddata/);
  await writeFile(model, '');
  await assert.rejects(stageReceiptOcrAssets(dirs), /deu\.traineddata/);
});

test('uses local paths with the Vite base, including subdirectory deployment', () => {
  for (const base of ['/', '/despensa/', './']) {
    assert.deepEqual(receiptOcrWorkerOptions(base), {
      workerPath: `${base}ocr/worker.min.js`, corePath: `${base}ocr/core`,
      langPath: `${base}ocr/lang`, workerBlobURL: false
    });
  }
});

test('passes the same local resource options to the structured and recovery workers', async () => {
  const calls = [];
  const worker = { setParameters: async () => {}, recognize: async () => { throw new Error('structured failure'); }, terminate: async () => {} };
  const basic = { ...worker, recognize: async () => ({ data: { text: 'MILCH 1,49', confidence: 90 } }) };
  const photo = new Blob(['fixture']);
  const result = await recognizeReceipt(photo, { prepare: async () => photo, loadEngine: async () => ({
    createWorker: async (...args) => { calls.push(args); return calls.length === 1 ? worker : basic; }
  }) });
  assert.equal(result.text, 'MILCH 1,49');
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ['deu', 1, receiptOcrWorkerOptions()]));
});
