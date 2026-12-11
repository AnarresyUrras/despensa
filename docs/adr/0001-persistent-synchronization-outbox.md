# ADR-0001: Persistent Synchronization Outbox

## Status

Proposed

## Date

2026-12-11

## Context

DB-02 (#7) addresses the loss of pending cloud operations
during network failures, browser restarts and session changes.

Existing atomic and idempotent DB-03 operations and BUG-01
shopping consistency guarantees must be preserved.

## Decision

Use native IndexedDB with versioned operation records and
a centralized outbox service.

Keep confirmed household data owned by usePersistence.
Store pending intentions independently.

Persist immutable operation IDs, project scope, user ID,
household ID, operation type and payload.

Allocate sequence numbers transactionally. Acknowledge local
acceptance only after the persistence transaction completes.

Never persist credentials, callbacks or React references.

## Lifecycle

- pending
- processing
- retry_wait
- auth_required
- conflict
- failed
- confirmed
- completed

Preserve operation IDs after ambiguous responses.
Persist server confirmation before completing reconciliation.
Read authoritative current rows instead of applying old receipts.

Use bounded exponential backoff with jitter.
Retain permanent failures and conflicts for explicit resolution.

## Ordering and concurrency

Preserve dependent operation ordering within each scope.

Use Web Locks where available and evaluate safe transactional
coordination for unsupported environments.

Fail closed if exclusive processing cannot be established.

Server-side idempotency remains mandatory.

## Conflict resolution

Use atomic inventory deltas and explicit expected-state checks.
Never silently overwrite incompatible remote changes.
Keep confirmed state separate from pending operations.

## Authentication and privacy

Isolate operations by project, user and household.
Stop dispatch on session changes.
Verify current membership before sending recovered operations.

Warn before logout and preserve unsynchronized operations.
Never expose another user's pending payloads.

Browser storage eviction and explicit clearing of site data
remain limitations of local durability.

## Attachments

Persist required attachment data before accepting offline writes.
Use stable object paths and recoverable upload workflows.
Never delete a referenced attachment before its replacement
has been confirmed.

## Implementation

1. Serializable operation contracts.
2. Versioned IndexedDB persistence.
3. Operation lifecycle and retry policy.
4. Transactional server-side mutation support.
5. Write coordinator integration.
6. Offline recovery.
7. Multi-tab coordination.
8. Conflict resolution.
9. Synchronization UI.
10. Authentication and attachment recovery.
11. Final validation.

All phases remain within issue #7 and its single branch and PR.

## Validation

Use fictional records exclusively.
Test storage failure, restart recovery, ambiguous responses,
duplicate delivery, authentication, conflicts and multiple tabs.

Preserve all existing tests and mandatory CI checks.

## Related issues

- #7 DB-02
- #4 SEC-03
- #6 DB-01
- #8 DB-03
- #10 BUG-01
