import { loadVersionedHouseholdPages } from '../../services/cloudPagination.js';
import { readHouseholdDomainState } from '../../services/outbox/domainReconciliation.js';

// A detected version is never inferred from row kinds or an empty result.
export async function readStableDomainSnapshot(client, scope, { isCurrent }) {
  if (!isCurrent()) return null;
  try {
    const { domainVersion } = await readHouseholdDomainState(client, scope, isCurrent);
    const rows = await loadVersionedHouseholdPages(client, scope, { domainVersion, isCurrent });
    return rows === null || !isCurrent() ? null : { domainVersion, rows };
  } catch (error) {
    if (!isCurrent()) return null;
    throw error;
  }
}

export async function assertLegacyDomain(client, scope, isCurrent) {
  const { domainVersion } = await readHouseholdDomainState(client, scope, isCurrent);
  if (domainVersion !== 1) throw new Error('Household domain version changed');
}

// Realtime events are invalidations, not a series of independent row writes.
// A cutover can change kinds and remove rows in the same transaction.
// Coalesce overlapping scans and never publish an invalidated revision.
export function createDomainRefresh({ isCurrent, getRevision, read, publish, fail }) {
  let pending = null;
  async function run() {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!isCurrent()) return;
        const revision = getRevision();
        try {
          const snapshot = await read();
          if (!isCurrent()) return;
          if (revision !== getRevision()) continue;
          if (!snapshot) throw new Error('Incomplete domain snapshot');
          publish(snapshot);
          return;
        } catch (error) {
          if (!isCurrent()) return;
          if (revision !== getRevision()) continue;
          fail(error);
          return;
        }
      }
      if (isCurrent()) fail(new Error('Household changed during domain refresh'));
    } finally {
      pending = null;
    }
  }
  return () => {
    if (!pending) pending = Promise.resolve().then(run);
    return pending;
  };
}
