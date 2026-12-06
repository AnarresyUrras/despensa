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
| `npm test` | Run all automated application tests |
| `npm run test:watch` | Run tests automatically when files change |
| `npm run test:coverage` | Generate a coverage report in `coverage/index.html` |
| `npm run lint` | Run ESLint |
| `npm run build` | Create the production build |

Run the PR automation tests separately:

```bash
python -B -m unittest discover -s .github/scripts -p "test_*.py" -v
```

## Test Structure

```text
tests/
  setup.js
  helpers.jsx
  unit/
  integration/

.github/scripts/
  test_pr_description.py
```

- `setup.js`: shared test configuration, local storage cleanup, network restrictions and barcode scanner mock.
- `helpers.jsx`: fictional test fixtures and reusable test helpers.
- `unit/`: isolated business logic tests.
- `integration/`: application behavior and user interactions using React Testing Library and jsdom.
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

Lint is currently non-blocking. Existing warnings must be documented, and new errors must not be introduced.

All mandatory CI checks must pass before merging.

The pull request description automation records available CI validation results. Local RED and GREEN results must be documented separately when they cannot be obtained from CI.

## Current Testing Limitations

The automated test suite does not fully cover:

- Real Supabase authentication.
- Database Row-Level Security policies.
- Real Storage permissions and file uploads.
- Realtime synchronization between multiple devices.
- Concurrent inventory operations against a real database.
- Physical barcode scanners and mobile cameras.
- Visual appearance and CSS rendering on physical devices.

Database integration tests require a dedicated test environment.

Production credentials and production household data must never be used for testing.

## Related Documentation

- [Contribution Guidelines](CONTRIBUTING.md)
- [Software Architecture](ARCHITECTURE.md)
- [Definition of Done](DEFINITION_OF_DONE.md)
- [Pull Request Automation](PR_AUTOMATION.md)
- [Code Review](CODE_REVIEW.md)