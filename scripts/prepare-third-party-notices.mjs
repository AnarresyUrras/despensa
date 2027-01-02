import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// This is intentionally a conservative lockfile inventory, not a claim that
// every transitive package is emitted by Vite or that every licence is settled.
const packagePattern = /^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/;
const noticePattern = /^(?:licen[cs]e(?:[-_.][a-z0-9_-]+)?|notice(?:[-_.][a-z0-9_-]+)?|copying(?:[-_.][a-z0-9_-]+)?|copyright(?:[-_.][a-z0-9_-]+)?|third[-_ ]?party[-_ ]?(?:notices?|licen[cs]es?))(?:\.(?:txt|md|rst|markdown))?$/i;
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const relativeLink = path => path.split('/').map(encodeURIComponent).join('/');

async function present(path) {
  try { return (await stat(path)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

const supplemental = {
  'node_modules/@paddleocr/paddleocr-js@0.4.2': ['paddleocr-apache-2.0.txt', 'paddle-NOTICE.txt'],
  'node_modules/onnxruntime-web@1.24.3': ['paddle-onnxruntime-MIT.txt', 'paddle-onnxruntime-third-party.txt'],
  'node_modules/onnxruntime-common@1.24.3': ['paddle-onnxruntime-MIT.txt', 'paddle-onnxruntime-third-party.txt'],
  'node_modules/clipper-lib@6.4.2': ['paddle-clipper-boost.txt'],
  // Upstream naptha/tessdata and Tesseract tessdata_best provide Apache-2.0
  // model data; the separately packaged npm wrapper declares MIT. Do not
  // silently relabel the model or assert that the missing wrapper notice is found.
  'node_modules/@tesseract.js-data/deu@1.0.0': ['tesseract-traineddata-NOTICE.txt', 'tesseract-traineddata-apache-2.0.txt']
};

export async function stageThirdPartyNotices({ projectRoot, outputDir }) {
  const lock = JSON.parse(await readFile(join(projectRoot, 'package-lock.json'), 'utf8'));
  if (!lock.packages || typeof lock.packages !== 'object') throw new Error('Missing package lockfile inventory');
  const files = [];
  const packages = [];
  const addNotice = (source, target) => {
    files.push({ source, target });
    return target;
  };
  for (const [path, metadata] of Object.entries(lock.packages)) {
    if (!path || metadata.dev || metadata.link) continue;
    if (!packagePattern.test(path) || path.split('/').some(part => part === '.' || part === '..')) throw new Error('Unexpected lockfile package path');
    const base = join(projectRoot, path);
    const name = path.split('node_modules/').at(-1);
    const installedManifest = join(base, 'package.json');
    if (!await present(installedManifest)) {
      if (!metadata.optional) throw new Error('Missing installed runtime package: ' + name);
      packages.push({ path, name, version: metadata.version, license: metadata.license ?? 'not declared', status: 'optional-not-installed', notices: [] });
      continue;
    }
    const installed = JSON.parse(await readFile(installedManifest, 'utf8'));
    if (installed.version !== metadata.version) throw new Error('Installed runtime version mismatch: ' + name);
    const targetBase = 'packages/' + path.replaceAll('node_modules/', '');
    const notices = [];
    // Only copy readable notice files (never arbitrary package contents).
    for (const filename of (await readdir(base)).sort()) {
      if (!noticePattern.test(filename)) continue;
      const source = join(base, filename);
      if (await present(source)) notices.push(addNotice(source, targetBase + '/' + filename + '.txt'));
    }
    const additions = supplemental[path + '@' + metadata.version] ?? [];
    for (const filename of additions) {
      const source = join(projectRoot, 'docs/licenses', filename);
      if (!await present(source)) throw new Error('Missing verified supplemental notice: ' + filename);
      notices.push(addNotice(source, targetBase + '/' + filename));
    }
    const modelWrapper = name === '@tesseract.js-data/deu' && metadata.version === '1.0.0';
    packages.push({
      path, name, version: metadata.version,
      license: metadata.license ?? installed.license ?? 'not declared',
      status: modelWrapper ? 'model-notices-included-wrapper-notice-unresolved'
        : notices.length ? 'notice-present' : 'notice-not-found-in-package',
      notices
    });
  }

  // Verify input files before replacing generated output.
  for (const {source} of files) {
    if (!(await stat(source)).size) throw new Error('Empty third-party notice: ' + relative(projectRoot, source));
  }
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });
  for (const { source, target } of files) {
    const destination = join(outputDir, target);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(source, destination);
  }
  await writeFile(join(outputDir, 'manifest.json'), JSON.stringify({ scope: 'runtime lockfile inventory, not exact browser bundle contents', packages }, null, 2) + '\n');

  const rows = packages.map(entry => '<li><strong>' + escapeHtml(entry.name) + ' ' + escapeHtml(entry.version) +
    '</strong> — ' + escapeHtml(entry.license) + ' (' + escapeHtml(entry.status) + ')' +
    (entry.notices.length ? '<ul>' + entry.notices.map(path => '<li><a href="' + relativeLink(path) + '">' + escapeHtml(path.split('/').at(-1)) + '</a></li>').join('') + '</ul>' : '') + '</li>').join('\n');
  await writeFile(join(outputDir, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Squiroo — Third-party notices</title>
<style>body{font:1rem/1.5 system-ui,sans-serif;margin:1.5rem auto;padding:0 1rem;max-width:48rem;overflow-wrap:anywhere}li{margin:.25rem 0}a{color:inherit}</style></head>
<body><main><h1>Third-party notices / Hinweise / Avisos</h1>
<p>Product lookup data: <a href="https://world.openfoodfacts.org/" rel="noreferrer">Open Food Facts</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/" rel="noreferrer">ODbL</a>). Suggestions may be incomplete and need review.</p>
<p>Fonts: <a href="../fonts/dm-sans-OFL.txt">DM Sans</a>, <a href="../fonts/manrope-OFL.txt">Manrope</a> (SIL OFL 1.1).</p>
<p>Runtime package inventory derived from the exact npm lockfile. It includes transitive and optional build dependencies; not every listed package is shipped to the browser. The status identifies whether a notice file was available, not a legal compliance certification.</p>
<p><a href="manifest.json">Machine-readable inventory</a></p><ul>${rows}</ul></main></body></html>\n`);
  return packages;
}

async function main() {
  const projectRoot = fileURLToPath(new URL('../', import.meta.url));
  const result = await stageThirdPartyNotices({ projectRoot, outputDir: join(projectRoot, 'public/third-party-notices') });
  const unresolved = result.filter(entry => entry.status.includes('unresolved') || entry.status === 'notice-not-found-in-package');
  console.log(`Prepared runtime notices for ${result.length} lockfile entries; ${unresolved.length} installed notice gaps recorded.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
