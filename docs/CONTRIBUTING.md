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

1. Select an issue from the Ready column.
2. Assign yourself to the issue.
3. Move the issue to In Progress.
4. Create a branch from the latest version of `main`.
5. Implement the required changes.
6. Add or update relevant tests.
7. Run local validation.
8. Create a pull request.
9. Move the issue to In Review.
10. Address review findings.
11. Move the issue to Testing when final validation is required.
12. Merge after all mandatory CI checks pass.
13. Move the issue to Done.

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

Large issues should be divided into smaller implementation tasks where possible.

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

### Watch mode

```bash
npm run test:watch
```

### Test coverage

```bash
npm run test:coverage
```

### Static analysis

```bash
npm run lint
```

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

Use the appropriate closing keyword in the pull request description:

```text
Closes #123
```

Use `Refs #123` when a pull request contributes to an issue without completing it.

### Merge strategy

The project uses squash merging.

Pull requests must not be merged when mandatory CI checks fail.

Feature branches should be deleted after successful merging.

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