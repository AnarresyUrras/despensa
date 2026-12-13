import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Tesseract 7 chooses a compatible core at runtime. Include the Relaxed SIMD
// variants as well as the traditional SIMD and scalar variants.
const variants = ['', '-lstm', '-simd', '-simd-lstm', '-relaxedsimd', '-relaxedsimd-lstm'];
const coreFiles = variants.flatMap(variant => [`tesseract-core${variant}.wasm.js`, `tesseract-core${variant}.wasm`]);

export async function stageReceiptOcrAssets({ engineDir, coreDir, languageDir, outputDir }) {
  const files = [
    [join(engineDir, 'dist/worker.min.js'), 'worker.min.js'],
    [join(engineDir, 'dist/worker.min.js.LICENSE.txt'), 'worker.min.js.LICENSE.txt'],
    [join(engineDir, 'LICENSE.md'), 'licenses/tesseract.js.txt'],
    [join(coreDir, 'LICENSE'), 'licenses/tesseract.js-core.txt'],
    ...coreFiles.map(file => [join(coreDir, file), `core/${file}`]),
    [join(languageDir, '4.0.0_best_int/deu.traineddata.gz'), 'lang/deu.traineddata.gz'],
    [join(languageDir, 'package.json'), 'licenses/deu-package.json']
  ];
  for (const file of await readdir(languageDir)) {
    if (/^(?:LICENSE|NOTICE|README)(?:\.[\w-]+)?$/i.test(file)) {
      files.push([join(languageDir, file), `licenses/deu-${file}`]);
    }
  }
  // Check all required files before touching the previous generated output.
  for (const [source] of files) {
    const info = await stat(source);
    if (!info.isFile() || info.size === 0) throw new Error(`Missing or empty OCR asset: ${source}`);
  }
  await rm(outputDir, { recursive: true, force: true });
  for (const [source, relative] of files) {
    const target = join(outputDir, relative);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
  }
  return files.length;
}

// Resolve the core from Tesseract's own installed dependency tree, not an
// independently chosen version. npm ci verifies the lockfile integrity.
async function main() {
  const require = createRequire(import.meta.url);
  const engineManifest = require.resolve('tesseract.js/package.json');
  const engineRequire = createRequire(engineManifest);
  const count = await stageReceiptOcrAssets({
    engineDir: dirname(engineManifest),
    coreDir: dirname(engineRequire.resolve('tesseract.js-core/package.json')),
    languageDir: dirname(require.resolve('@tesseract.js-data/deu/package.json')),
    outputDir: fileURLToPath(new URL('../public/ocr/', import.meta.url))
  });
  console.log(`Prepared ${count} local receipt OCR assets.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
