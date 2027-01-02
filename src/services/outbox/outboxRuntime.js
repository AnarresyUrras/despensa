import { readStorageSnapshot } from '../../domain/storageSnapshot.js';
import { createClient } from '@supabase/supabase-js';
import { fetchHouseholdStorageContract } from '../storageContract.js';
import { isNormalizedInventoryWorkflow } from '../inventoryWorkflows.js';

import {
  createOutboxScope
} from './operationContract.js';

import {
  createOperationAdmission
} from './operationAdmission.js';

import {
  createOutboxWorker,
  outboxWorkerLockName
} from './outboxWorker.js';

import {
  loadHouseholdPages
} from '../cloudPagination.js';

import {
  replaceConfirmedRows
} from './confirmedRows.js';

function authorizationError(error) {
  return [400, 401, 403].includes(
    Number(error?.status ?? error?.statusCode)
  ) || [
    'PGRST301',
    'PGRST302',
    'PGRST303',
    '42501'
  ].includes(error?.code);
}

// The access token is deliberately fixed for the entire
// execution cycle. Never read a new session from this
// callback or fall back to another authenticated client.
export function createPinnedClient(
  projectUrl,
  publicKey,
  accessToken,
  clientFactory = createClient
) {
  if (
    typeof accessToken !== 'string' ||
    !accessToken.trim()
  ) {
    throw new TypeError('Access token required');
  }

  if (
    typeof publicKey !== 'string' ||
    !publicKey.trim()
  ) {
    throw new TypeError('Public project key required');
  }

  return clientFactory(
    projectUrl,
    publicKey,
    {
      accessToken: async () => accessToken,
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    }
  );
}

