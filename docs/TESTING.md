# Testing

## Requirements

- Node.js 24.x
- npm (see [dependency inventory](DEPENDENCIES.md))
- Python 3 for the independent GitHub PR-automation tests

All required testing dependencies are already declared in `package.json`.

Install them using:

```bash
npm ci
```

## Commands

| Command | Description |
|---|---|
| `npm test` | Run the Vitest application tests (not Playwright) |
| `npm run test:watch` | Run tests automatically when files change |
| `npm run test:coverage` | Generate a coverage report in `coverage/index.html` |
| `npm run lint` | Run blocking ESLint checks |
| `npm run test:lint` | Validate lint-rule contracts |
| `node scripts/check-module-boundaries.mjs` | Audit production module boundaries |
| `npm run test:ocr-assets` | Validate local OCR assets and preparation |
| `npm run build` | Create the production build |

Run the PR automation tests separately:

```bash
python3 -B -m unittest discover -s .github/scripts -p "test_*.py" -v
```

## Real browser testing (Playwright)

Install the Chromium browser after installing the locked npm dependencies:

```bash
npx playwright install chromium
```

On Linux CI, install the required operating-system libraries as well:

```bash
npx playwright install --with-deps chromium
```

| Command | Description |
|---|---|
| `npm run test:e2e` | Run the complete local-mode browser suite |
| `npm run test:e2e:ui` | Open Playwright's interactive test runner |
| `npm run test:e2e -- --list` | List discovered browser tests without running them |
| `npm run test:e2e -- --project=chromium-desktop` | Run only desktop Chromium |
| `npm run test:e2e -- --project=chromium-mobile` | Run the Pixel 7 Chromium device profile |
| `npm run test:e2e -- e2e/local-cooking.spec.js` | Run a single named spec in both projects |

The suite starts a dedicated production-style Vite preview on
`http://127.0.0.1:4179`, using a separate `dist-e2e/` build. It explicitly clears
the Supabase URL and public key for that build, even if a developer's usual
environment files contain real credentials. It does not reuse an existing
server. Tests must verify local mode and use fresh, isolated browser contexts.
The shared network guard blocks unexpected outbound HTTP and WebSocket traffic.
The exact external Google Fonts stylesheet is fulfilled with empty CSS locally
instead of contacting Google's servers. Service workers are blocked.

The maintained local journeys run in desktop and mobile Chromium. Use
`npm run test:e2e -- --list` for current discovery and read the actual run to
report executions; do not reuse an old fixed count. Coverage includes:

- Kitchen draft cancellation and layout save/reload.
- Pantry product creation, package consumption and confirmed deletion.
- Freezer batch creation, portion deduction, partial box transfers, and measured stock in Bestand and Lagerorte.
- Catalog purchase recording and shopping-list purchase confirmation.
- Structured ingredient matching and explicit recipe completion, plus legacy
  ingredient consumption, explicit stock linking, and shopping-list reconciliation.

All fixtures are fictional. Tests seed only their own browser context and verify
persisted mutations after interaction; reloads must not reseed the same context.
The suite uses two workers, a 30-second test timeout, a bounded server startup
timeout and no retries. The mobile browser profile is an emulation, not a physical
device. Do not equate this local suite with real Supabase coverage.

### Failure diagnostics

The HTML report is written to `playwright-report/`. Failure traces and
screenshots are written to `test-results/`. These outputs and the browser build
are ignored by Git.

```bash
npx playwright show-report
npx playwright show-trace "<path-to-trace.zip>"
```

If port 4179 is occupied, stop the unrelated local process before retrying.
The suite deliberately refuses to reuse it. If Chromium binaries are missing,
run the browser installation command above. Diagnose selector and application
failures from the trace instead of introducing arbitrary sleeps or forcing clicks.

In CI, the local browser tests are part of the existing mandatory test job.
Only Chromium and its required system dependencies are installed. Failed browser
runs upload a report and test-result artifact with seven-day retention. Check
the actual test output and elapsed time in the CI log; record counts, timings,
and any failure in the PR rather than assuming a predicted test count is evidence.

## Test Structure

```text
tests/
  setup.js
  helpers.jsx
  unit/
  integration/
e2e/
  local-fixtures.js
  local-*.spec.js
playwright.config.mjs

.github/scripts/
  test_pr_description.py
```

