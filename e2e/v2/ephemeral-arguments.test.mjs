import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ephemeralArguments } from './ephemeral-arguments.mjs';
const specs = ['e2e/v2/accounts-access.spec.js', 'e2e/v2/shopping-planning.spec.js'];
test('full preflight is the default; benchmarking cannot filter coverage', () => {
  assert.deepEqual(ephemeralArguments([], specs), { workers: '1', spec: null, full: true });
  for (const workers of ['1', '2', '4']) assert.deepEqual(ephemeralArguments(['--workers', workers], specs), { workers, spec: null, full: true });
});
test('focused run accepts only an existing exact local scenario', () => {
  assert.deepEqual(ephemeralArguments(['--spec', specs[0]], specs), { workers: '1', spec: specs[0], full: false });
  for (const args of [['--spec', '../test.spec.js'], ['--spec', 'e2e/v2/missing.spec.js'], ['--spec', '--grep'], ['--workers', '99'], ['--grep', '.*'], ['--spec', specs[0], '--workers', '2']]) assert.throws(() => ephemeralArguments(args, specs));
});
