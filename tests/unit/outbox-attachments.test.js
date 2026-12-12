import {
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import { Blob, File } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';

import {
  createInventoryOutboxDraft,
  createOutboxScope,
  outboxScopeKey
} from '../../src/services/outbox/operationContract.js';

import {
  prepareDurableFiles,
  attachFilesToDraft,
  uploadOutboxAttachments,
  MAX_ATTACHMENT_BYTES
} from '../../src/services/outbox/durableAttachments.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  submitOutboxOperation
} from '../../src/services/outbox/operationExecutor.js';

import {
  projectPendingRows
} from '../../src/services/outbox/pendingProjection.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OPERATION = '00000000-0000-4000-8000-000000000003';
const NOW = 1797000000000;

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

beforeEach(() => {
  // fake-indexeddb uses Node structured cloning.
  // Use native Node binary objects in the test environment.
  vi.stubGlobal('Blob', Blob);
  vi.stubGlobal('crypto', webcrypto);
});

function fileDraft() {
  return {
    photo: new File(
      ['fictional-image'],
      'recipe.png',
      { type: 'image/png' }
    ),

    pdf: new File(
      ['fictional-pdf'],
      'recipe.pdf',
      { type: 'application/pdf' }
    )
  };
}

async function prepare(draft = fileDraft()) {
  return prepareDurableFiles({
    draft,
    householdId: HOUSEHOLD,
    isCurrent: () => true
  });
}

async function operation() {
  const files = await prepare();

  const draft = createInventoryOutboxDraft(
    scope,
    {
      confirmed: false,
      workflow: 'create_cooked_meal',

      request: {
        p_household_id: HOUSEHOLD,
        p_operation_id: OPERATION,

        p_payload: {
          meal: {
            id: 'fictional-meal',
            photoPath: files.photoPath,
            pdfPath: files.pdfPath
          }
        }
      }
    },
    NOW
  );

  return attachFilesToDraft(
    draft,
    files.attachments
  );
}

function receipt() {
  return {
    action: 'create_cooked_meal',
    replayed: false,
    records: [{
      id: 'fictional-meal',
      kind: 'meal'
    }],
    used: [],
    missing: []
  };
}

function uploadFixture() {
  const bucket = {
    upload: vi.fn(async () => ({
      error: null
    })),
    download: vi.fn()
  };

  return {
    bucket,

    context: {
      scope,
      isCurrent: vi.fn(() => true),

      client: {
        storage: {
          from: vi.fn(() => bucket)
        },

        rpc: vi.fn(async () => ({
          data: receipt(),
          error: null
        }))
      }
    }
  };
}

function processing(draft) {
  return {
    ...draft,
    scopeKey: outboxScopeKey(scope),
    status: 'processing'
  };
}

