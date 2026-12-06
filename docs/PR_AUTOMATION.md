# Pull request description automation

The `PR description` workflow fills the existing pull request template for
same-repository pull requests, then refreshes CI evidence after the `CI`
workflow completes. It uses repository metadata, the linked issue, commit
summaries, changed files, and the CI run for the current PR head SHA.

Use the existing branch convention (for example `ci/DEV-05-description`), or
include `(#26)` in the PR title or a commit subject to identify the issue.
An explicit `Closes #26` is preserved. An inferred association uses `Refs #26`
because automation cannot decide that all acceptance criteria are fulfilled.

A fresh template becomes an automatically maintained section. Existing custom
PR descriptions and Dependabot release notes are kept; a separate managed CI
section is appended. Keep custom notes outside the managed comment markers,
because the generated section is refreshed when the workflow runs. The
optional `workflow_dispatch` trigger can refresh an existing open PR.

The workflow records actual CI step results and parses reported Vitest and
ESLint counts when logs are available. Expected failures are shown as such.
If a run does not exist, validation remains pending. If evidence is missing,
it is marked as not recorded; it is never fabricated. Local RED/GREEN runs,
manual browser checks, external deployments, exact counts of newly added
assertions, and semantic review conclusions are not derivable from CI alone.
The issue's background and out-of-scope sections provide context; commit
subjects and changed files describe implementation evidence, not an AI review.

## Security and verification

The privileged workflow executes only code from the trusted default branch.
It does not check out PR code, download executable artifacts, or run shell
commands assembled from issue content. Fork PRs and stale CI results are
ignored. Permissions are limited to repository/issue/Actions reads and PR
metadata writes. There are no additional external services or secrets.

Run the automation unit tests locally:

```bash
python -B -m unittest discover -s .github/scripts -p "test_*.py"
```

The ordinary CI workflow runs these tests too. After this change is merged,
verify a new test PR is populated and that its validation section refreshes
when CI finishes. GitHub repository or organization settings must permit the
workflow token to write pull request metadata. The new privileged workflow
is not active until it exists on the default branch. Existing manually
written descriptions are not overwritten.
