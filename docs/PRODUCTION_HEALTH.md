# Production health and incident readiness (#325)

**Scope:** first offline-tested, no-new-service operating block, reviewed
2027-01-02. It adds a manual public frontend probe and an incident/usage
checklist. No production settings, scheduled checks, signups, notifications,
logging integration or deployment are activated by this change. A successful
probe establishes only what its public requests observed from its location.

## 1. Check a release without accounts or private data

From an installed repository (Node 24):

```sh
node scripts/check-public-health.mjs
node scripts/check-public-health.mjs --json
```

The command uses the canonical `www.squiroo.app` origin only. It makes six
fixed, unauthenticated GETs (root, three welcome pages, PWA manifest and
service worker) and up to twelve HEAD requests for the same-origin built
JavaScript/CSS assets directly referenced by the root document. It does not
load image/OCR bundles or execute scripts. Requests are sequential, limited by
a ten-second timeout each and a body cap (256 KiB for HTML, 16 KiB for the
manifest, 64 KiB for the worker); no redirects, cookies, credentials, query
strings or arbitrary targets. If the root no longer conforms to the expected
app shell, the probe does not follow its asset links. A loopback-only origin
option exists for synthetic local tests.

The probe checks expected response status, content type, app mount marker,
root `noindex` and manifest link, built asset routing, localized welcome
documents, and PWA manifest identity/scope. It detects stale app-shell links
serving an HTML fallback in place of JavaScript. Asset HEADs are a lightweight
routing sanity check, not a byte-integrity or execution check. The service
worker response is checked as nonempty JavaScript; registration, offline cache
behavior and installability still need browser tests.

Output contains only a fixed diagnostic ID, coarse outcome/reason, HTTP status,
request duration and check timestamp. The report never copies body contents,
headers, redirect destinations, asset filenames or exception messages. It
creates no files, performs no data writes, sends no alerts, and requires no
provider or application API key.

| Command exit | Meaning | Next action |
| --- | --- | --- |
| 0 | All public response contracts passed | Continue with commit, isolated backend and endpoint-specific verification. |
| 1 | At least one public request/contract failed, or the probe could not finish | Identify the failed check and repeat once from an independent connection. Distinguish probe failure from a confirmed incident. |
| 2 | Public contracts passed, but at least one request took 3 s or more | Treat as a slow observation, not confirmed outage; compare repeated checks and provider dashboards. |

An app shell without the expected `noindex` is significant even if it returns
HTTP 200. This is not a test of authorization. Never weaken private routes, RLS,
session checks or the crawler exclusion to clear a health warning.