- `setup.js`: shared test configuration, local storage cleanup, network restrictions and barcode scanner mock.
- `helpers.jsx`: fictional test fixtures and reusable test helpers.
- `unit/`: isolated business logic tests.
- `integration/`: application behavior and user interactions using React Testing Library and jsdom.
- `e2e/`: isolated real-browser local-mode workflows, independent of Vitest.
- `test_pr_description.py`: automated tests for pull request description generation and CI result reporting.

## Testing Rules

- Automated tests must never access the production Supabase database.
- `vitest.config.mjs` disables real Supabase configuration.
- Network requests are blocked in `tests/setup.js`.
- Cloud initialization tests use a mocked Supabase client.
- Test fixtures must contain fictional data only.
- Test fixtures in `tests/helpers.jsx` are independent of the demonstration dataset.
- Existing household data must not be modified by automated tests.
- Tests must remain independent and reproducible.
- Regression tests must not be removed or weakened to make a bugfix pass.
- Known defects are documented in `tests/integration/known-issues.test.jsx` using `test.fails`.

By default, `confirm()` returns `true` and `prompt()` returns `null`. Use `answerPrompts()` to configure specific responses.

## Household Initialization Tests

The household initialization regression tests verify that:

- New cloud households contain no preloaded inventory data.
- Default storage categories are created correctly.
- Existing household data is preserved.
- Legacy household data remains compatible.
- Local mode uses fictional demonstration data on first launch.
- Explicit demo resets restore fictional data.
- Independently initialized datasets do not share mutable state.
- Household creation and invitation labels are generic.

Relevant test files:

- `tests/unit/household-initialization.test.js`
- `tests/integration/household-cloud-initialization.test.jsx`
- `tests/integration/household-local-initialization.test.jsx`

The demonstration dataset is maintained in `data/demo-data.json`. It must never be used to initialize a new cloud household.

## Writing New Tests

Example:

```jsx
import { test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click } from '../helpers.jsx';

test('consumes one closed package', () => {
  renderApp({
    stock: [
      {
        id: 'test-product',
        name: 'Test product',
        location: 'Schrank 1',
        closed: 2,
        opened: 0,
        unit: 'Packungen'
      }
    ]
  }, 'Vorrat');

  click(screen.getByTitle('Geschlossene Packung verbrauchen'));

  expect(state().stock[0].closed).toBe(1);
});
```

## Bugfix Workflow

Every bugfix must include permanent regression tests.

1. Reproduce the defect.
2. Add regression tests.
3. Verify that the tests fail for the expected reason (RED).
4. Implement the fix.
5. Verify that the regression tests pass (GREEN).
6. Run the complete test suite.
7. Run lint and build.
8. Document the actual validation results in the pull request.

## Validation Before Creating a Pull Request

```bash
npm test
npm run lint
npm run test:lint
node scripts/check-module-boundaries.mjs
npm run test:ocr-assets
npm run build
node --test e2e/cloud/environment.test.mjs
npm run test:e2e
git diff --check
```

Run the Python automation tests when changes affect pull request automation.

## Continuous Integration

GitHub Actions automatically runs:

- PR automation tests.
- Dependency installation.
- Blocking ESLint, lint contracts and module boundaries.
- Application tests and OCR asset contracts.
- Production build and a credential-free cloud-environment guard.
- Local-mode Playwright tests in desktop and mobile Chromium, with failure artifacts.

Lint and the browser suite are blocking checks. The existing CI job retains all
its prior validation steps.

All mandatory CI checks must pass before merging.

The pull request description automation records available CI validation results. Local RED and GREEN results must be documented separately when they cannot be obtained from CI.

## Cloud Browser Tests

The separate cloud suite uses only the approved `despensa-test` project.
It covers authenticated sessions, household creation and joining through RPC
fixtures, Realtime inventory creation, updates and deletion, reload persistence,
UI household isolation and concurrent inventory operations. Desktop and mobile
Chromium profiles are supported. The last-unit conflict uses authenticated RPCs.

Set `E2E_SUPABASE_URL` to the approved isolated project configured in
[the workflow](../.github/workflows/cloud-e2e.yml) and supply
`E2E_SUPABASE_PUBLISHABLE_KEY` and `E2E_SUPABASE_SECRET_KEY` through the process
environment using test-project keys only. Never commit or print credentials.

```bash
node --test e2e/cloud/environment.test.mjs
npx playwright test --config=playwright.cloud.config.mjs
```

