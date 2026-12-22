# Test performance and development workflows (DEV-06)

Related issue: [#117](https://github.com/AnarresyUrras/despensa/issues/117).

## Daily development

Install dependencies with `npm ci` when needed. Use Node.js 24.x as declared in
`package.json`. Run the narrowest relevant tests during implementation, followed
by the full validation workflow before review.

| Command | Scope |
| --- | --- |
| `npm run test:node` | Reviewed tests that do not need a browser environment |
| `npm run test:dom` | Tests requiring jsdom, including browser-dependent unit tests |
| `npm run test:unit` | All tests under `tests/unit/`, across both environments |
| `npm run test:integration` | All tests under `tests/integration/` |
| `npm test -- tests/integration/atomic-inventory.test.jsx` | A targeted file |
| `npm run test:watch -- tests/unit/` | Interactive unit-test development |
| `npm run test:coverage` | Coverage across both projects |
| `npm test` | Complete Vitest regression suite |

The default pool is `threads`, with at most `min(8, availableParallelism())`
workers. Override it for diagnosis, for example:

```sh
npm test -- --maxWorkers=1
npm test -- --pool=forks --maxWorkers=2
```

File isolation remains enabled in both projects. Tests within a file are not
made concurrent by this configuration. No automatic retries or longer timeouts
were introduced. The worker cap is a CPU-based bound, not a memory guarantee.
Reduce it on memory-constrained machines if necessary.

Vitest also supports optional affected-test selection (`vitest related`) based
on its dependency graph. This is not a completeness guarantee: dynamic imports,
shared configuration, setup, mocks, infrastructure and cross-feature changes
can affect tests outside a selected graph. Do not rely on affected selection
for these changes; use `npm test`. No affected-only CI gate is introduced.

## Test environment classification

`vitest.config.mjs` contains an explicit allowlist of reviewed Node-compatible
unit test files. All other discovered test files use jsdom. The allowlist is
based on actual runtime dependencies rather than the unit/integration directory
alone. Pure logic, injected OCR dependencies and fake IndexedDB can use Node
when they do not depend on browser semantics. React rendering, browser storage,
DOM events and genuine browser API behavior remain in jsdom where required.
Review imports, globals and mocks before adding a new file to the allowlist;
run that file and the complete suite after changing its environment.

Both projects blank the Supabase URL/key and disable the outbox by default.
The setup files stub network fetch and dialogs; jsdom also clears local storage
and cleans up rendered React trees. Cloud integration scenarios use fictional
fixtures and mocked clients. Never use real credentials or household records.

The baseline discovered 155 files and 1,523 tests, all in jsdom. The selected
candidate discovers 157 files and the same 1,523 tests: 81 Node files (997 tests)
and 76 jsdom files (526 tests). Two additional files result from splitting the
57 household scenarios into initialization (24), continuity (19) and shopping
(14), with a shared scenario module. No test cases were intentionally removed.

## Local benchmark

Baseline revision: `90154eef1f89b12cb674d990ee2254d96ddb4595`.
The final candidate was measured on the same base revision with local DEV-06
changes, before commit. The five-run archives record exit codes, full logs,
and wall-clock timings. Candidate 04 also records the tracked diff and metadata;
new files are listed in Git status but are not included in that tracked diff.

Reported development hardware: Windows x64, AMD Ryzen 5 5500U (6 cores,
12 logical processors), approximately 7.33 GiB visible RAM. Candidate metadata:
Node v24.23.0, npm 11.21.3, Vitest 5.1.2. Baseline uses the original jsdom-only
configuration and implicit default worker settings. Effective baseline worker
count, peak memory, background load and cache state were not instrumented.
Candidate uses the bounded threads configuration; NODE_COMPILE_CACHE and
NODE_OPTIONS were unset. Do not interpret the best individual run as a median.

| Run | Baseline wall (s) | Candidate 04 wall (s) | Baseline Vitest (s) | Candidate Vitest (s) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 87.150 | 95.445 | 85.44 | 90.50 |
| 2 | 85.920 | 53.621 | 84.12 | 51.87 |
| 3 | 80.550 | 63.895 | 78.72 | 62.40 |
| 4 | 66.570 | 67.800 | 64.96 | 65.81 |
| 5 | 70.490 | 77.408 | 69.10 | 74.33 |
| Median | 80.550 | 67.800 | 78.72 | 65.81 |
| Mean | 78.136 | 71.634 | | |
| Sample standard deviation | 9.218 | 15.806 | | |

All ten runs passed all 1,523 tests. Candidate improvement: 15.83% median wall
clock (12.75 s saved), below the 30% target of 56.385 s. The fastest candidate
run achieved 33.43%, but the candidate range is 53.621–95.445 s. The target
is not reproducibly achieved. Explicit acceptance of the deviation is required
before closing #117; record it in the issue or final PR review. The higher
variability and previously observed intermittent failures remain limitations.

Vitest phase percentages (median of reported rounded phase shares):

| Phase | Baseline | Candidate 04 |
| --- | ---: | ---: |
| Environment | 52% | 38% |
| Tests | 27% | 35% |
| Setup | 12% | 10% |
| Import | 7% | 11% |
| Transform | 2% | 6% |

These are shares of accumulated phase timings, not wall-clock savings; phases
and workers can overlap. Percentages are rounded independently.

### Reproduce on Windows

Use the baseline revision or the selected candidate, install the same locked
dependencies, and use comparable machine load, energy and cache conditions.
Keep logs outside the repository. Record the revision, working-tree changes,
Node/npm/Vitest versions, processor/RAM details and worker settings.

```powershell
$folder = Join-Path $HOME 'Downloads\DEV-06-benchmark'
New-Item -ItemType Directory -Force $folder | Out-Null
$results = foreach ($i in 1..5) {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    npm.cmd test *> "$folder\run-$i.log"
    $code = $LASTEXITCODE
    $timer.Stop()
    [PSCustomObject]@{
        Run = $i
        Seconds = [math]::Round($timer.Elapsed.TotalSeconds, 3)
        ExitCode = $code
    }
}
$results | Export-Csv "$folder\results.csv" -NoTypeInformation
$results | Format-Table
$sorted = @($results.Seconds | Sort-Object)
Write-Host "Median seconds: $($sorted[2])"
```

Check every log for the expected file/test counts and failures. Do not discard
slow or failed runs, or retry individual tests to turn a failed run green.

## Experiments and stability

Single-run pool comparison after the first environment separation: forks
(default) 76.21 s (failed), threads (default) 69.67 s (passed), vmThreads with
4 workers 36.22 s (failed), vmThreads default 51.62 s (failed). VM pools exposed
cross-realm and browser-mock incompatibilities; they were rejected rather than
weakening production validation or assertions. Threads with 2/4/6/8 workers
measured 169.37/130.73/96.05/77.24 s in a later diagnostic comparison. These
single measurements are directional, not a statistically controlled pool study.

Candidate 01 (unbounded threads default, initial environment separation) had a
74.68 s median and 2/5 successful runs. Eight-worker diagnostic runs had a
70.13 s median and 3/3 passes. Candidate 02 (further separation, synchronization
changes, split suites, bounded workers) had a 66.92 s median and 5/5 passes.
Candidate 03 (additional startup synchronization and experimental icon dependency
optimization) had a 71.50 s median and 4/5 passes. Candidate 04 removes that
experimental optimizer and adds further startup and query-scope changes.
Node compile caching was also rejected after a slow failed first run and two
passing warm runs. No new runtime or test dependency was introduced.

Intermittent failures included overdue meal completion, authenticated cache
isolation, household startup and Realtime continuity. Changes reset relevant
one-shot mocks, explicitly settle React startup effects where appropriate,
retain deliberate pending responses, and constrain positive queries to relevant
UI regions. Meal completion tests retain the original inventory and notice
assertions and add RPC/movement checks. Five final full passes include the
previously failing scenarios; this is evidence of improved reliability, not
proof that all causes of timing failures have been eliminated.

CPU profiles of 42 passing household/atomic-inventory tests in sequential forks
indicated substantial React and jsdom cost. Profiling did not include initial
jsdom creation or parallel contention. The results motivated narrower DOM
queries while preserving the original behavior checks. No production code was
changed for this optimization. Profiling instrumentation is not retained.

## CI and complete validation

The existing required CI job continues to execute the entire suite plus all
other checks. The workflow logs hardware/toolchain metadata and wall-clock time
for the test step. GNU time, where available, also reports maximum RSS for the
measured command; this is not aggregate peak memory of all concurrent workers.
No sharding, retries or reduced coverage gates are introduced.

Historical baseline: [CI run 49154280234](https://github.com/AnarresyUrras/despensa/actions/runs/49154280234),
commit `90154eef1f89b12cb674d990ee2254d96ddb4595`, Ubuntu 26.04, Node v24.22.3,
npm 11.19.1, Vitest 5.1.2, 155 files / 1,523 tests passed, 59.34 s Vitest
(environment 52%, tests 28%, setup 9%, import 9%, transform 2%). All CI steps
passed. This is one historical run, not a repeated CI baseline; exact runner
CPU/RAM, effective workers and peak RSS are unavailable. Candidate CI timing
and full validation for the PR head are pending. Compare multiple comparable
CI runs if available; do not claim a CI improvement from this single baseline.

Before review, run:

```sh
npm test
npm run lint
npm run test:lint
node scripts/check-module-boundaries.mjs
npm run test:ocr-assets
npm run build
```

Verify all required checks on the actual PR head, record any agreed deviation
from the performance target, and verify CI on the merged revision. No production
database or deployment changes are required by the test-only implementation.

## TEST-02 · Authenticated v2 matrix (pilot, not rollout)

Tracked by [#251](https://github.com/AnarresyUrras/despensa/issues/251).
Baseline: the validated [72-case hosted run](https://github.com/AnarresyUrras/despensa/actions/runs/51086180282)
took 36.7 minutes for the authenticated browser matrix using one Playwright
worker. The independent local browser suite took 28.4 seconds (65 applicable
cases; 11 platform-specific skips). The integrated v2 matrix contains 37
scenarios × two device projects, or 74 actual cases. It is not equivalent to
the demo suite.

### First controlled experiment

The existing fixture logs an actor into Supabase using its real credentials
to seed and inspect v2 records. In ordinary non-authentication journeys the
browser then logs the same actor in a second time. This duplicates password
attempts, which are paced at 11 seconds to respect hosted Auth rate limits.
The experiment removes only the duplicate password call: the browser
receives the actor's actual, freshly authenticated Supabase SDK session on
the isolated local app origin. No network response, RPC, Realtime event or
authorization decision is mocked. The runner does not fabricate a JWT or
introduce an app production flag. The active application still loads member
records, uses its real v2 transport and signed URLs, and must display its
synchronized state.

- Default `E2E_V2_SESSION_MODE=ui`, `E2E_V2_WORKERS=1` preserves genuine UI
  password login for every scenario; no rollout or speed claim is made by
  adding the opt-in pilot.
- The pilot mode `E2E_V2_SESSION_MODE=fixture` uses each role's actual
  one-time session **within its own scenario**. It does not yet reuse a user
  across different households or workflows. The browser refuses hydration
  at any origin other than `http://127.0.0.1:4197`, with existing auth state,
  mismatched role/project or insufficient token lifetime. It reloads once
  after storing the session; it does not install an init script that could
  silently reauthenticate after a sign-out. Explicit login, invalid invite,
  new household/join, account switching/logout/re-login and outsider fresh
  login paths retain genuine auth attempts.
- Pool users remain one-time fixture groups. For the hosted pilot, each
  worker leases its own triple through the existing atomic lease mechanism.
  Each case creates its own new v2 household(s). A runner-local file lock and
  admission timestamp enforce one global interval across workers, including
  restarts (and the fresh outsider login). Broken pacing state fails instead
  of permitting bursts. Two workers are allowed only with an explicit
  authenticated-session pilot and a shared account pool. A worker crash
  leaving a lock must stop the run and provision a fresh verified pool; do
  not erase a lock during a live run. Keep one CI job per test project.
- The aggregate report includes total admitted password requests and total
  worker wait time (sum over workers, **not wall-clock**). No passwords,
  token values, identities, or browser storage snapshots are emitted.
  With traces/screenshots/video disabled, sessions remain in memory. The
  runner's job-scoped pool and pacing files must be destroyed after use.
- Run the pilot only when no other test run is using that project's
  fixtures. Generate a fresh isolated fixture pool for every measurement,
  and verify cleanup via the project's approved teardown workflow.

With the approved test project and disposable credentials configured in
process environment (see TESTING.md), for **preliminary targeted tests**:

```sh
E2E_V2_SESSION_MODE=fixture E2E_V2_WORKERS=1 npm run test:e2e:v2 -- e2e/v2/shopping-planning.spec.js
```

For a measured candidate run, compare the exact same source, cases, host,
CI image and cleanup process: first default mode, then one-worker session
reuse, then two-worker session reuse. Run the entire matrix for each mode
(not just an arbitrary filtered subset). Use a new account pool for each.
For a release gate, require the full matrix in both projects and all tests
successful; any unexecuted or expected-to-fail scenario blocks review. Use
`E2E_V2_REQUIRED_MATRIX=1` for full runs.

Record total job time, matrix wall time, pass count, Auth admissions,
cumulative wait, worker count and validation failures. Report medians and
variability across three comparable **successful** complete runs, retain
failed measurements and diagnose them. No speed conclusion from the
guard/unit tests alone.

### Remaining work to reach the target

Reusing a real session within a scenario removes redundant sign-ins without
changing data isolation. Reusing an actor across unrelated scenarios is
only safe with proven membership cleanup, isolated role state, session
revocation/refresh handling and restart ownership. Do not reuse the existing
managed account pool across cases without that cleanup contract.

A second candidate is an ephemeral, real Supabase stack on GitHub Actions
Linux runners with all reviewed migrations installed, real Auth, Storage,
PostgREST and Realtime, and disposable credentials. This permits 2–4 workers
without sharing the hosted test project's password budget. No Docker or WSL
dependency on the user's Windows computer. Investigate it against the real
migration history: some historical files share a date prefix, so do not feed
them blindly to the CLI migration tracker; the exact sorted fresh-install
migration sequence, private bucket and cron/email isolation must be proven.
Pin the CLI and service versions, allow only a verified loopback test URL and
never copy production data or keys. Retain the managed-project environment
guard for hosted verification; add separate fail-closed local guard tests
before accepting any new backend. The experimental branch includes a dedicated ephemeral CI pilot workflow
and an unlinked, loopback-only setup script (Supabase CLI pinned to 3.7.0).
It provisions a temporary project on the Linux runner, applies sorted
migrations with psql, creates the private bucket via the local Storage API,
runs the two transactional SQL regressions before browser workers, uses a
local-only Auth budget of 600 requests/5 minutes (shared admission interval
600 ms), runs the 74-case gate with four workers, and checks that all fixture
users, homes and Storage objects are gone. It never uses the hosted project's
secrets, alters hosted Auth limits or calls a remote link. The existing
hosted workflow and default local preflight remain required; the ephemeral
job is isolated to the experimental branch until it is validated.

Target: 5–10 minutes for the ordinary changed-flow gate and 10–15 for the
complete real v2 matrix, subject to measurements. Keep the existing hosted
full-gate requirement unchanged until the replacement proves all 74+
scenarios, RLS/Realtime/Storage and recovery invariants. After validation,
document the distinction between an impacted-flow gate, full isolated gate,
and managed release smoke; use a full hosted matrix for backend/auth/sync
or v1 retirement changes. Never replace the v2 gate with a demo pass.

References: [Playwright authentication](https://playwright.dev/docs/auth#moderate-one-account-per-parallel-worker),
[Supabase Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits).
