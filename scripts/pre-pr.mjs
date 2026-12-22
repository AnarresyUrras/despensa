import { spawnSync } from 'node:child_process';

// This is the before-PR gate, not a way to run a filtered test selection.
if (process.argv.length !== 2 || !process.env.npm_execpath) {
  console.error('Run npm run prepr without additional arguments. Use the individual test scripts for focused development runs.');
  process.exitCode = 1;
} else {
  const commands = [
    [process.env.npm_execpath, 'run', 'lint'],
    [process.env.npm_execpath, 'test'],
    ['--test', 'e2e/v2/environment.test.mjs', 'e2e/v2/sql-environment.test.mjs',
      'e2e/v2/auth-pacer.test.mjs', 'e2e/v2/fixture-session.test.mjs', 'e2e/v2/ephemeral-status.test.mjs', 'e2e/v2/ephemeral-arguments.test.mjs'],
    [process.env.npm_execpath, 'run', 'build'],
    [process.env.npm_execpath, 'run', 'test:e2e'],
    [process.env.npm_execpath, 'run', 'test:sql:v2'],
    [process.env.npm_execpath, 'run', 'test:e2e:v2']
  ];
  for (const command of commands) {
    const v2 = command.at(-1) === 'test:e2e:v2';
    const env = v2 ? { ...process.env, E2E_V2_REQUIRED_MATRIX: '1' } : process.env;
    const run = spawnSync(process.execPath, command, { stdio: 'inherit', env });
    if (run.error || run.status !== 0) {
      if (run.error) console.error(run.error.message);
      process.exitCode = run.status || 1;
      break;
    }
  }
}
