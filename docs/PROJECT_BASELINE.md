# Squiroo project baseline (DOC-01)

**Reviewed:** 2026-12-20 · **Code baseline:** [main at `a898db4`](https://github.com/AnarresyUrras/despensa/commit/a898db45714089bab21dbbf8226eddbf9e843345)
· **Tracking issue:** [#139](https://github.com/AnarresyUrras/despensa/issues/139)

Use this page for the current boundaries. The architecture chapters and feature
runbooks retain older validation and rollout notes as historical evidence.

## What is in the application today

- **Stock and shopping:** manual and scanned stock entry; package and physical
  amounts; explicit purchase confirmation distinct from ticking a list item;
  recipe shortage checks and voluntary substitution with a real stock item.
  The v1 purchase reconciliation is deployed; [#143](https://github.com/AnarresyUrras/despensa/issues/143)
  is still open and must not be interpreted as a v2 rollout.
- **Freezer:** a measured ingredient remains a single stock row, with its
  optional box shown in the map and inventory. Prepared meals/split batches keep
  portion-based records. A measured ingredient adds no cooked portions, and
  legacy TK cards are not implicitly converted.
- **Recipes:** structured ingredients, serving scaling, cooking steps and timers,
  optional stock deductions and freezer assignment when completing a recipe.
  Recipe photos and PDFs are private household attachments, not public assets.
- **Receipts and restock:** OCR is local to the browser. Review the parsed
  receipt before crediting purchases. Restock email uses a separately operated,
  opt-in server-side delivery path; see [EMAIL-01](../supabase/EMAIL-01.md).
- **Language:** the primary interface is still German. The branded manifest's
  metadata is not evidence that the whole UI supports English. Treat German
  labels in historical records, canonical quantities, stable IDs and
  translatable UI strings as distinct inputs for I18N.
- **Delivery:** the application is a Vite-built web/PWA deploy. SQL
  migrations and Edge Function/Cron configuration are independent of frontend
  deployment; a merged PR or a Vercel success badge does not prove a schema or
  scheduled job was changed.

## Environments and verification boundaries

| Environment | Use | Evidence and limits |
| --- | --- | --- |
| Local/demo | Vite with no Supabase URL/key. Browser storage; fictional seed only. | Vitest and local Chromium E2E exercise this mode or mocked cloud flows. No live cloud writes. |
| Isolated hosted test | Approved `despensa-test` environment for real Auth, RPC, Realtime and concurrent-stock tests. | Cloud E2E for the reviewed main commit [passed](https://github.com/AnarresyUrras/despensa/actions/runs/50568954805). Its fixtures and credentials never point at production. This suite is not a full RLS/Storage audit. |
| Production | Public application plus separately managed Supabase services. | [PR #187](https://github.com/AnarresyUrras/despensa/pull/187) deployment and public assets were verified; [main CI](https://github.com/AnarresyUrras/despensa/actions/runs/50568954793) passed. The preceding release verified the additive freezer schema and v1 storage contract at rollout. No production query, new smoke fixture or live configuration change was made for DOC-01. |

Keep production data, backup locations, connection strings, service credentials
and recipient information out of public docs. Hosted test keys belong only in the
test secret store. Use [Testing](TESTING.md), [Database maintenance](DATABASE.md)
and [Security](SECURITY.md) for the corresponding checks and permission boundaries.

## Configuration from the code

| Setting | Default / purpose |
| --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Leaving both unset uses demo/local mode. Configure the pair with a project's public client credentials for cloud mode; no service key in a Vite variable. |
| `VITE_OUTBOX_ENABLED` | Off unless explicitly `true`. Enables the durable outbox and the compatible offline-snapshot path; support still depends on the operation and storage contract. |
| `VITE_STORAGE_CONTRACT_GATE_ENABLED` | Off unless explicitly `true` or implied by the normalized storage flag. Enable only with the compatible storage-contract RPC already deployed. |
| `VITE_NORMALIZED_STORAGE_ENABLED` | Off unless explicitly `true`; the normalized runtime also requires the outbox. The flag is not an end-user setting or a production cutover procedure. Supported v2 writers do not imply parity. |
| `VITE_STRUCTURED_RECIPE_EDITING` | Available in local mode. Cloud editing is enabled by default and explicitly `false` disables the new editor; a compatible cloud schema is still required. |

The minimal sample is [`.env.example`](../.env.example). Settings in source are
not an inventory of the current hosted environment. See the [outbox ADR](adr/0001-persistent-synchronization-outbox.md)
and [normalized storage boundary](normalized-storage-runtime.md) for supported paths.

## Repository coordination

Issue statuses in the [roadmap](design/REDESIGN_ROADMAP.md) were checked
against the repository. No existing development branch for DOC-01,
I18N-01A or ONBOARD-01 was found in the inspected remote refs. GitHub Project
card fields were not independently verified or modified. A closed issue is
not proof that its project card is automatically set to Done.

## DOC-01 verification

The documentation diff passed a changed-file relative link and Markdown-anchor
check and `git diff --check`. Local checks passed on the reviewed checkout:
2,702 Vitest cases, ESLint, 45 lint contracts, the module-boundary audit,
5 OCR asset contract cases, 22 PR-automation cases, 10 cloud-environment guard
cases, and the production build. Playwright discovered 48 local browser cases;
their full execution and isolated Cloud E2E evidence come from the already
successful workflows on the source commit linked above, not a new hosted run
from this documentation work. No test was run against production.

## Next dependency

[Browser E2E (#138)](https://github.com/AnarresyUrras/despensa/issues/138) is
closed. Review this dependency baseline before starting
[translation infrastructure (#165)](https://github.com/AnarresyUrras/despensa/issues/165).
[Onboarding (#142)](https://github.com/AnarresyUrras/despensa/issues/142) depends
on both the translation infrastructure and language coverage, so it is not the
next independent implementation task. The [roadmap](design/REDESIGN_ROADMAP.md)
has the complete delivery order. See [Dependency inventory](DEPENDENCIES.md) for
locked versions, browser coverage and the maintenance snapshot.
