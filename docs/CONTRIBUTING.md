# Contributing to Vorratsmanager

Thank you for your interest in contributing to Vorratsmanager.

This document describes the development workflow, coding standards and contribution requirements.

## 1. Getting Started

### Prerequisites

- Git
- Node.js 24.x (as declared in `package.json`)
- npm (engine compatibility is enforced via `.npmrc`)
- A Supabase project for cloud functionality

### Installation

Clone the repository:

```bash
git clone https://github.com/AnarresyUrras/despensa.git
cd despensa
```

Install dependencies:

```bash
npm ci
```

Configure the required environment variables using the provided example configuration.

Never commit confidential environment variables.

Start the development server:

```bash
npm run dev
```

## 2. Development Workflow

The project follows an issue-driven Kanban workflow.

1. Select an existing issue from the Ready column and check its actual status, dependencies, linked PRs and existing branches.
2. Assign yourself to the issue.
3. Move the issue to In Progress.
4. Reuse the existing issue branch; create one from the latest version of `main` only when none exists.
5. Implement the required changes in incremental commits on that branch.
6. Add or update relevant tests.
7. Run local validation.
8. Create or update the single PR for the issue. Use a draft while work remains incomplete.
9. Move the issue to In Review when the agreed implementation scope is complete.
10. Address review findings in the same branch and PR.
11. Move the issue to Testing when final validation is required.
12. Verify the agreed acceptance criteria, actual changed files, release prerequisites and all mandatory CI checks for the current PR head. Merge only with explicit authorization and a closing reference for the primary issue.
13. Verify that the issue closed automatically and that the project status is Done; report any discrepancy.

### Issue lifecycle

- One issue = one development branch = one pull request per repository. Before starting or resuming work, inspect the issue state, existing branches, linked pull requests and dependencies. Reuse the active branch and PR; never create another branch, PR or issue merely for the next implementation phase.
- Keep all implementation phases and regression tests in the same branch as incremental commits. Use a draft PR while work is incomplete. A passing partial CI run is not permission to merge or close the issue.
- Do not reopen completed issues, split scope into separate tickets, or create follow-up issues without explicit user authorization. If a previous PR has already merged but the issue remains open, report the discrepancy and reconcile the existing work with the agreed acceptance criteria before proposing a recovery plan.
- Before the final merge, verify the actual changed files, the agreed acceptance criteria, deployment requirements and validation results for the current PR head. Record any explicitly accepted scope reductions and outstanding risks. Use `Closes #<issue-number>` for the primary issue; use `Refs` only for an unfinished draft, a genuinely secondary issue, or an explicitly authorized exception. Do not merge a partial PR as a routine workflow.
- Never commit, push, merge, delete branches or change production data without explicit authorization. After an authorized merge into the default branch, verify that the issue closed and that the project status is Done, or report what could not be verified or updated.

## 3. Issue Management

Each issue should contain:

- A clear title
- Background and context
- An objective
- Technical or functional requirements
- Acceptance criteria
- Required tests
- Relevant dependencies

### Priority

| Priority | Meaning |
|---|---|
| P0 | Critical |
| P1 | High |
| P2 | Medium |
| P3 | Low |

### Effort

| Effort | Estimated complexity |
|---|---|
| XS | Very small |
| S | Small |
| M | Medium |
| L | Large |
| XL | Very large |

Large issues may be divided into smaller implementation tasks or checklist items within the same issue, branch and PR. Separate follow-up issues require explicit user authorization and an independently defined scope. Do not merge one implementation phase at a time as a routine workflow.

Use repository labels to classify issues by priority, type and affected areas.

Use the GitHub Project to manage issue status and effort.

## 4. Branch Naming Convention

Use the following format:

`<type>/<issue-id>-<short-description>`

### Branch types

| Type | Purpose |
|---|---|
| feature | New functionality |
| fix | Bug fixes |
| security | Security improvements |
| refactor | Code restructuring |
| docs | Documentation |
| test | Testing improvements |
| chore | Maintenance |
| ci | Continuous integration |

### Examples

- `feature/DB-02-persistent-outbox`
- `fix/BUG-01-shopping-list`
- `security/SEC-01-remove-private-data`
- `refactor/DB-01-database-migrations`
- `docs/DEV-01-development-standards`
- `test/database-integration`
- `chore/update-dependencies`

Always create new development branches from an up-to-date `main` branch.

```bash
git switch main
git pull origin main
git switch -c feature/ISSUE-ID-short-description
```

Direct commits to `main` are not permitted.

## 5. Commit Messages

The project follows the Conventional Commits specification.

### Format

`<type>(<scope>): <description>`

The scope is optional.

### Commit types

| Type | Purpose |
|---|---|
| feat | New functionality |
| fix | Bug fixes |
| refactor | Internal code improvements |
| docs | Documentation |
| test | Automated tests |
| chore | Maintenance |
| ci | Continuous integration |
| perf | Performance improvements |
| build | Build system changes |
| style | Formatting changes without behavioral changes |

### Examples

```text
feat(recipes): add cooked meal batches
fix(sync): preserve pending operations
refactor(auth): extract session management
docs: update architecture documentation
test(inventory): cover concurrent deductions
ci: add automated secret scanning
chore(deps): update development dependencies
```

### Guidelines

- Write commit messages in English.
- Use the imperative mood.
- Keep descriptions concise.
- Avoid unrelated changes in the same commit.
- Do not include confidential information.

## 6. Coding Standards

### General principles

