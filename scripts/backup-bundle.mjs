/*
 * Offline inventory and integrity gate for an explicitly authorized copy.
 * No cloud client, credentials, restore action or automatic deletion.
 * A local PASS is an integrity check, NOT evidence of a complete restore.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const COUNT_KEYS = [
  'users', 'identities', 'households', 'members', 'legacyData', 'items',
  'storageBuckets', 'storageObjects'
];
const BASE_FILES = ['database.dump', 'source-before.json', 'source-after.json'];
const STORAGE_DIR = 'household-files';
const MANIFEST = 'manifest.json';
const MAX_JSON_BYTES = 32 * 1024 * 1024;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

class BundleError extends Error {}
function requireCondition(condition, error) {
  if (!condition) throw new BundleError(error);
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const timestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));

// The app emits UUID-based object keys. Fail closed if a source contains
// an unsafe/unrepresentable legacy key rather than silently skipping it,
// renaming it, or trying to escape it on Windows.
function safeKey(key) {
  return typeof key === 'string' && key.length <= 512 &&
    key.split('/').every(part =>
      /^[A-Za-z0-9_.-]+$/.test(part) &&
      part !== '.' && part !== '..' && !part.endsWith('.') &&
      !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    );
}

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeInventory(value) {
  requireCondition(isPlainRecord(value) && value.schemaVersion === 1 &&
    timestamp(value.capturedAt) && isPlainRecord(value.counts) &&
    value.privateBucketPresent === true && Array.isArray(value.objects),
  'Invalid source inventory or expected private bucket unavailable.');
  requireCondition(Object.keys(value.counts).length === COUNT_KEYS.length &&
    COUNT_KEYS.every(key => count(value.counts[key])), 'Invalid source counts.');
  requireCondition(value.counts.storageBuckets === 1 &&
    value.counts.storageObjects === value.objects.length,
  'Storage scope is incomplete: inventory must cover the only existing bucket and every object.');
  const caseFolded = new Set();
  const objects = value.objects.map(entry => {
    requireCondition(isPlainRecord(entry) && safeKey(entry.path) &&
      count(entry.bytes) && typeof entry.sourceId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.sourceId) &&
      timestamp(entry.updatedAt), 'Invalid or nonportable source object metadata.');
    const folded = entry.path.toLowerCase();
    requireCondition(!caseFolded.has(folded), 'Duplicate or case-colliding source paths.');
    caseFolded.add(folded);
    return {path: entry.path, bytes: entry.bytes, sourceId: entry.sourceId, updatedAt: entry.updatedAt};
  }).sort((a,b) => compare(a.path,b.path));
  // Prevent a file key from also being a required directory.
  for (const key of caseFolded) {
    const parts = key.split('/');
    while (parts.length > 1) {
      parts.pop();
      requireCondition(!caseFolded.has(parts.join('/')), 'Source path collides with a directory.');
    }
  }
  return {
    capturedAt: value.capturedAt,
    counts: Object.fromEntries(COUNT_KEYS.map(key => [key, value.counts[key]])),
    objects
  };
}

async function regularFile(path) {
  const stat = await lstat(path);
  requireCondition(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1,
    'Expected a regular independent local file, not a link.');
  return stat;
}

async function json(path) {
  const stat = await regularFile(path);
  requireCondition(stat.size > 0 && stat.size <= MAX_JSON_BYTES, 'Invalid inventory or manifest size.');
  return JSON.parse(await readFile(path, 'utf8'));
}

async function digest(path) {
  const before = await regularFile(path);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  const after = await regularFile(path);
  requireCondition(before.size === after.size && before.ino === after.ino &&
    before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs,
  'A backup component changed during verification.');
  return {bytes: after.size, sha256: hash.digest('hex')};
}

async function listStorage(dir, prefix = '') {
  const dirStat = await lstat(dir);
  requireCondition(dirStat.isDirectory() && !dirStat.isSymbolicLink(), 'Storage directory is not an independent directory.');
  const files = [];
  for (const name of await readdir(dir)) {
    const key = prefix + name;
    requireCondition(safeKey(key), 'Unexpected or nonportable backup object name.');
    const path = join(dir, name);
    const stat = await lstat(path);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      files.push(...await listStorage(path, key + '/'));
    } else {
      await regularFile(path);
      files.push(key);
    }
  }
  return files.sort(compare);
}

async function archiveCatalog(archive, pgRestore = 'pg_restore') {
  const handle = await open(archive, 'r');
  try {
    const magic = Buffer.alloc(5);
    const {bytesRead} = await handle.read(magic, 0, magic.length, 0);
    requireCondition(bytesRead === 5 && magic.toString('ascii') === 'PGDMP',
      'Expected a custom-format pg_dump archive.');
  } finally { await handle.close(); }
  // --list is offline: no connection string, host or database is supplied.
  // Never emit archive catalog output or stderr, which can contain identifiers.
  const result = spawnSync(pgRestore, ['--list', archive],
    {encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 32 * 1024 * 1024});
  requireCondition(result.status === 0 && typeof result.stdout === 'string',
    'pg_restore --list failed or native PostgreSQL client is unavailable.');
  for (const name of [
    'auth users', 'auth identities', 'public households', 'public household_members',
    'public household_data', 'public household_items', 'storage buckets', 'storage objects'
  ]) {
    requireCondition(result.stdout.split(/\r?\n/).some(line =>
      line.includes(' TABLE DATA ' + name + ' ')), 'Archive catalog lacks a required core table-data entry.');
  }
}

export async function inspectBundle(bundle, {pgRestore = 'pg_restore', mode = 'verify', checkArchive = archiveCatalog} = {}) {
  requireCondition(mode === 'seal' || mode === 'verify', 'Unknown mode.');
  const root = resolve(bundle);
  const stat = await lstat(root);
  requireCondition(stat.isDirectory() && !stat.isSymbolicLink(), 'Backup directory is not an independent directory.');
  const names = (await readdir(root)).sort(compare);
  const expected = [...BASE_FILES, STORAGE_DIR, ...(mode === 'verify' ? [MANIFEST] : [])].sort(compare);
  requireCondition(isDeepStrictEqual(names, expected), 'Backup directory is incomplete, already sealed, or contains unexpected components.');
  const beforeFile = join(root, BASE_FILES[1]);
  const afterFile = join(root, BASE_FILES[2]);
  const beforeDigest = await digest(beforeFile);
  const afterDigest = await digest(afterFile);
  const before = normalizeInventory(await json(beforeFile));
  const after = normalizeInventory(await json(afterFile));
  requireCondition(Date.parse(after.capturedAt) >= Date.parse(before.capturedAt) &&
    isDeepStrictEqual(before.counts, after.counts) &&
    isDeepStrictEqual(before.objects, after.objects),
  'Source inventories changed: reject this copy and repeat with writers quiesced.');

  const directory = join(root, STORAGE_DIR);
  requireCondition(isDeepStrictEqual(await listStorage(directory), before.objects.map(object => object.path)),
    'Missing or unexpected local Storage object files.');
  const files = [];
  for (const object of before.objects) {
    const item = await digest(join(directory, ...object.path.split('/')));
    requireCondition(item.bytes === object.bytes, 'Local Storage file length differs from source metadata.');
    files.push({path: object.path, ...item});
  }
  const database = join(root, BASE_FILES[0]);
  const databaseDigest = await digest(database);
  await checkArchive(database, pgRestore);
  requireCondition(isDeepStrictEqual(databaseDigest, await digest(database)), 'Database archive changed while checking catalog.');
  requireCondition(isDeepStrictEqual(beforeDigest, await digest(beforeFile)) &&
    isDeepStrictEqual(afterDigest, await digest(afterFile)), 'Source inventory files changed during verification.');
  return {
    schemaVersion: 1,
    database: databaseDigest,
    sourceBefore: beforeDigest,
    sourceAfter: afterDigest,
    storage: files,
    counts: before.counts
  };
}

export async function runBundle(mode, bundle, {pgRestore = 'pg_restore', checkArchive = archiveCatalog} = {}) {
  const root = resolve(bundle);
  const inspected = await inspectBundle(root, {mode, pgRestore, checkArchive});
  if (mode === 'seal') {
    // Refuse to overwrite any existing evidence. Partial/failed writes are
    // invalid JSON and cannot pass verification.
    await writeFile(join(root, MANIFEST), JSON.stringify(inspected, null, 2) + '\n',
      {flag:'wx', mode: 0o600});
  } else {
    requireCondition(isDeepStrictEqual(inspected, await json(join(root, MANIFEST))),
      'Sealed manifest does not match local bytes or inventory.');
  }
  return {objects: inspected.storage.length, bytes: inspected.storage.reduce((sum, item) => sum + item.bytes, 0)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, bundle, pgRestore, ...extra] = process.argv.slice(2);
  try {
    requireCondition((mode === 'seal' || mode === 'verify') && bundle && !extra.length,
      'Usage: node scripts/backup-bundle.mjs seal|verify BACKUP_DIR [PG_RESTORE_EXE]');
    const result = await runBundle(mode, bundle, {pgRestore});
    console.log(`PASS: offline integrity checks; ${result.objects} Storage objects, ${result.bytes} bytes. Restore rehearsal still required.`);
  } catch (error) {
    // Never print file paths, raw JSON, database output, or object identifiers.
    console.error('FAIL: ' + (error instanceof BundleError ? error.message : 'Local backup component could not be read, written or parsed.'));
    process.exitCode = 1;
  }
}
