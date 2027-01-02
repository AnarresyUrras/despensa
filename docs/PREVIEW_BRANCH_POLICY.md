# Preview deployments: bounded release branches

Proposal after the Hobby build-rate limit blocked a validated release on 2027-01-02. Do not apply without approval. GitHub CI remains the source of complete automated test evidence; preview checks remain required for release readiness.

- `main` retains automatic production deployments.
- `release/**` is the only preview branch namespace. Create one when the related change set is ready for publication; require the full GitHub CI and Vercel Preview to succeed before merging.
- Every other branch (including `work/**`, `feature/**`, `fix/**`, `dependabot/**`) has no automatic Vercel deployment. GitHub CI continues for the existing push namespaces, all pull requests, and new `release/**` pushes.
- According to Vercel's Git configuration, glob rules use minimatch and a matching `true` rule overrides overlapping `false` rules. We deliberately default deny with `**` and allow only `main`/`release/**`.
- Existing draft or ready PRs based on `work/**` must be reopened as release branches on their tested exact tree when this policy is adopted. Do not bypass preview or required branch protection checks. Keep the original PR links as superseded and do not close them before replacement inclusion.
- This is not a quota bypass or a request to change plan. Wait for the provider's limit to reset; verify the first release preview and public domain after an authorized merge. No provider settings or production deployment are changed by preparing this local branch.

Reference: https://vercel.com/docs/project-configuration/git-configuration#gitdeploymentenabled
