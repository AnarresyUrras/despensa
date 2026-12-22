import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAuthPacer, HOSTED_AUTH_INTERVAL_MS } from './auth-pacer.mjs';

test('single worker admits concurrent calls serially at hosted-safe interval', async () => {
  let now = 100000;
  const pacer = createAuthPacer({ clock: () => now, pause: async ms => { now += ms; } });
  assert.equal(await pacer(), 0);
  assert.equal(await pacer(), HOSTED_AUTH_INTERVAL_MS);
  assert.equal(now, 100000 + HOSTED_AUTH_INTERVAL_MS);
});

test('two independent workers sharing a run state cannot multiply admissions', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'squiroo-pacer-'));
  try {
    const file = join(temp, 'admission');
    const config = { stateFile: file, intervalMs: 30, maxWaitMs: 1000 };
    const a = createAuthPacer(config), b = createAuthPacer(config);
    const admitted = [];
    await Promise.all([a(), b()].map(p => p.then(() => admitted.push(Date.now()))));
    assert.equal(admitted.length, 2);
    assert.ok(admitted[1] - admitted[0] >= 25, 'admissions must be separated');
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('stale lock or corrupt state fails closed rather than allowing a burst', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'squiroo-pacer-'));
  try {
    const file = join(temp, 'admission');
    await writeFile(file + '.lock', '');
    await assert.rejects(createAuthPacer({ stateFile: file, intervalMs: 20, maxWaitMs: 65 })(), /lock timed out/);
    await rm(file + '.lock');
    await writeFile(file, 'invalid');
    await assert.rejects(createAuthPacer({ stateFile: file, intervalMs: 20, maxWaitMs: 65 })(), /Invalid auth pacing state/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('early timer wakeups wait the outstanding interval rather than admitting or failing', async () => {
  let now = 100000;
  const waits = [];
  const pacer = createAuthPacer({ intervalMs: 600, clock: () => now, pause: async ms => {
    waits.push(ms);
    now += waits.length === 1 ? ms - 1 : ms;
  } });
  assert.equal(await pacer(), 0);
  assert.equal(await pacer(), 600);
  assert.deepEqual(waits, [600, 1]);
  assert.equal(now, 100600);
});

test('a permanently non-advancing timer still fails closed', async () => {
  const pacer = createAuthPacer({ intervalMs: 600, clock: () => 100000, pause: async () => {} });
  await pacer();
  await assert.rejects(pacer(), /timer failed to reach its deadline/);
});
