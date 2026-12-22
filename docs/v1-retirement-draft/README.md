# Draft: v2-only household bootstrap (backup, not an active migration)

Baseline: `a2b6613253b3b7b39270f99f6e6b203ee79626e1` from the #238 work branch.

Do not apply these draft SQL files to production or the active test project. The migration is deliberately outside `supabase/migrations`. Finish #238 parity and release verification first. The next block is independently reviewed and approved: no v1 runtime fallback, no deletion of archives, data or history.

The draft atomically changes the new-contract default to 2, refuses any incompatible/paused/missing contracts, prevents a v1 contract, and rejects the old create_household RPC with PT426 instead of leaving an orphan. The v2 bootstrap checks the new default rather than upgrading an already-v2 contract. Existing authentication, seed data, membership, RLS and transaction protections are retained.

Local rehearsal (PGlite embedded PostgreSQL with synthetic Auth/Storage placeholders) loaded 112 migrations in the documented dependency order, then passed all five checks in rehearsal.log. This is not a hosted GoTrue, Storage, Realtime, concurrency or production validation.

To rerun on a detached disposable local environment, install a temporary PGlite package outside the checkout, copy the harness there, and pass the absolute checkout root:

```bash
ROOT="$(pwd)"
HARNESS="$(mktemp -d)"
npm install --prefix "$HARNESS" --cache "$HARNESS/cache" --ignore-scripts --no-audit --no-fund @electric-sql/pglite
cp docs/v1-retirement-draft/rehearse.mjs "$HARNESS/"
node "$HARNESS/rehearse.mjs" "$ROOT"
```

Later verify real isolated Supabase, stale cached client, simultaneous create, full v2 matrix, PWA update/recovery and the production configuration before approval. Old archived records and migration journal remain untouched.
