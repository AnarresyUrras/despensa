# DB-02: Conflict resolution policy

## General rules

The outbox stores immutable operation identifiers and requests.
Retries must never replace a request with a newly calculated payload.

The confirmed server state is separate from pending local intentions.
Remote data must not silently discard pending intentions.

Inventory quantities are changed by atomic server workflows.
Generic mutations use expected-state comparisons and transactional writes.

## Compatible catalog observations

A single-record catalog mutation may merge automatically when:

- Both clients exclusively appended price observations.
- The previous history remains an identical prefix.
- Product metadata is unchanged.
- The new local observation belongs to a different shop from all
  concurrently appended remote observations.
- Best-price changes correspond to the appended observations.
- The merged history contains at most 150 observations.

The merge occurs inside the original server transaction.
The original operation identifier and ledger request remain unchanged.

Identical observations are not globally deduplicated.
Idempotency applies to operation delivery, not price values.

## Manual conflicts

Incompatible edits, deletions, same-shop concurrent observations and
history-capacity conflicts return PT409.

Conflicting requests remain in the outbox and block dependent operations.

A replacement intention requires explicit review and a new operation ID.
The original rejected request must not be silently rewritten.

An ambiguous transport failure is not evidence that a request was rejected.
Resolve its outcome through idempotent retry before allowing replacement.

## Remaining integration requirements

- Explicit conflict review and safe resolution controls.
- Form-open preconditions for generic editing.
- End-to-end recovery and concurrent-client validation.

## Known limitations

Expected-state comparisons do not detect all ABA scenarios.
The historical price model has no globally ordered observation identifier.
The existing 150-entry retention policy remains in place.
