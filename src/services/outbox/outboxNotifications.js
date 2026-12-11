import {
  outboxScopeKey
} from './operationContract.js';

const PREFIX = 'vorratsmanager:outbox-notification:';

const allowedKinds = new Set([
  'enqueued',
  'transition',
  'completed'
]);

export function notificationKey(scope) {
  return PREFIX + outboxScopeKey(scope);
}

// Notifications are only hints. IndexedDB remains the
// authoritative source for the actual operation queue.
export function publishOutboxChange(
  scope,
  kind,
  storage = globalThis.localStorage
) {
  if (!allowedKinds.has(kind)) {
    throw new TypeError('Invalid notification kind');
  }

  try {
    storage.setItem(
      notificationKey(scope),
      JSON.stringify({
        version: 1,
        kind,
        nonce: crypto.randomUUID()
      })
    );

    return true;
  } catch {
    // Notification failure must not invalidate an already
    // committed IndexedDB transaction.
    return false;
  }
}

export function subscribeOutboxChanges(
  scope,
  onChange,
  target = globalThis.window
) {
  const key = notificationKey(scope);

  function receive(event) {
    if (
      event.key !== key ||
      typeof event.newValue !== 'string'
    ) {
      return;
    }

    let message;

    try {
      message = JSON.parse(event.newValue);
    } catch {
      return;
    }

    if (
      message?.version !== 1 ||
      !allowedKinds.has(message.kind) ||
      typeof message.nonce !== 'string' ||
      !message.nonce
    ) {
      return;
    }

    onChange({
      refresh: message.kind === 'completed'
    });
  }

  target.addEventListener('storage', receive);

  return () => {
    target.removeEventListener('storage', receive);
  };
}