This complements, rather than replaces, [the existing public SEO probe](SEO-01.md#repeatable-public-check)
(`node scripts/check-public-seo.mjs`, which also checks canonical URLs, robots,
sitemap and alternate-language links). A separate release record must verify
the actual Vercel **Production** deployment's Git commit/tree against the
reviewed commit. A healthy response cannot identify a deployed commit or
confirm that a SQL migration was installed. Do not equate Vercel Preview with
Production.

## 2. Synthetic critical paths and privacy boundaries

Use the existing test evidence, not live production accounts:

- Local browser tests cover app launch, recipes, purchases and storage flows
  using fictional demo data.
- The [main CI](../.github/workflows/ci.yml) includes disposable Supabase SQL
  and authenticated V2 browser tests; required CI must pass on the exact
  reviewed commit, including fixture cleanup.
- The [Cloud E2E workflow](../.github/workflows/cloud-e2e.yml) uses the isolated
  hosted test environment. Confirm its guarded project and use only fictitious
  fixtures. Neither CI nor a local public probe is authorization to create a
  production test account, send a signup or recovery email, upload a private
  file, run a production query, or inspect a real household.
- Consult [testing](TESTING.md), [security](SECURITY.md) and
  [database recovery](DATABASE.md) for what each check proves.

Do not install client tracking, analytics or a remote error collection SDK for
this phase. Supabase/Vercel/Resend provider dashboards are the initial
operator tools; read aggregate counts and durations only. Do not copy auth
tokens, network payloads, receipt/OCR content, household/member IDs, email
addresses, IP addresses, file paths or raw database/log messages into public
GitHub issues, CI output, incident notices or shared screenshots. Inspect a
specific private failure only under separate appropriate authorization.

Proposed private operating record (one row per review, not per household):
UTC timestamp, reviewed release/version, component, count/check outcome,
synthetic pass/fail numerator and denominator, coarse usage percentage,
duration bucket, action, next review. Keep it access restricted outside Git.
A single manual probe cannot estimate end-user availability, errors per user,
or latency percentiles from real traffic. Do not report those as measured.

## 3. Usage and budget check (no extra subscription)

This is the plan baseline for the small pilot, **not an account billing
snapshot**. The production backend owner confirmed the Pro/Micro configuration
and spend-cap decision; Hobby hosting and free mail are the working plan
assumptions from the existing setup. The actual current usage, credit balance,
overage settings and remaining quotas were not retrieved here. Verify the
correct provider organization/project and current dashboard plan before
changing any setting. Keep account identifiers, invoices and promotional
credit details private.

| Component | Published plan information as of 2027-01-02 | Review |
| --- | --- | --- |
| Vercel Hobby | Public static delivery: 100 GB fast data transfer, 1 million CDN requests; resource caps can pause operation; intended for personal/non-commercial use. | Team Usage and Notifications; verify eligibility again before opening a broader beta. |
| Supabase Pro | Standard allowances: 8 GB disk/project, 250 GB each cached and uncached egress, 100 GB file storage, 100k MAU; daily database backups with 7-day retention. | Organization Usage, Billing/Upcoming Invoice; project database disk, storage, Auth/MAU, Realtime, Functions and logs. |
| Resend Free | Transactional pool: 100/day (UTC day) and 3,000/month, shared by inbound **and** outbound messages; initial 10 team API requests/second. | Usage, metrics/delivery/bounce rates and limits; distinguish quota from rate limiting. |
| GitHub Actions | Standard hosted runners are free for public repositories; artifact storage/retention and paid/private or larger runner alternatives are separately constrained. | Actions runs, artifact retention, account plan/usage if changed; no larger runners or paid additions. |

Reference the official [Vercel Hobby Plan](https://vercel.com/docs/plans/hobby),
[Vercel terms](https://vercel.com/legal/terms), [Supabase pricing](https://supabase.com/pricing),
[Supabase cost control](https://supabase.com/docs/guides/platform/cost-control),
[Resend limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits)
and [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
for current terms and measurements.

The Supabase spend cap does not cover every predictable opted-in expense
(e.g. compute, extra disk performance and certain add-ons). It can restrict
covered resources instead of charging overages and does not implement a
custom per-metric budget alert. Do not disable it to unblock the app. Do
not enable new chargeable services, paid logging or additional hosting,
increase compute/storage, or purchase subscriptions without approval.
Review the upcoming invoice and credits before each renewal; only actual
billing entries establish actual costs.

The published Resend quota is a team pool: authentication/transactional mail,
privacy-contact receiving/replies and any other permitted inbox activity can
consume it together. No synthetic mail should use the live pool. Do not
retry quota-exceeded responses in a loop; new requests are not queued by the
provider. Review the current limits before resuming after the reset.

### Initial operator thresholds (proposed, not provider policy)

During small beta: check once daily, before admitting a new wave and after a
reported failure; before beta: review after each release and weekly.
For each resource, use its actual dashboard limit and unit, not an assumed
percentage. For monthly/period usage, consider the remaining period and recent
growth. For disk capacity use current occupancy, not monthly extrapolation;
for daily mail consider remaining UTC-day headroom.

- **Watch:** at 70% used or projected to exhaust the allowance before reset:
  establish which component is growing and review daily.
- **Restrict optional traffic / hold pilot expansion:** at 85%, a second
  consecutive slow probe, repeated isolate-only critical-path failure, or
  an upcoming invoice inconsistent with the approved budget.
  Escalate before admitting more households.
- **Urgent:** confirmed unavailable Auth/data or app frontend, unexpected
  noindex/routing regression affecting users, a suspected access/security
  incident, service restriction, actual exhausted quota, storage/disk capacity
  near operational limits, or unverified recovery after a failed backup.
  Hold new invitations; obtain approval for the specific production action
  to pause signup if appropriate and protect existing login/recovery.

Threshold examples: 70 daily mail units consumed is watch, 85 is hold expansion;
6.8 GB on an 8 GB disk is hold expansion if the actual quota is still 8 GB.
The review does not open a new dashboard, subscription, webhook, or watcher.
Use existing provider notifications where available; verify recipients and
settings with the owner before changing anything. Supabase's published
[Auth/PostgREST Metrics API deprecation](https://supabase.com/changelog/55497-metrics-api-auth-postgrest-deprecation)
affects early 2027; do not build a dependency on these metrics being available
indefinitely. No metrics API or provider-token scraper is installed here.

## 4. Incident triage and rollback

On incident: record UTC time, version and sanitized symptoms; confirm the
affected component against [Vercel status](https://www.vercel-status.com/),
[Supabase status](https://status.supabase.com/) and
[Resend status](https://resend-status.com/). Check independent reports before
blaming a provider. Preserve durable drafts and pending operations; never ask
users to discard unsynchronized edits or to re-enter a purchase blindly.

| Symptom | Investigate | Safe next decision (requires separate approval for production changes) |
| --- | --- | --- |
| Public routing, 503 or missing bundle | HTTP result, root shell, asset content type, Production deployment commit and frontend quota. Distinguish device cache from server response. | Stop further releases. Confirm compatible last good frontend with current schema; rollback or forward fix only after review. |
| App loads but login, data, Storage or sync fail | Provider incident/quota, auth/session configuration, synthetic critical paths, installed migration versions. | Protect existing sessions/data. Hold admission if critical. Do not modify privileges, clear outboxes, or delete household data as recovery shortcuts. |
| Signup/recovery/restock mail absent | Supabase Auth/SMTP and worker state; Resend usage, rate vs quota, aggregate delivery/bounce signal. | Prioritize essential account mail; do not repeatedly resend or log addresses. Rehearse only with local mail capture or explicitly approved synthetic test environment; no actual sending from this change. |
| Database / Storage pressure | Disk occupancy, file storage, egress, logs, project size and upcoming invoice. | Hold pilot expansion, limit optional activity where feasible, review waste sources privately. Don't delete files or increase paid resources without a deliberate decision. |
| Backup failed or restore unverified | Date of last verified database and attachment copies, manifest verification, recovery objective, isolated restoration evidence. | Hold risky releases and widening beta; coordinate #324. No blind restoration over production. |
| Suspected access or sensitive-data exposure | Preserve limited confidential evidence, isolate affected path and verify specific exposure without copying raw bodies. | Treat as security incident; coordinate #320/#322, assess notification obligations with owner/legal review. Do not publish identifying details. |

Frontend rollback must be compatible with the **current** database schema and
client protocols; rolling back Vercel does not undo a database migration,
outbox operation or email. Use the reviewed [database procedure](DATABASE.md)
for authorized schema changes and the existing [beta admission plan](BETA_ADMISSION.md)
for an approved temporary enrollment decision. No activation/rollback or
notification is automatic. After recovery rerun the public check, verify the
exact Production version and required CI, repeat the isolated failing
critical path, confirm the relevant provider quota/health and assess any
pending writes before resuming admissions. Record the actual evidence and
time; not merely that the dashboard turned green.

## 5. Rehearsal and remaining gate

The public-health tests inject valid and adversarial HTTP fixtures and run the
actual CLI on a local HTTP server. They cover missing assets, SPA fallback
instead of scripts, missing noindex, malicious asset references, redirects,
network failures, timeouts, an HTTP 429, malformed manifest, wrong locale,
oversized bodies, latency-only warning and rejected targets. They assert
no forwarded credentials or unsafe reflected content, a failing process
exit and recovery on the next healthy simulated run. No provider or production network requests are required by the tests.

Run the rehearsal:

```sh
npm test -- tests/unit/public-health.test.js
```

Actual provider notification delivery, alerts/usage setting configuration,
production backend availability and real-user performance remain unverified.
The plan deliberately does not enable a recurring public health schedule or
configure budget alerts. Confirm the probe from the deployed site, last-known
actual usage and notification settings, rehearse a simulated SMTP/backup
failure with fictitious inputs in the appropriate isolated workflow, and
approve a monitoring cadence before declaring #325 completely ready.
