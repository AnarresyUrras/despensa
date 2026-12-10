import { describe, expect, test, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { createFileStorage } from '../../src/features/sync/fileStorage.js';
import { useSignedFileUrls } from '../../src/features/sync/useSignedFileUrls.js';

function setup() {
  const ref = current => ({ current });

  const scope = {
    userId: 'fictional-user',
    hid: 'fictional-household',
    epoch: 1,
    loadEpoch: 1
  };

  const scopeRef = ref(scope);
  const upload = vi.fn(async () => ({ error: null }));

  const deps = {
    supabase: {
      storage: {
        from: vi.fn(() => ({ upload }))
      }
    },
    household: { id: scope.hid },
    captureScope: () => scopeRef.current,
    isCurrentScope: value => value === scopeRef.current,
    fileActionRef: ref(null),
    fileDraftsRef: ref(new Map()),
    mutationRef: ref(null),
    pendingAdjustmentRef: ref(null),
    logoutPendingRef: ref(false),
    processingRef: ref(false),
    retryFormsRef: ref(new Map()),
    setMealBusy: vi.fn(),
    setMessage: vi.fn()
  };

  return {
    ...deps,
    scopeRef,
    upload,
    storage: createFileStorage(deps)
  };
}

const image = {
  type: 'image/png',
  size: 1024
};

const pdf = {
  type: 'application/pdf',
  size: 2048
};

describe('ARCH-06: File storage continuity', () => {
  test('rejects invalid types and oversized attachments before upload', async () => {
    const f = setup();
    const action = f.storage.beginFileAction();

    const cases = [
      { photo: { type: 'image/gif', size: 100 }, pdf: null },
      { photo: { type: 'image/png', size: 10 * 1024 * 1024 + 1 }, pdf: null },
      { photo: null, pdf: { type: 'text/plain', size: 100 } },
      { photo: null, pdf: { type: 'application/pdf', size: 15 * 1024 * 1024 + 1 } }
    ];

    for (const [index, files] of cases.entries()) {
      const draft = f.storage.getFileDraft(
        'validation-' + index,
        {},
        files.photo,
        files.pdf
      );

      await expect(
        f.storage.prepareFiles(draft, action)
      ).rejects.toThrow();
    }

    expect(f.upload).not.toHaveBeenCalled();

    f.storage.finishFileAction(action);

    expect(f.fileActionRef.current).toBeNull();
  });

  test('retries a failed PDF without uploading the successful image again', async () => {
    const f = setup();

    const draft = f.storage.getFileDraft(
      'recipe', { name: 'Fictional recipe' }, image, pdf
    );

    const action = f.storage.beginFileAction();

    f.upload.mockResolvedValueOnce({ error: null });
    f.upload.mockResolvedValueOnce({
      error: { message: 'Fictional PDF failure' }
    });

    await expect(
      f.storage.prepareFiles(draft, action)
    ).rejects.toMatchObject({
      message: 'Fictional PDF failure'
    });

    const confirmedPhoto = draft.photoPath;

    expect(confirmedPhoto).toMatch(
      /^fictional-household\/recipes\/.+\.png$/
    );

    f.storage.finishFileAction(action);

    const retryAction = f.storage.beginFileAction();

    const retryDraft = f.storage.getFileDraft(
      'recipe', { name: 'Fictional recipe' }, image, pdf
    );

    expect(retryDraft).toBe(draft);

    const result = await f.storage.prepareFiles(
      retryDraft, retryAction
    );

    expect(f.upload).toHaveBeenCalledTimes(3);
    expect(result.photoPath).toBe(confirmedPhoto);

    expect(result.pdfPath).toMatch(
      /^fictional-household\/recipes\/.+\.pdf$/
    );

    expect(f.upload.mock.calls[2][2]).toEqual({
      contentType: 'application/pdf',
      upsert: false
    });

    expect(f.supabase.storage.from).toHaveBeenCalledWith(
      'household-files'
    );

    f.storage.finishFileAction(retryAction);
  });

  test('preserves the original draft while its record write is unconfirmed', () => {
    const f = setup();

    const original = f.storage.getFileDraft(
      'recipe', { name: 'Original' }, image, pdf
    );

    f.retryFormsRef.current.set('recipe', {
      signature: 'fictional-pending-write'
    });

    expect(() => f.storage.getFileDraft(
      'recipe', { name: 'Changed' }, image, pdf
    )).toThrow();

    expect(f.fileDraftsRef.current.get('recipe')).toBe(original);
  });

  test('a stale upload cannot publish a path or unlock a newer file action', async () => {
    const f = setup();
    const action = f.storage.beginFileAction();

    const draft = f.storage.getFileDraft(
      'recipe', {}, image, pdf
    );

    let resolveUpload;

    f.upload.mockImplementationOnce(() => new Promise(resolve => {
      resolveUpload = resolve;
    }));

    const pending = f.storage.prepareFiles(draft, action);

    await vi.waitFor(() => {
      expect(resolveUpload).toBeTypeOf('function');
    });

    const nextScope = {
      userId: 'other-user',
      hid: 'other-household',
      epoch: 2,
      loadEpoch: 2
    };

    const nextAction = { scope: nextScope };

    f.scopeRef.current = nextScope;
    f.fileActionRef.current = nextAction;
    f.fileDraftsRef.current = new Map();
    f.setMealBusy.mockClear();

    const rejection = expect(pending).rejects.toThrow(
      'Session changed.'
    );

    resolveUpload({ error: null });

    await rejection;

    expect(draft.photoPath).toBeUndefined();
    expect(f.upload).toHaveBeenCalledTimes(1);

    f.storage.finishFileAction(action);

    expect(f.fileActionRef.current).toBe(nextAction);
    expect(f.setMealBusy).not.toHaveBeenCalled();
  });

  test('requests signed URLs only for verified household paths', async () => {
    const path = 'fictional-household/recipes/photo.png';
    const foreign = 'other-household/recipes/private.pdf';

    const scope = {
      userId: 'fictional-user',
      hid: 'fictional-household'
    };

    const createSignedUrls = vi.fn(async () => ({
      data: [
        { path, signedUrl: 'https://example.invalid/photo' },
        { path: foreign, signedUrl: 'https://example.invalid/private' }
      ],
      error: null
    }));

    const options = {
      supabase: {
        storage: {
          from: vi.fn(() => ({ createSignedUrls }))
        }
      },
      freezerMeals: [{
        photoPath: path,
        pdfPath: foreign
      }],
      household: { id: scope.hid },
      cloudReady: true,
      captureScope: () => scope,
      isCurrentScope: value => value === scope
    };

    const { result } = renderHook(
      () => useSignedFileUrls(options)
    );

    await waitFor(() => {
      expect(result.current.fileUrls[path]).toBe(
        'https://example.invalid/photo'
      );
    });

    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith([path], 3600);
    expect(result.current.fileUrls[foreign]).toBeUndefined();
  });
});