The `Cloud E2E` GitHub Actions workflow runs automatically on every push to `main` (including merged pull requests) and can also be triggered manually. It runs on the default branch
using the `despensa-test` environment and its two key secrets. It is not a
required PR check. The environment guard also runs in mandatory CI without
credentials. Cloud screenshots and traces are disabled; no cloud artifacts
are uploaded. The cloud suite uses one worker and a separate build and port
(4180). Do not run local and CI cloud suites concurrently.

Fixtures create uniquely named fictional users and households and delete the
created users during teardown, relying on database cascade cleanup. Check
that fixture records are removed after execution. Abrupt process termination
can leave records behind. The opt-in `E2E_VERIFY_TIMEOUT_CLEANUP=true` regression
intentionally fails by timeout; verify cleanup separately and unset the flag
before normal runs. Never delete unrelated test-project records.

## Current Testing Limitations

The automated test suite does not fully cover:

- Database Row-Level Security policies.
- Real Storage permissions and file uploads.
- Realtime workflows outside the covered inventory scenarios.
- Concurrent operations outside the covered inventory scenarios.
- Physical barcode scanners and mobile cameras.
- Visual appearance and CSS rendering on physical devices.

SQL fixtures under [supabase/tests](../supabase/tests) are not executed by the
standard PR workflow. Run them only against a disposable database according
to each fixture’s prerequisites.

The cloud suite provides targeted multiuser inventory coverage, not a complete
RLS audit or a guarantee of simultaneous request arrival. The local browser
tests do not provide real Supabase coverage.

Production credentials and production household data must never be used for testing.

## Related Documentation

- [Contribution Guidelines](CONTRIBUTING.md)
- [Software Architecture](ARCHITECTURE.md)
- [Definition of Done](DEFINITION_OF_DONE.md)
- [Pull Request Automation](PR_AUTOMATION.md)
- [Code Review](CODE_REVIEW.md)

## Required authenticated preflight before opening a PR (#251)

**Every working-branch push and pull request** (`work/**`, `feature/**`, `fix/**`, `main` and `master`) runs the existing required `CI / test` job. It executes lint, all JavaScript checks, build, local browser scenarios and all 74 authenticated v2 cases (37 desktop and 37 mobile), plus both SQL automation regressions, against a fresh loopback Supabase stack on the Linux runner. A missing, filtered, skipped, expected-to-fail or failed v2 scenario is not green; teardown is part of the gate. Use the completed push CI for the exact proposed commit **before opening even a draft PR**. The PR workflow repeats the same protection; an affected-flow check alone never permits review, merge or deployment. No Docker or WSL is required on a contributor's Windows computer.

For rapid iteration, use `npm test -- <file>` locally and (after the workflow is on main) the GitHub Actions **V2 focused development check** with an exact `e2e/v2/<name>.spec.js` file. It runs lint, JS, build, fresh isolated migrations, both SQL tests and the selected browser cases in both device projects, with verified teardown. Unlike the full check, the focused job has a distinct name and cannot satisfy the merge gate. Use this only to shorten the inner development loop. Cross-feature, shared or unknown impact calls for the full check; never filter away impacted cases.

