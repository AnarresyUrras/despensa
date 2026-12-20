# Definition of Done

An issue is considered complete only when all applicable requirements below have been fulfilled. Record checks that are not applicable and why. A documentation-only change does not install SQL, trigger production writes or require a production smoke test; validate changed commands and links, and distinguish inherited validation from checks run on the new diff.

## Implementation

- [ ] All acceptance criteria are fulfilled.
- [ ] The implementation follows the agreed architecture.
- [ ] Relevant error scenarios are handled.
- [ ] No unnecessary dependencies have been introduced.
- [ ] No unintended debugging code remains.

## Quality assurance

- [ ] Relevant unit tests have been added or updated.
- [ ] Required integration tests have been executed.
- [ ] Existing automated tests and relevant local browser tests pass.
- [ ] Regression scenarios are covered.
- [ ] ESLint reports zero errors and zero warnings.
- [ ] All lint contract tests pass.
- [ ] The module boundary audit passes.
- [ ] The production build succeeds.

## Security and privacy

- [ ] No confidential credentials are committed.
- [ ] No private household data is committed.
- [ ] Input validation is implemented where required.
- [ ] Authorization and access control have been considered.

## Database changes

- [ ] Database changes are version-controlled.
- [ ] Migrations have been tested locally.
- [ ] Existing data remains compatible.
- [ ] Relevant RLS policies and permissions have been reviewed.
- [ ] Recovery procedures are defined where necessary.

## Documentation

- [ ] Relevant documentation has been updated.
- [ ] New configuration requirements are documented.
- [ ] Known limitations are documented.

## Pull request

- [ ] All implementation phases use the same issue branch and pull request.
- [ ] Dependency or rollout prerequisites are explicit; no unresolved blocker is silently waived.
- [ ] The actual changed files and agreed acceptance criteria have been verified; any scope reductions and outstanding risks were explicitly accepted.
- [ ] The final pull request contains `Closes #<issue-number>` for the primary issue.
- [ ] The changes have been reviewed.
- [ ] All required CI checks pass for the current PR head.
- [ ] Deployment prerequisites have been verified where applicable.
- [ ] The pull request has been merged into the default branch with explicit authorization.
- [ ] The linked issue is closed and project status is Done, or any discrepancy has been reported.
