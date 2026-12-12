import { attachFilesToDraft } from '../../services/outbox/durableAttachments.js';
import { outboxWorkerLockName } from '../../services/outbox/outboxWorker.js';
import { unfinishedOperations, manualRetryEvent } from '../../services/outbox/outboxReview.js';

// Admission and recovery share the existing cross-tab worker lock. No operation
// is dispatched before its immutable intention is durably accepted.
export function createVersionedWriteCoordinator({ repository, runtime, scope, isCurrent,
  getSnapshot, getRevision, locks, notify = () => {} }) {
  const lockName = outboxWorkerLockName(scope);
  const inspect = async () => unfinishedOperations(await repository.list(scope));
  function requireCurrent() {
    if (!isCurrent()) throw new Error('Household session changed');
  }
  async function locked(action) {
    if (typeof locks?.request !== 'function') throw new Error('Safe coordination unavailable');
    return locks.request(lockName, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) throw new Error('Another tab is synchronizing');
      requireCurrent();
      return action();
    });
  }
  async function drain() {
    for (let step = 0; step < 32; step++) {
      requireCurrent();
      const result = await runtime.processNext();
      notify('transition');
      if (!['confirmed', 'domain_confirmed', 'completed'].includes(result.outcome)) return result;
      const head = (await inspect())[0];
      if (result.outcome === 'confirmed' && head?.failure) return result;
    }
    return { outcome: 'pending' };
  }
  async function submit(operation, displayedSnapshot, attachments = []) {
    requireCurrent();
    const revision = getRevision();
    const draft = attachFilesToDraft(runtime.prepareInventory(operation), attachments);
    await locked(async () => {
      const queue = await inspect();
      requireCurrent();
      if (queue.length) throw new Error('Pending operations must be resolved first');
      const current = getSnapshot();
      if (revision === null || getRevision() !== revision || !current || current.domainVersion !== 2 ||
        JSON.stringify(current) !== JSON.stringify(displayedSnapshot)) throw new Error('Inventory changed; reload first');
      const accepted = await runtime.accept(draft);
      notify('enqueued');
      if (!accepted.active) throw new Error('Household session changed');
    });
    return drain();
  }
  async function resume() {
    await locked(async () => {
      const head = (await inspect())[0];
      requireCurrent();
      const event = manualRetryEvent(head);
      if (event) {
        await repository.transition(scope, head.operationId, head.revision, { type: event, now: Date.now(), jitter: Math.random() });
        notify('transition');
      }
    });
    return drain();
  }
  async function resolveReview(reviewed, action) {
    requireCurrent();
    // Runtime obtains the same worker lock and uses a pinned authenticated client.
    const result = await runtime.resolveDomainReview(reviewed, action);
    notify(result.outcome === 'completed' ? 'completed' : 'transition');
    return result;
  }
  return Object.freeze({ inspect, submit, resume, resolveReview });
}
