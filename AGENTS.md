# Vorratsmanager project instructions

Repository: AnarresyUrras/despensa. React, Vite, JavaScript, Supabase PostgreSQL/Auth/Storage/Realtime. Inspect current manifests and schema before changing code.

Read docs/CONTRIBUTING.md, docs/ARCHITECTURE.md and docs/DEFINITION_OF_DONE.md where present. Current validation commands: npm ci (when dependencies need installation), npm test, npm run lint, npm run build. Verify scripts in package.json. Add permanent regression tests for every bugfix, including relevant edge cases; demonstrate RED then GREEN when possible. Protect household isolation, existing data, offline synchronization and concurrent inventory operations. Never use production data in tests. Follow issue IDs, branch conventions and English repository content. Never commit, push, merge or modify production without explicit authorization. Report actual validation and blockers. Use global Anarres skills when requested.

### Application translations

When a feature adopts the translation API, use stable, namespaced keys and add the German message first. Test German fallback for missing locale entries; never render an internal key or store translated identifiers. See [the translation conventions](docs/INTERNATIONALIZATION.md).

### Issue lifecycle

- One issue = one development branch = one pull request per repository. Before starting or resuming work, inspect the issue state, existing branches, linked pull requests and dependencies. Reuse the active branch and PR; never create another branch, PR or issue merely for the next implementation phase.
- Before implementing a new issue, update the local `main` branch from `origin` using a fast-forward-only update, then create a clean, dedicated Git worktree with its own issue branch based on that updated `main`. Verify that the worktree is clean before starting tests or implementation. Never reuse another issue's worktree or discard existing changes to update `main`. When resuming an existing issue, reuse its branch and worktree; if the worktree is missing, recreate it for the existing branch rather than making a new branch.
- Keep all implementation phases and regression tests in the same branch as incremental commits. Use a draft PR while work is incomplete. A passing partial CI run is not permission to merge or close the issue.
- Do not reopen completed issues, split scope into separate tickets, or create follow-up issues without explicit user authorization. If a previous PR has already merged but the issue remains open, report the discrepancy and reconcile the existing work with the agreed acceptance criteria before proposing a recovery plan.
- Before the final merge, verify the actual changed files, the agreed acceptance criteria, deployment requirements and validation results for the current PR head. Record any explicitly accepted scope reductions and outstanding risks. Use `Closes #<issue-number>` for the primary issue; use `Refs` only for an unfinished draft, a genuinely secondary issue, or an explicitly authorized exception. Do not merge a partial PR as a routine workflow.
- Never commit, push, merge, delete branches or change production data without explicit authorization. After an authorized merge into the default branch, verify that the issue closed and that the project status is Done, or report what could not be verified or updated.