The full CI job uses pinned Supabase CLI 3.7.0 in a new disposable Linux runner; it accepts no remote credentials or URL, verifies an empty app schema, applies the reviewed migration chain in the established dependency order, creates the private test bucket via Storage, runs both transactional SQL tests, and checks users, households and objects return to zero before stopping the generated local stack. The browser receives only the local publishable key. Fixture sessions come from actual password sign-in within the individual test, not fabricated tokens or shared state across scenarios. Explicit login/logout, invitation, recovery/reauthentication and account switching remain genuine UI/network flows. Synthetic sessions and keys are never uploaded as artifacts. The permanent isolated full gate uses two workers; focused scenarios use one. The **V2 isolated benchmark** compares 1- and 2-worker full runs in independent runner jobs; it is not the required check. See [measured timing and isolation](TEST_PERFORMANCE.md#authenticated-v2-ci-test-02--251).

For an additional hosted release smoke in the approved managed test project, use fresh synthetic identities and run the affected authenticated flows plus Auth, Realtime and Storage; changes to backend, auth or sync and v1 retirement require the **full hosted** matrix. This is supplementary to the ephemeral gate, not a way to bypass it or change hosted Auth rate limits. The existing managed-test preflight remains available for explicitly approved isolated runs. Do not copy production data or keys. Keep the existing protected test-project environment and branch restrictions unchanged.

The alternative complete contributor-side gate is:

```bash
npm run prepr
```

Install Chromium once with `npx playwright install chromium` and use the exact approved isolated test project with the reviewed branch migrations. Set `E2E_V2_SUPABASE_URL`, `E2E_V2_SUPABASE_PUBLISHABLE_KEY` and `E2E_V2_SUPABASE_SECRET_KEY` only in the local process environment, or supply a fresh one-use account pool via `E2E_V2_FIXTURE_FILE` (JSON `{ projectUrl, groups }`, one triple of confirmed synthetic `{ email, password }` accounts per test). Never mix fixture modes. The hosted default remains one worker and genuine UI login, with an 11-second shared Auth admission interval. Account-pool mode requires the operator to verify and remove only owned synthetic households/accounts afterward. To check a single affected hosted flow choose `npm run test:e2e:v2 -- e2e/v2/shopping-planning.spec.js` (and equivalent Auth/Realtime/Storage scenarios). The local pre-PR command requires all cases; a filtered run is not a substitute.

The authenticated browser suite creates clean v2 households through their v2 constructor, not by inspecting existing homes. Actions are performed from the UI; SQL/RPC only seeds prerequisites or asserts persistence. The suite deliberately exercises different households and sessions, reloads and real sync. A typed or synthetic barcode proves the software path; it does not certify a particular phone camera.

### Scheduled work and the physical camera

The Playwright matrix also covers cooking and freezing a yield, removal of an ingredient added from a recipe, image-based receipt OCR with a real save, and loss of a successful response followed by a durable replay without duplicates. It also exercises real PDF text extraction and normalized ingredient mapping from the cooking picker, step navigation and timers, completion without freezing, stale recipe and purchase correction conflicts from two accounts, rule create/edit/pause/delete and concurrent rule changes, and the protection of referenced recipes and catalog products while unused entries and individual price observations can be removed. The test image is synthetic; it does not exercise a live phone camera. The catalog package-correction regression covers an existing product with paid history but no manual price: unsafe open-quantity edits are rejected, cancellation writes nothing, and a confirmed size correction survives reload while preserving stock and historic purchases. A second authenticated flow corrects a per-piece purchase to a known volume and verifies the historical amount stays visible after reload without a fabricated price per litre. The ephemeral PostgreSQL regression also exercises concurrency preconditions, replay, household isolation and incompatible historical units.

The clock-sensitive rules run separately against PostgreSQL via `npm run test:sql:v2`, which is required by `npm run prepr`. Install `psql` 17 or newer. Set `E2E_V2_DATABASE_URL` using the connection string of the allowlisted Supabase project (direct or session pooler), **not production**, without query parameters. For a native local PostgreSQL setup, use a loopback database named `squiroo_v2_test` with the branch's Supabase schema and migrations installed. Both SQL scenarios refuse preexisting households and roll back all changes. They test expired meal plans since activation, plans outside that window, favored-freezer priority and fallback, repeated execution, and the scheduler's active/paused consumption rules, stock, and restock alert. They invoke the scheduler function without changing cron or sending an email.

Before retiring v1, also test the barcode camera on a physical phone against a configured v2 **test** instance: allow camera access, scan a known EAN, verify the review and location, save, reload, and confirm the product and quantity. Don't treat Playwright device emulation, manual EAN entry or fixture-photo OCR as substitutes for this check.

Historical package correction (#341): unit coverage verifies selection and derived
price/recipe/shopping effects; SQL fixture `historical_package_correction.sql` tests
exact selected changes, other sizes, immutable paid and stock records, access,
audit, voids, stale writes and replay in the isolated ephemeral CI database. The
authenticated catalog browser journey covers unselected rows, preview, cancellation,
confirmation and persisted reloading on desktop and mobile.

#345 adds the current product editor's historical correction entry. Its integration
and authenticated desktop/mobile regression verifies the separate form, no
preselection, saved (not unsaved) package suggestion, cancellation, successful
historical correction, preserved product draft, and restoration when confirmed
history becomes unavailable. The existing detail entry remains supported.

#348 uses the earliest compatible, confirmed purchase line with unknown promotion
status as the habitual-price estimate when no explicit manual or regular price
exists. Regular purchases retain the quantity-weighted estimate. Known promotions,
zero amounts, incompatible units and unallocated receipt coupons cannot initialize
this estimate. The amount is normalized to the current package size; immutable
paid lines, manual reference and target prices are untouched. Voids and historical
corrections recalculate the estimate without backfill or new database writes.
The photo receipt and delivery PDF authenticated tests verify the visible habitual
price after real saves, including multipacks and bonus tender. Editing package
metadata alone never persists the derived price as manual.