export function createOutboxRuntime({
  repository,
  scope,
  publicKey,
  authClient,
  isCurrent,
  getConfirmedRows,
  getConfirmedView,
  getRealtimeRevision,
  commitConfirmedRows,
  locks = globalThis.navigator?.locks,
  clock = Date.now,
  random = Math.random,
  clientFactory = createClient,
  loadRows = loadHouseholdPages,
  persistSnapshot,
  storageVersion = 1,
  verifyStorageVersion = false,
  expectedMembershipId = null
}) {
  if (
    typeof authClient?.auth?.getSession !== 'function' ||
    typeof authClient?.auth?.getUser !== 'function' ||
    typeof getRealtimeRevision !== 'function' ||
    typeof commitConfirmedRows !== 'function' ||
    typeof isCurrent !== 'function'
  ) {
    throw new TypeError('Invalid outbox runtime context');
  }

  const owner = createOutboxScope(
    scope.projectScope,
    scope.userId,
    scope.householdId,
    scope.membershipId
  );

  if (expectedMembershipId && owner.membershipId !== expectedMembershipId) {
    throw new TypeError('Outbox membership scope mismatch');
  }
  const pinnedMembership = owner.membershipId ?? null;

  const admission = createOperationAdmission({
    repository,
    scope: owner,
    isCurrent,
    getConfirmedRows,
    getConfirmedView,
    clock
  });

  async function runCycle(refreshOnly = false) {
    if (!isCurrent()) {
      return { outcome: 'inactive' };
    }

    // getSession supplies the candidate token, not proof
    // of authorization. The token must be verified below.
    const sessionResult =
      await authClient.auth.getSession();

    if (!isCurrent()) {
      return { outcome: 'inactive' };
    }

    if (sessionResult.error) {
      if (authorizationError(sessionResult.error)) {
        return { outcome: 'authorization_required' };
      }

      throw sessionResult.error;
    }

    const session = sessionResult.data?.session;

    if (
      session?.user?.id !== owner.userId ||
      typeof session.access_token !== 'string' ||
      !session.access_token.trim()
    ) {
      return { outcome: 'authorization_required' };
    }

    const token = session.access_token;

    // This client cannot adopt another user's session.
    const client = createPinnedClient(
      owner.projectScope,
      publicKey,
      token,
      clientFactory
    );

    let storageContractChanged = false;

    async function verifyAuthorization() {
      if (!isCurrent()) return false;

      const identity =
        await authClient.auth.getUser(token);

      if (!isCurrent()) return false;

      if (identity.error) {
        if (authorizationError(identity.error)) {
          return false;
        }

        throw identity.error;
      }

      if (identity.data?.user?.id !== owner.userId) {
        return false;
      }

      // Membership is checked using the same fixed token
      // that will subsequently execute the RPC.
      const membership = await client
        .from('household_members')
        .select(pinnedMembership ? 'household_id,user_id,membership_id' : 'household_id,user_id')
        .eq('household_id', owner.householdId)
        .eq('user_id', owner.userId)
        .maybeSingle();

      if (!isCurrent()) return false;

      if (membership.error) {
        if (authorizationError(membership.error)) {
          return false;
        }

        throw membership.error;
      }

      if (membership.data?.household_id !== owner.householdId ||
          membership.data?.user_id !== owner.userId ||
          (pinnedMembership && membership.data?.membership_id !== pinnedMembership)) return false;

      if (verifyStorageVersion) {
        const contract = await fetchHouseholdStorageContract(client, owner.householdId, [storageVersion]);
        if (!isCurrent()) return false;
        storageContractChanged = contract.status !== 'ready';
        if (storageContractChanged) return false;
      }
      return true;
    }

    async function reconcileConfirmed() {
      // A targeted receipt may omit trigger side effects.
      // Refresh all rows with the existing DB-04 pagination.
      // The revision must change on every relevant event
      // and become unavailable when Realtime disconnects.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!isCurrent()) return false;

        const revision = getRealtimeRevision();

        if (
          !Number.isSafeInteger(revision) ||
          revision < 0
        ) {
          throw new Error('Realtime is not ready');
        }

        const observedAt = clock();

        const rows = await loadRows(
          client,
          owner.householdId,
          { isCurrent, ...(storageVersion === 2 ? { storageVersion } : {}) }
        );

        if (!isCurrent()) return false;

        if (!Array.isArray(rows)) {
          throw new Error('Incomplete household reconciliation');
        }

        // A revoked membership can produce an empty
        // RLS-filtered response instead of a read error.
        if (!(await verifyAuthorization())) {
          throw {
            code: 'PGRST301',
            status: 401
          };
        }

        if (!isCurrent()) return false;

        if (getRealtimeRevision() !== revision) {
          continue;
        }

        const confirmedRows = storageVersion === 2
          ? (readStorageSnapshot(rows, owner.householdId, 2), structuredClone(rows))
          : replaceConfirmedRows(rows);

        // A storage failure leaves the operation confirmed
        // but incomplete. Reconcile again without replaying
        // the successful mutation RPC.
        if (persistSnapshot) {
          await persistSnapshot(
            owner,
            confirmedRows,
            observedAt
          );
        }

        // No asynchronous gap between the last scope
        // check, revision check and the synchronous commit.
        if (!isCurrent()) return false;

        if (getRealtimeRevision() !== revision) {
          continue;
        }

        return commitConfirmedRows(confirmedRows) === true;
      }

      throw new Error(
        'Household changed during reconciliation'
      );
    }

    if (refreshOnly) {
      if (!locks || typeof locks.request !== 'function') {
        return {
          outcome: 'coordination_unavailable'
        };
      }

      return locks.request(
        outboxWorkerLockName(owner),
        {
          mode: 'exclusive',
          ifAvailable: true
        },
        async lock => {
          if (!lock) {
            return { outcome: 'worker_busy' };
          }

          if (!isCurrent()) {
            return { outcome: 'inactive' };
          }

          const authorized =
            await verifyAuthorization();

          if (!isCurrent()) {
            return { outcome: 'inactive' };
          }

          if (!authorized) {
            return {
              outcome: storageContractChanged ? 'storage_contract_changed' : 'authorization_required'
            };
          }

          const refreshed =
            await reconcileConfirmed();

          if (!isCurrent()) {
            return { outcome: 'inactive' };
          }

          if (!refreshed) {
            throw new Error(
              'Authoritative refresh was not acknowledged'
            );
          }

          return { outcome: 'refreshed' };
        }
      );
    }

    const worker = createOutboxWorker({
      repository,
      locks,
      clock,
      random,
      context: {
        client,
        scope: owner,
        isCurrent,
        verifyAuthorization,
        reconcileConfirmed,
        acceptsOperation: verifyStorageVersion
          ? record => (isNormalizedInventoryWorkflow(record.payload.rpc) ? 2 : 1) === storageVersion
          : undefined
      }
    });

    const result = await worker.processNext();
    return result.outcome === 'authorization_required' && storageContractChanged
      ? { ...result, outcome: 'storage_contract_changed' }
      : result;
  }

  return Object.freeze({
    prepareMutation: admission.prepareMutation,
    prepareInventory: admission.prepareInventory,
    accept: admission.accept,
    processNext: () => runCycle(false),
    refreshConfirmed: () => runCycle(true)
  });
}
