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


## Authenticated v2 CI (TEST-02 / #251)

The old hosted matrix used one worker with 11 seconds between password attempts. Comparable 74-case hosted runs recorded around 36.7–37.0 minutes for the browser matrix and around 40 minutes wall for the full job (including two runs with 73/74; final 74/74 success at [51143593552](https://github.com/AnarresyUrras/despensa/actions/runs/51143593552), 36.8 minutes for the matrix and 40m 05s for the workflow). Failures were not skipped: a Realtime UI reset defect was corrected and the complete hosted regression repeated successfully.

A real ephemeral Supabase environment on a Linux GitHub Actions runner avoids the managed project's Auth throttling and fixture-pool maintenance. Each test uses fresh accounts and households and a real fixture session within the same scenario; only redundant UI sign-ins are removed from non-authentication flows. Explicit login, logout, invitation, account switching and reauthentication are retained. The expiry regression revokes real synthetic refresh tokens and advances only local session expiry metadata so the real SDK refresh request is rejected by Supabase. No fabricated JWT, mocked RPC, fake RLS or shared account session. The runner-local pacing lock enforces 600ms admissions only on the disposable stack, never changes managed/prod limits, and auth timing metrics contain only counts and cumulative waits. Each runner has its own loopback services; each worker gets unique identities and records. SQL regressions run before browser workers and DB/Storage zero-row checks plus stack stop are mandatory.

Evidence before permanent integration:
- [51140900117](https://github.com/AnarresyUrras/despensa/actions/runs/51140900117): 74/74 at 2.2 minutes (one worker, 112 migrations, two SQL, clean teardown; whole isolated pilot ~4m).
- [51172349684](https://github.com/AnarresyUrras/despensa/actions/runs/51172349684): 74/74 at 2.2 minutes (one worker, 112 migrations and SQL, cleanup; full 3,090 JS/lint/build/local browser + real matrix workflow 5m 50s).

These earlier measurements concern different source revisions and job definitions; do not report them as a controlled three-run median. The [controlled benchmark 51177482884](https://github.com/AnarresyUrras/despensa/actions/runs/51177482884) tested commit `35dffcfb5c5dee3079160d56b0561880dae53ddb` three times per configuration on independent isolated runners. All six repetitions passed all 74 real browser cases (37 desktop and 37 mobile), both SQL tests, 112 migrations and verified fixture cleanup.

- One worker: browser median 2.3 min (range 2.1–2.4); isolated setup + SQL + browser median 200.5 s (177.4–225.9). 18 Auth admissions per repetition; median cumulative wait 3.7 s (3.5–4.5).
- Two workers: browser median 1.6 min (range 1.5–1.6); isolated setup + SQL + browser median 152.7 s (146.4–157.7). 24 Auth admissions per repetition; median cumulative wait 13.3 s (11.2–13.4).

Two workers reduced the median isolated stage by 47.8 s (23.8%) with all three runs green, even including the genuine expired/revoked-session scenario. The normal one-worker [complete CI](https://github.com/AnarresyUrras/despensa/actions/runs/51177482118) also passed. Use two workers for the full isolated gate; keep focused checks and managed Auth-throttled runs at one worker. Preserve the required `test` check name. The benchmark/targeted jobs never substitute for the full gate. See TESTING.md for exact tiered checks and Windows alternatives.
