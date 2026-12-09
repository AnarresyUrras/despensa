# Complete household cloud loading — DB-04 (#9)

## Design

`loadHouseholdPages` requests at most 500 records per page, using the existing `(household_id, id)` primary key and an exclusive ID cursor. ID ordering avoids offset shifts when rows are removed. A new request is made until an empty page is returned, even if a configured API limit produces a short page. Duplicate IDs are collected only once; a repeated cursor or malformed response fails the load. After loading, records are sorted by the existing insertion sequence (`seq`), with ID as a deterministic tie-breaker, to preserve the previous UI ordering. Unsafe sequence numbers are rejected rather than silently rounded.

The Realtime subscription is established and confirmed before the first read. During initialization, matching household changes invalidate the scan instead of applying a potentially stale event payload. A fresh complete scan is attempted, up to three attempts including initialization reads. An unconfirmed subscription, disconnection during the scan, invalid response, page failure or exhausted retry budget keeps the verified cache read-only. The retry button starts a new complete load. Session and household checks prevent a delayed response from publishing into another account.

Legacy migration or default-category creation is allowed only after a complete unchanged scan; initialization inserts ignore conflicting existing IDs instead of overwriting them. The application reads back confirmed records after startup inserts before enabling mutations. This is not a transactional redesign of the legacy migration.

RPC receipt reconciliation uses bounded batches of IDs and an exact server count. If a response is truncated, the batch is split until it fits. A failed or invalid subrequest prevents publishing partial reconciliation results. The existing operation retry mechanism remains unchanged.

## Validation

No schema or production-data migration is required. Run:

```sh
npm test -- tests/unit/cloudPagination.test.js tests/integration/household-cloud-initialization.test.jsx tests/integration/atomic-inventory.test.jsx
npm test
npm run lint
npm run build
node --expose-gc tests/benchmarks/cloudPagination.mjs
```

The benchmark uses only fictional in-memory records and the same pagination service. It reports row counts, request counts, elapsed time and an approximate retained heap delta for 999, 1,000, 1,001 and 5,000 records. It does not measure network latency, PostgreSQL execution, rendering or browser cache size. For live validation, use the separate Supabase test project with fictional records and two independent clients; check that a creation, update or deletion during initialization is reconciled, that a failed request leaves the original cache intact, and that retry restores a complete view. Do not populate production with benchmark fixtures.

## Limitations

Multiple HTTP page requests are not a single PostgreSQL snapshot. Reconciliation during loading relies on delivered Realtime events. Delayed or undelivered events, Realtime authorization and disconnects after successful initialization are not fully solved by pagination. A subsequent complete reload is authoritative. Continuous edits can exhaust the bounded restart budget and require a retry. The full household remains in browser memory and local cache; pagination removes the server response cap but does not implement virtualized UI, persistent offline operations or unlimited browser storage. The existing receipt reconciliation and Realtime read checks also depend on delivered events. Database/API concurrency and security validation remain separate from mocked tests.
