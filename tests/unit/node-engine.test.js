import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'vitest';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');

test('declares a single Node.js major and keeps the lockfile in sync', () => {
  const manifest = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));

  assert.match(manifest.engines?.node ?? '', /^\d+\.x$/,
    'package.json must declare a single supported Node.js major');
  assert.equal(lock.packages[''].engines?.node, manifest.engines.node,
    'The lockfile root engine must match package.json');
});

test('CI selects the Node.js version from package.json without an override', () => {
  const workflow = read('.github/workflows/ci.yml');

  assert.match(workflow, /^\s*node-version-file:\s*['"]?package\.json['"]?\s*$/m);
  assert.doesNotMatch(workflow, /^\s*node-version\s*:/m,
    'A node-version override would bypass package.json');
});

test('npm configuration enables strict engine compatibility checks', () => {
  assert.ok(existsSync(resolve(process.cwd(), '.npmrc')),
    'A project-level .npmrc must exist');
  assert.match(read('.npmrc'), /^\s*engine-strict\s*=\s*true\s*$/m,
    'Incompatible Node.js engines must fail installation');
});