- Prefer readable and maintainable solutions.
- Follow the existing coding conventions.
- Avoid unnecessary complexity.
- Keep functions focused on a single responsibility.
- Avoid duplicated business logic.
- Use descriptive names.
- Handle errors explicitly.
- Validate external input.
- Avoid introducing unnecessary dependencies.

### React

- Prefer focused and reusable components.
- Separate presentation from business logic.
- Extract reusable stateful logic into custom hooks.
- Avoid unnecessary state duplication.
- Clean up subscriptions and asynchronous effects.
- Consider accessibility when implementing user interfaces.

### Frontend module ownership

- Keep App.jsx focused on application composition and
  necessary cross-feature coordination.
- Place feature-specific views, UI hooks and action
  controllers under the corresponding feature directory.
- Place reusable presentation components in components/.
- Place genuinely reusable hooks in hooks/.
- Keep pure domain calculations independent of React.
- Reuse the established services and atomic write
  coordination for external operations.
- Preserve the single confirmed household data source.
- Avoid imports from feature modules back into App.jsx.
- Pass cross-feature dependencies explicitly.
- Preserve household reset, session isolation and
  pending operation guards when introducing new state.
- Add unit tests beside the corresponding test area
  and integration tests for affected user workflows.

Before submitting architecture-related changes, run:

    node scripts/check-module-boundaries.mjs
    npm run lint
    npm run test:lint
    npm test
    npm run build

Review module size, dependency direction and ownership.
Passing the import audit is not a substitute for
reviewing runtime dependencies or data integrity.

Use isolated environments and fictional records for
functional smoke tests involving cloud services.

### Database

- Use version-controlled migrations for schema changes once the migration workflow is established.
- Preserve existing production data.
- Validate authorization on the server.
- Review Row-Level Security policies.
- Use transactions for related business operations.
- Consider concurrent access and idempotency.

### Language

Use English for:

- Source code identifiers
- Code comments
- Commit messages
- GitHub issues
- Pull requests
- Technical documentation

User-facing application text should follow the application's supported languages.

## 7. Testing

Run the relevant checks before creating a pull request.

### Automated tests

```bash
npm test
```

See [Test performance and development workflows](TEST_PERFORMANCE.md) for
environment classification, targeted commands, worker overrides and DEV-06
benchmark results. Targeted runs do not replace the full regression suite.

### Watch mode

```bash
npm run test:watch
```

### Test coverage

```bash
npm run test:coverage
```

### Static analysis

Run the mandatory static analysis checks:

```bash
npm run lint
npm run test:lint
node scripts/check-module-boundaries.mjs
```

ESLint requires zero errors and zero warnings.
All three checks are mandatory in CI.

The lint contract tests verify that valid code is
accepted and invalid code triggers the expected rules.
They run through Node.js without React rendering,
jsdom or database access.

When updating lint dependencies:

- Keep ESLint and its related plugins compatible.
- Verify Node.js engine and peer dependency requirements.
- Never bypass dependency conflicts with force or
  legacy-peer-deps.
- Preserve existing lint coverage.
- Update lint contract tests when rules change.
- Run the complete application regression suite.

The project uses the automatic JSX runtime in Vite
and Vitest. Do not import React solely to use JSX.
Retain imports required by explicit React API usage.

TypeScript is a development-only peer dependency
of the React lint plugin. Application source code
remains JavaScript.

### Production build

```bash
npm run build
```

### Testing requirements

- New business logic should include unit tests.
- Bug fixes should include regression tests.
- Relevant integration scenarios should be covered.
- Existing tests must continue to pass.
- Test data must be fictional.
- Tests must not modify production household data.

## 8. Pull Requests

All changes must be introduced through pull requests.

### Pull request requirements

- Use a descriptive English title.
- Follow Conventional Commits for the title.
- Link the corresponding issue.
- Complete the pull request template.
- Describe implementation decisions.
- Document relevant database changes.
- Include screenshots for relevant UI changes.
- Add or update relevant tests.
- Resolve review findings.
- Ensure all required CI checks pass.

### Linking issues

Use the closing keyword for the primary issue in the final pull request description:

```text
Closes #123
```

Use `Refs #123` only for unfinished drafts, genuinely secondary issues or explicitly authorized exceptions. Continue incomplete work in the existing PR and replace the primary reference with `Closes #123` before the final merge. Record any explicitly accepted scope reductions and remaining risks.

### Merge strategy

The project uses squash merging.

Pull requests must not be merged when mandatory CI checks fail, validation for the current PR head is missing, or the agreed issue scope remains incomplete. Green CI alone is insufficient. Verify that the expected implementation files are actually included.

Merge, push and branch deletion require explicit authorization. After merging into `main`, verify the primary issue is closed and the project status is Done. Report discrepancies rather than silently reopening issues.

## 9. Security and Privacy

Never commit:

- Confidential API keys
- Database passwords
- Supabase service-role credentials
- Authentication tokens
- Private household data
- Personal documents
- Production database exports

Use fictional demonstration and test data.

Do not publish sensitive security findings in public GitHub issues.

Review database and Storage authorization whenever changes affect access control.

## 10. Documentation

Update relevant documentation when changes affect:

- Application behavior
- Architecture
- Database schema
- Configuration
- Development workflow
- Security
- Deployment
- Known limitations

Relevant documentation:

- [Software Architecture](docs/ARCHITECTURE.md)
- [Definition of Done](docs/DEFINITION_OF_DONE.md)

Significant architectural decisions should be documented using Architecture Decision Records.

## 11. Definition of Done

All contributions must satisfy the applicable requirements described in the [Definition of Done](docs/DEFINITION_OF_DONE.md).

An issue is not considered complete until its acceptance criteria are fulfilled and all mandatory CI checks pass.
