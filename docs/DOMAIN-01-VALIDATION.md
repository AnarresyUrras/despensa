# DOMAIN-01 (#70) — release acceptance review

Status: **not ready for rollout**. Keep the v2 read and write flags disabled in production. Do not cut over an existing production household as part of this issue validation.

## Review scope

The complete supplied working-tree source (including accumulated DOMAIN-01 patches) was reviewed against issue #70 and ADR 0002. The archive excludes the repository-root `data/demo-data.json` and the installed dependency tree. An isolated Node test run and JSX parsing are not a substitute for the complete Vitest, strict ESLint and production build checks on Node 24.

## Read compatibility correction

- Retain the six existing navigation entries and household invitation footer for a v2 household.
- Expose catalog prices and observations, movement history and existing spending statistics from the authoritative v2 snapshot. No legacy write callbacks are attached to these views.
- Use receipt totals in cents for new purchases and keep legacy per-unit price semantics. Do not assign undated purchases an invented date.
- Treat open and move as distinct events, not stock deductions. Preserve movement IDs and chronological history.
- Recompute the Berlin calendar day and shopping decision time without waiting for another server mutation.

## Acceptance and rollout blockers

The following are outstanding, not waived or moved to separate issues:

| Area | Remaining work / evidence required |
| --- | --- |
| Catalog | Create, edit, remove observations and entries; explicitly link catalog purchases to product identities and preserve price history, savings and atomic receipt semantics. Current v2 access is read-only. |
| Shopping | Create/edit manual entries, check/uncheck derived requirements, dismiss/restore and clear history; reconcile linked purchase decisions without writing derived rows. |
| Cooking plan | Create/change/cancel scheduled cooking slots, invalidate affected requirements atomically, and bind completion to the expected slot instance (including `instanceId`), not just `cookId` and `recipeId`. The current RPC can accept a stale completion if the same slot is reassigned to the same recipe. |
| Purchase retry | In `register_batch_purchase`, the time-dependent expiry rejection precedes lookup of an existing ledger receipt. A valid retry after the expiry date must return the original receipt without changing inventory; only a new request should be rejected. |
| Existing workflows | Review barcode, category management, inventory editing/deletion, free expense entry, dashboard shortcuts, filters and local/demo persistence against the legacy behavior. Local mode currently retains legacy records with targeted cooking continuity improvements, not a fully versioned local snapshot. |
| Integration | Exercise real browser sessions against the isolated test project, including reconnect, persistent queue, attachment uploads, cross-tab reconciliation, and full purchase/cook/reserve/consume/recook. Confirm all eight issue acceptance criteria. |
| Release checks | Run complete Vitest, strict lint, build and all SQL migration checks using fictional data. Document results and recovery procedure; no production deployment or migration without explicit authorization. |

## Local verification commands

```powershell
npm test
npm run lint
npm run build
git diff --check
```

The new read compatibility tests cover receipt totals and movement preservation. The added React tests exercise navigation-scoped catalog and movement views, spending and undated records. Their execution in the full Vitest environment remains required.
