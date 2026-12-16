# Testing

## Requirements

- Node.js 24.x
- npm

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
| `npm run lint` | Run ESLint |
| `npm run build` | Create the production build |

Run the PR automation tests separately:

```bash
python -B -m unittest discover -s .github/scripts -p "test_*.py" -v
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

The local suite currently defines ten workflows, each executed in both Chromium
projects (20 expected test executions):

- Kitchen draft cancellation and layout save/reload.
- Pantry product creation, package consumption and confirmed deletion.
- Freezer batch creation, portion deduction and partial box transfers.
- Catalog purchase recording and shopping-list purchase confirmation.
- Structured ingredient matching and explicit recipe completion, plus legacy
  ingredient consumption and shopping-list reconciliation.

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
npm run build
npm run test:e2e
git diff --check
```

Run the Python automation tests when changes affect pull request automation.

## Continuous Integration

GitHub Actions automatically runs:

- PR automation tests.
- Dependency installation.
- ESLint.
- Application tests.
- Production build.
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

Set `E2E_SUPABASE_URL` to `https://cyluqruipskptjqddeel.supabase.co` and supply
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