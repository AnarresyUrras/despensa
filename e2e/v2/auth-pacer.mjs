import { mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const HOSTED_AUTH_INTERVAL_MS = 11000;

// The fixture file is unique to a run. All its workers share a single lock
// and timestamp so enabling workers cannot multiply the test project's rate.
export function createAuthPacer({ stateFile = null, intervalMs = HOSTED_AUTH_INTERVAL_MS,
  maxWaitMs = 120000, clock = Date.now, pause = sleep } = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0 ||
      !Number.isFinite(maxWaitMs) || maxWaitMs <= intervalMs) throw new Error('Invalid auth pacing limits.');
  let lastAdmission = 0;
  let queue = Promise.resolve();

  const waitRemaining = async last => {
    const deadline = last + intervalMs;
    let previous = clock();
    if (last > previous) throw new Error('Auth pacing clock moved backwards.');
    // Node timers may wake one millisecond before a wall-clock deadline.
    // Wait the remaining time rather than admitting early or failing a test
    // for normal scheduler jitter. Still fail closed if the clock regresses
    // or a broken timer cannot advance after repeated waits.
    for (let attempt = 0; previous < deadline; attempt += 1) {
      if (attempt === 8) throw new Error('Auth pacing timer failed to reach its deadline.');
      await pause(Math.max(1, deadline - previous));
      const now = clock();
      if (now < previous) throw new Error('Auth pacing clock moved backwards.');
      previous = now;
    }
  };

  const readLast = async () => {
    try {
      const raw = await readFile(stateFile, 'utf8');
      if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error('Invalid auth pacing state.');
      return Number(raw);
    } catch (error) {
      if (error.code === 'ENOENT') return 0;
      throw error;
    }
  };

  async function crossWorker() {
    await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
    const lockFile = stateFile + '.lock';
    const started = clock();
    let lock;
    while (!lock) {
      try { lock = await open(lockFile, 'wx', 0o600); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (clock() - started >= maxWaitMs) throw new Error('Auth pacing lock timed out; stop this run rather than bypassing it.', { cause: error });
        await pause(50);
      }
    }
    try {
      const last = await readLast();
      await waitRemaining(last);
      // Persist actual admission time, not a reservation in the future.
      await writeFile(stateFile, String(clock()), { mode: 0o600 });
    } finally {
      await lock.close();
      await unlink(lockFile);
    }
  }

  return async function admit() {
    const started = clock();
    const run = queue.then(async () => {
      if (stateFile) await crossWorker();
      else {
        await waitRemaining(lastAdmission);
        lastAdmission = clock();
      }
    });
    // Do not swallow an error and continue this run after a broken limiter.
    queue = run;
    await run;
    return Math.max(0, clock() - started);
  };
}
