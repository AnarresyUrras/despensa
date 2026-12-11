import {
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  createOutboxScope
} from '../../src/services/outbox/operationContract.js';

import {
  notificationKey,
  publishOutboxChange,
  subscribeOutboxChanges
} from '../../src/services/outbox/outboxNotifications.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function fixture() {
  const target = new EventTarget();
  const storage = {
    setItem: vi.fn()
  };

  function send(
    owner = scope,
    kind = 'completed'
  ) {
    publishOutboxChange(
      owner,
      kind,
      storage
    );

    const [key, newValue] =
      storage.setItem.mock.calls.at(-1);

    target.dispatchEvent(
      new StorageEvent('storage', {
        key,
        newValue
      })
    );
  }

  return {
    target,
    storage,
    send
  };
}

describe('DB-02: Cross-tab notifications', () => {
  test('requests an authoritative refresh after completion', () => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    try {
      f.send();

      expect(listener).toHaveBeenCalledExactlyOnceWith({
        refresh: true
      });
    } finally {
      unsubscribe();
    }
  });

  test.each([
    'enqueued',
    'transition'
  ])('inspects durable state after %s', kind => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    try {
      f.send(scope, kind);

      expect(listener).toHaveBeenCalledExactlyOnceWith({
        refresh: false
      });
    } finally {
      unsubscribe();
    }
  });

  test('ignores notifications from other users', () => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    try {
      f.send(createOutboxScope(
        scope.projectScope,
        OTHER,
        HOUSEHOLD
      ));

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  test('ignores notifications from other households', () => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    try {
      f.send(createOutboxScope(
        scope.projectScope,
        USER,
        OTHER
      ));

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  test('ignores notifications from other projects', () => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    try {
      f.send(createOutboxScope(
        'https://other.example',
        USER,
        HOUSEHOLD
      ));

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  test.each([
    null,
    'invalid-json',
    '{}',
    '{"version":2,"kind":"completed","nonce":"a"}',
    '{"version":1,"kind":"unknown","nonce":"a"}'
  ])('ignores malformed notifications', newValue => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    try {
      f.target.dispatchEvent(
        new StorageEvent('storage', {
          key: notificationKey(scope),
          newValue
        })
      );

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  test('stops receiving events after cleanup', () => {
    const f = fixture();
    const listener = vi.fn();

    const unsubscribe = subscribeOutboxChanges(
      scope,
      listener,
      f.target
    );

    unsubscribe();

    f.send();

    expect(listener).not.toHaveBeenCalled();
  });

  test('does not publish operation data or credentials', () => {
    const f = fixture();

    publishOutboxChange({
      ...scope,
      payload: {
        privateValue: 'fictional-private-data'
      },
      accessToken: 'fictional-secret'
    }, 'completed', f.storage);

    const message = JSON.parse(
      f.storage.setItem.mock.calls[0][1]
    );

    expect(Object.keys(message).sort()).toEqual([
      'kind',
      'nonce',
      'version'
    ]);
  });

  test('does not fail committed work when notification storage fails', () => {
    expect(publishOutboxChange(
      scope,
      'completed',
      {
        setItem() {
          throw new Error('Fictional quota exceeded');
        }
      }
    )).toBe(false);
  });

  test('uses a fresh nonce for repeated notifications', () => {
    const f = fixture();

    f.send();
    f.send();

    expect(f.storage.setItem.mock.calls[0][1])
      .not.toBe(f.storage.setItem.mock.calls[1][1]);
  });
});