describe('DB-02: Binary recipe attachments', () => {
  test('preserves stable file paths and hashes', async () => {
    const draft = fileDraft();

    const first = await prepare(draft);
    const second = await prepare(draft);

    expect(second).toEqual(first);
    expect(first.attachments).toHaveLength(2);

    expect(first.photoPath)
      .toMatch(/\/recipes\/.+\.png$/);

    expect(first.pdfPath)
      .toMatch(/\/recipes\/.+\.pdf$/);

    for (const file of first.attachments) {
      expect(file.blob).toBeInstanceOf(Blob);
      expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  test('stores the original binary size without Base64', async () => {
    const draft = await operation();

    expect(draft.attachmentBlobs).toHaveLength(2);

    for (const [index, file] of
      draft.payload.attachments.entries()) {
      expect(file).not.toHaveProperty('base64');
      expect(file).not.toHaveProperty('blob');

      expect(draft.attachmentBlobs[index].size)
        .toBe(file.size);
    }

    expect(draft.payload.request)
      .not.toHaveProperty('attachments');
  });

  test('rejects oversized attachments', async () => {
    await expect(prepare({
      photo: new File(
        [new Uint8Array(MAX_ATTACHMENT_BYTES + 1)],
        'oversized.png',
        { type: 'image/png' }
      )
    })).rejects.toThrow('max. 5 MiB');
  });

  test('rejects unsupported file types', async () => {
    await expect(prepare({
      pdf: new File(
        ['fictional'],
        'file.txt',
        { type: 'text/plain' }
      )
    })).rejects.toThrow();
  });

  test('persists original binary bodies across database reopen', async () => {
    const factory = new IDBFactory();
    const draft = await operation();

    const first = await openOutboxRepository({
      factory
    });

    try {
      await first.enqueue(draft);
    } finally {
      first.close();
    }

    const reopened = await openOutboxRepository({
      factory
    });

    try {
      const record = await reopened.get(
        scope,
        OPERATION
      );

      expect(record.payload).toEqual(draft.payload);

      expect(await record.attachmentBlobs[0].text())
        .toBe('fictional-image');

      expect(await record.attachmentBlobs[1].text())
        .toBe('fictional-pdf');

      expect(record.status).toBe('pending');
    } finally {
      reopened.close();
    }
  });

  test('DOMAIN-01: an explicitly archived legacy operation retains binary bodies and original request', async () => {
    const factory = new IDBFactory();
    const draft = await operation();
    const repo = await openOutboxRepository({ factory });
    const decision = { householdId: HOUSEHOLD, operationId: OPERATION, domainVersion: 2,
      status: 'review_required', reason: 'receipt_not_found' };
    try {
      const record = await repo.enqueue(draft);
      const parked = await repo.transition(scope, OPERATION, record.revision, { type: 'domain_reconcile', decision, now: NOW });
      await repo.transition(scope, OPERATION, parked.revision, { type: 'domain_archive', decision, now: NOW });
    } finally { repo.close(); }
    const reopened = await openOutboxRepository({ factory });
    try {
      const saved = await reopened.get(scope, OPERATION);
      expect(saved.status).toBe('completed');
      expect(saved.domainResolution.status).toBe('archived');
      expect(saved.receipt).toBeNull();
      expect(saved.payload).toEqual(draft.payload);
      expect(await saved.attachmentBlobs[0].text()).toBe('fictional-image');
      expect(await saved.attachmentBlobs[1].text()).toBe('fictional-pdf');
    } finally { reopened.close(); }
  });

  test('DOMAIN-01: migrated pending and confirmed intentions retain binary bodies across reopening', async () => {
    for (const status of ['committed', 'review_required']) {
      const factory = new IDBFactory();
      const draft = await operation();
      const first = await openOutboxRepository({ factory });
      try {
        const record = await first.enqueue(draft);
        await first.transition(scope, OPERATION, record.revision, {
          type: 'domain_reconcile', now: NOW,
          decision: { householdId: HOUSEHOLD, operationId: OPERATION, domainVersion: 2, status,
            ...(status === 'review_required' ? { reason: 'receipt_not_found' } : {}) }
        });
      } finally {
        first.close();
      }
      const reopened = await openOutboxRepository({ factory });
      try {
        const saved = await reopened.get(scope, OPERATION);
        expect(saved.status).toBe(status === 'committed' ? 'domain_confirmed' : 'domain_review');
        expect(saved.payload).toEqual(draft.payload);
        expect(await saved.attachmentBlobs[0].text()).toBe('fictional-image');
        expect(await saved.attachmentBlobs[1].text()).toBe('fictional-pdf');
      } finally {
        reopened.close();
      }
    }
  });

  test('rejects missing binary bodies before persistence', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const draft = await operation();

      await expect(repository.enqueue({
        ...draft,
        attachmentBlobs: []
      })).rejects.toThrow('Incomplete binary');

      expect(await repository.list(scope)).toEqual([]);
    } finally {
      repository.close();
    }
  });

  test('rejects modified bytes even when size and type match', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const draft = await operation();

      const corrupted = {
        ...draft,
        attachmentBlobs: [
          new Blob(
            ['X'.repeat(draft.attachmentBlobs[0].size)],
            { type: 'image/png' }
          ),
          draft.attachmentBlobs[1]
        ]
      };

      await expect(repository.enqueue(corrupted))
        .rejects.toThrow('integrity check failed');

      expect(await repository.list(scope)).toEqual([]);
    } finally {
      repository.close();
    }
  });

  test('rejects foreign household attachment paths', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const draft = await operation();

      const payload = structuredClone(draft.payload);

      payload.attachments[0].path =
        'foreign-household/recipes/file.png';

      await expect(repository.enqueue({
        ...draft,
        payload
      })).rejects.toThrow('reference mismatch');
    } finally {
      repository.close();
    }
  });

  test('preserves idempotent enqueue with binary attachments', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const draft = await operation();

      const first = await repository.enqueue(draft);
      const second = await repository.enqueue(draft);

      expect(first.sequence).toBe(second.sequence);

      expect(await repository.list(scope))
        .toHaveLength(1);
    } finally {
      repository.close();
    }
  });

  test('rejects a different valid file under the same operation ID', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const draft = await operation();

      await repository.enqueue(draft);

      const replacement = await prepare({
        photo: new File(
          ['different-image'],
          'recipe.png',
          { type: 'image/png' }
        )
      });

      const file = {
        ...replacement.attachments[0],
        path: draft.payload.attachments[0].path
      };

      const { blob, ...metadata } = file;

      const changed = {
        ...draft,

        payload: {
          ...draft.payload,

          attachments: [
            metadata,
            draft.payload.attachments[1]
          ]
        },

        attachmentBlobs: [
          blob,
          draft.attachmentBlobs[1]
        ]
      };

      await expect(repository.enqueue(changed))
        .rejects.toThrow('different payload');
    } finally {
      repository.close();
    }
  });

  test('keeps binary data through confirmation and removes it on completion', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const draft = await operation();

      const pending = await repository.enqueue(draft);

      const started = await repository.transition(
        scope,
        OPERATION,
        pending.revision,
        {
          type: 'start',
          now: NOW,
          jitter: 1
        }
      );

      expect(started.attachmentBlobs).toHaveLength(2);

      const confirmed = await repository.transition(
        scope,
        OPERATION,
        started.revision,
        {
          type: 'confirm',
          receipt: receipt(),
          now: NOW,
          jitter: 1
        }
      );

      expect(confirmed.attachmentBlobs).toHaveLength(2);

      await repository.transition(
        scope,
        OPERATION,
        confirmed.revision,
        {
          type: 'complete',
          now: NOW,
          jitter: 1
        }
      );

      const saved = await repository.get(
        scope,
        OPERATION
      );

      expect(saved.status).toBe('completed');

      expect(saved)
        .not.toHaveProperty('attachmentBlobs');

      expect(saved.payload).toEqual(draft.payload);
      expect(saved.receipt).toEqual(receipt());

      // A repeated enqueue must not restore released bodies.
      const duplicate = await repository.enqueue(draft);

      expect(duplicate.status).toBe('completed');

      expect(duplicate)
        .not.toHaveProperty('attachmentBlobs');

      expect(await repository.list(scope))
        .toHaveLength(1);
    } finally {
      repository.close();
    }
  });

  test('retains binary data after a temporary failure', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const pending = await repository.enqueue(
        await operation()
      );

      const started = await repository.transition(
        scope,
        OPERATION,
        pending.revision,
        {
          type: 'start',
          now: NOW,
          jitter: 1
        }
      );

      await repository.transition(
        scope,
        OPERATION,
        started.revision,
        {
          type: 'reject',
          error: new TypeError('Fictional network failure'),
          now: NOW,
          jitter: 1
        }
      );

      const saved = await repository.get(
        scope,
        OPERATION
      );

      expect(saved.status).toBe('retry_wait');

      expect(await saved.attachmentBlobs[0].text())
        .toBe('fictional-image');
    } finally {
      repository.close();
    }
  });

  test('uploads binary bodies before the mutation RPC', async () => {
    const draft = await operation();
    const f = uploadFixture();

    f.context.client.rpc.mockImplementation(
      async (_action, request) => {
        expect(f.bucket.upload)
          .toHaveBeenCalledTimes(2);

        expect(request).toEqual(
          draft.payload.request
        );

        return {
          data: receipt(),
          error: null
        };
      }
    );

    await submitOutboxOperation(
      f.context,
      processing(draft)
    );

    expect(f.context.client.rpc)
      .toHaveBeenCalledTimes(1);

    const uploaded = f.bucket.upload.mock.calls[0][1];

    expect(uploaded).toBeInstanceOf(Blob);

    expect(await uploaded.text())
      .toBe('fictional-image');

    expect(f.bucket.upload.mock.calls[0][2])
      .toEqual({
        contentType: 'image/png',
        upsert: false
      });
  });

  test('does not execute the RPC after a failed upload', async () => {
    const draft = await operation();
    const f = uploadFixture();

    const error = {
      message: 'Fictional upload failure'
    };

    f.bucket.upload.mockResolvedValueOnce({
      error
    });

    f.bucket.download.mockResolvedValueOnce({
      data: null,
      error: { message: 'Missing fictional object' }
    });

    await expect(submitOutboxOperation(
      f.context,
      processing(draft)
    )).rejects.toEqual(error);

    expect(f.context.client.rpc)
      .not.toHaveBeenCalled();
  });

  test('recovers an existing upload with identical bytes', async () => {
    const draft = await operation();
    const f = uploadFixture();

    f.bucket.upload.mockResolvedValueOnce({
      error: { message: 'Object already exists' }
    });

    f.bucket.download.mockResolvedValueOnce({
      data: fileDraft().photo,
      error: null
    });

    await uploadOutboxAttachments(
      f.context,
      processing(draft)
    );

    expect(f.bucket.download)
      .toHaveBeenCalledExactlyOnceWith(
        draft.payload.attachments[0].path
      );

    expect(f.bucket.upload)
      .toHaveBeenCalledTimes(2);
  });

  test('rejects an existing object with different bytes', async () => {
    const draft = await operation();
    const f = uploadFixture();

    f.bucket.upload.mockResolvedValueOnce({
      error: { message: 'Object already exists' }
    });

    f.bucket.download.mockResolvedValueOnce({
      data: new Blob([
        'X'.repeat(draft.payload.attachments[0].size)
      ]),

      error: null
    });

    await expect(submitOutboxOperation(
      f.context,
      processing(draft)
    )).rejects.toThrow('different content');

    expect(f.context.client.rpc)
      .not.toHaveBeenCalled();
  });

  test('stops uploads after a session change', async () => {
    const draft = await operation();
    const f = uploadFixture();

    f.bucket.upload.mockImplementationOnce(async () => {
      f.context.isCurrent.mockReturnValue(false);

      return { error: null };
    });

    await expect(submitOutboxOperation(
      f.context,
      processing(draft)
    )).rejects.toThrow('no longer active');

    expect(f.bucket.upload)
      .toHaveBeenCalledTimes(1);

    expect(f.context.client.rpc)
      .not.toHaveBeenCalled();
  });

  test('does not project unuploaded attachments as confirmed data', async () => {
    const draft = await operation();

    const result = projectPendingRows([], [{
      ...draft,
      status: 'pending',
      sequence: 1,
      attempts: 0,
      revision: 0
    }]);

    expect(result.rows).toEqual([]);
    expect(result.pendingCount).toBe(1);
    expect(result.queueable).toBe(false);
  });

  test('recovers previously persisted legacy attachment bodies', async () => {
    const draft = await operation();
    const f = uploadFixture();

    const {
      attachmentBlobs,
      ...legacy
    } = draft;

    legacy.payload = {
      ...draft.payload,

      attachments: await Promise.all(
        draft.payload.attachments.map(
          async ({ sha256: _hash, ...file }, index) => ({
            ...file,
            base64: btoa(
              await attachmentBlobs[index].text()
            )
          })
        )
      )
    };

    await uploadOutboxAttachments(
      f.context,
      processing(legacy)
    );

    expect(f.bucket.upload)
      .toHaveBeenCalledTimes(2);

    expect(await f.bucket.upload.mock.calls[0][1].text())
      .toBe('fictional-image');
  });
});
