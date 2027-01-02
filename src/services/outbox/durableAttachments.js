export const ATTACHMENT_BUCKET = 'household-files';
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

const extensions = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf'
});

function requireCurrent(isCurrent) {
  if (!isCurrent()) {
    throw new Error('Attachment scope is no longer active');
  }
}

function validateFile(file, kind) {
  if (
    !file ||
    !['photo', 'pdf'].includes(kind) ||
    !Object.hasOwn(extensions, file.type) ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    file.size > MAX_ATTACHMENT_BYTES ||
    (kind === 'pdf'
      ? file.type !== 'application/pdf'
      : !file.type.startsWith('image/'))
  ) {
    throw new TypeError(
      'Invalid attachment format or size (max. 5 MiB)'
    );
  }
}

async function readBytes(blob) {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(reader.result);

    reader.onerror = () => reject(
      reader.error || new Error('Attachment read failed')
    );

    reader.onabort = () => reject(
      new Error('Attachment read interrupted')
    );

    reader.readAsArrayBuffer(blob);
  });
}

async function sha256(blob) {
  const bytes = await readBytes(blob);

  const digest = await crypto.subtle.digest(
    'SHA-256',
    bytes
  );

  return Array.from(
    new Uint8Array(digest),
    byte => byte.toString(16).padStart(2, '0')
  ).join('');
}

function attachmentPrefix(householdId, membershipId) {
  if (membershipId != null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(membershipId)) {
    throw new TypeError('Invalid attachment membership instance');
  }
  return householdId + '/recipes/' + (membershipId ? 'member-' + membershipId + '-' : '');
}

export async function prepareDurableFiles({
  draft,
  householdId,
  membershipId,
  isCurrent,
  originalPhoto = '',
  originalPdf = ''
}) {
  requireCurrent(isCurrent);
  const prefix = attachmentPrefix(householdId, membershipId);

  if (draft.photo) validateFile(draft.photo, 'photo');
  if (draft.pdf) validateFile(draft.pdf, 'pdf');

  if (!draft.attachments) {
    const prepared = [];

    for (const [kind, file] of [
      ['photo', draft.photo],
      ['pdf', draft.pdf]
    ]) {
      if (!file) continue;

      const blob = new Blob([await readBytes(file)], {
        type: file.type
      });

      const hash = await sha256(blob);

      requireCurrent(isCurrent);

      prepared.push(Object.freeze({
        kind,
        path:
          prefix +
          crypto.randomUUID() +
          '.' +
          extensions[file.type],

        mime: blob.type,
        size: blob.size,
        sha256: hash,
        blob
      }));
    }

    requireCurrent(isCurrent);

    draft.attachments = Object.freeze(prepared);
  }

  // A prepared edit belongs to its original instance; never retarget a
  // stored path or regenerate an operation's attachment identity.
  if (draft.attachments.some(file => !file.path.startsWith(prefix) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/u.test(file.path.slice(prefix.length)))) {
    throw new TypeError('Attachment membership scope mismatch');
  }

  return {
    photoPath: draft.attachments.find(
      file => file.kind === 'photo'
    )?.path ?? originalPhoto,

    pdfPath: draft.attachments.find(
      file => file.kind === 'pdf'
    )?.path ?? originalPdf,

    attachments: draft.attachments
  };
}

function referencedPaths(draft) {
  const payload = draft.payload.request.p_payload;

  if (draft.payload.rpc === 'mutate_normalized_recipe' && payload.changes !== null) return payload.changes;

  if (['create_cooked_meal', 'create_normalized_freezer_batch'].includes(draft.payload.rpc)) {
    return payload.meal;
  }

  if (
    draft.payload.rpc === 'edit_inventory_item' &&
    payload.kind === 'meal'
  ) {
    return payload.changes;
  }

  if (
    draft.payload.rpc === 'apply_household_mutation' &&
    payload.changes.length === 1 &&
    payload.changes[0].kind === 'meal' &&
    payload.changes[0].expected === null
  ) {
    return payload.changes[0].next;
  }

  throw new TypeError(
    'Attachments require a supported recipe operation'
  );
}

function validateMetadata(draft, metadata) {
  if (
    !Array.isArray(metadata) ||
    metadata.length > 2
  ) {
    throw new TypeError('Invalid attachment collection');
  }

  if (!metadata.length) return;

  const references = referencedPaths(draft);
  const kinds = new Set();

  const prefix = attachmentPrefix(draft.householdId, draft.membershipId);

  for (const file of metadata) {
    if (
      !file ||
      Object.keys(file).sort().join(',') !==
        'kind,mime,path,sha256,size' ||
      kinds.has(file.kind)
    ) {
      throw new TypeError('Invalid attachment metadata');
    }

    validateFile(
      { type: file.mime, size: file.size },
      file.kind
    );

    kinds.add(file.kind);

    const field = file.kind === 'photo'
      ? 'photoPath'
      : 'pdfPath';

    if (
      typeof file.path !== 'string' ||
      !file.path.startsWith(prefix) ||
      references?.[field] !== file.path
    ) {
      throw new TypeError(
        'Attachment path or recipe reference mismatch'
      );
    }

    const filename = file.path.slice(prefix.length);

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/.test(filename) ||
      !filename.endsWith('.' + extensions[file.mime]) ||
      typeof file.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(file.sha256)
    ) {
      throw new TypeError('Invalid attachment identity');
    }
  }
}

function validateBlob(file, blob) {
  if (
    !(blob instanceof Blob) ||
    blob.type !== file.mime ||
    blob.size !== file.size
  ) {
    throw new TypeError('Attachment binary metadata mismatch');
  }
}

async function verifyBlob(file, blob) {
  validateBlob(file, blob);

  if (await sha256(blob) !== file.sha256) {
    throw new Error('Attachment integrity check failed');
  }
}

// JSON metadata and binary bodies are deliberately separate.
// IndexedDB persists both in one atomic operation record.
export function attachFilesToDraft(draft, attachments = []) {
  if (!Array.isArray(attachments)) {
    throw new TypeError('Invalid attachment collection');
  }

  if (!attachments.length) return draft;

  if (!draft) {
    throw new TypeError('Attachment operation required');
  }

  const metadata = [];
  const blobs = [];

  for (const attachment of attachments) {
    const { blob, ...file } = attachment;

    validateBlob(file, blob);

    metadata.push(Object.freeze(file));
    blobs.push(blob);
  }

  validateMetadata(draft, metadata);

  return Object.freeze({
    ...draft,

    payload: Object.freeze({
      ...draft.payload,
      attachments: Object.freeze(metadata)
    }),

    attachmentBlobs: Object.freeze(blobs)
  });
}

// Preserve the existing strict JSON contract for RPC data.
// Binary bodies are validated separately before persistence.
export async function validateBinaryDraft(
  input,
  validateJsonDraft
) {
  if (
    !input?.payload ||
    (
      !Object.hasOwn(input.payload, 'attachments') &&
      !Object.hasOwn(input, 'attachmentBlobs')
    )
  ) {
    return validateJsonDraft(input);
  }

  const {
    attachmentBlobs,
    ...record
  } = input;

  const {
    attachments,
    ...payload
  } = record.payload;

  if (
    !Array.isArray(attachments) ||
    !Array.isArray(attachmentBlobs) ||
    attachments.length === 0 ||
    attachments.length !== attachmentBlobs.length
  ) {
    throw new TypeError('Incomplete binary attachment draft');
  }

  const core = validateJsonDraft({
    ...record,
    payload
  });

  validateMetadata(core, attachments);

  for (let index = 0; index < attachments.length; index++) {
    await verifyBlob(
      attachments[index],
      attachmentBlobs[index]
    );
  }

  return attachFilesToDraft(
    core,
    attachments.map((file, index) => ({
      ...file,
      blob: attachmentBlobs[index]
    }))
  );
}

// Compatibility for already persisted development records.
// New operations never encode binary files as Base64.
async function readLegacyAttachment(file) {
  const { base64, ...metadata } = file;

  if (
    typeof base64 !== 'string' ||
    base64.length !== 4 * Math.ceil(file.size / 3)
  ) {
    throw new TypeError('Invalid legacy attachment');
  }

  const decoded = atob(base64);

  if (
    decoded.length !== file.size ||
    btoa(decoded) !== base64
  ) {
    throw new TypeError('Invalid legacy attachment bytes');
  }

  const bytes = Uint8Array.from(
    decoded,
    value => value.charCodeAt(0)
  );

  const blob = new Blob([bytes], {
    type: file.mime
  });

  return {
    ...metadata,
    sha256: await sha256(blob),
    blob
  };
}

async function readStoredFiles(record) {
  const metadata = record.payload.attachments ?? [];

  if (!Array.isArray(metadata)) {
    throw new TypeError('Invalid stored attachment metadata');
  }

  if (!metadata.length) {
    if (record.attachmentBlobs?.length) {
      throw new Error('Unexpected attachment bodies');
    }

    return [];
  }

  let files;

  if (
    !record.attachmentBlobs &&
    metadata.every(file =>
      Object.hasOwn(file, 'base64')
    )
  ) {
    files = await Promise.all(
      metadata.map(readLegacyAttachment)
    );
  } else {
    if (
      !Array.isArray(record.attachmentBlobs) ||
      record.attachmentBlobs.length !== metadata.length
    ) {
      throw new Error('Missing durable attachment bodies');
    }

    files = metadata.map((file, index) => ({
      ...file,
      blob: record.attachmentBlobs[index]
    }));
  }

  validateMetadata(
    record,
    files.map(({ blob: _blob, ...file }) => file)
  );

  for (const { blob, ...file } of files) {
    await verifyBlob(file, blob);
  }

  return files;
}

export async function uploadOutboxAttachments(
  context,
  record
) {
  if ((record.membershipId ?? null) !== (context.scope?.membershipId ?? null)) {
    throw new TypeError('Attachment membership scope mismatch');
  }
  const files = await readStoredFiles(record);

  for (const file of files) {
    requireCurrent(context.isCurrent);

    const bucket = context.client.storage.from(
      ATTACHMENT_BUCKET
    );

    const result = await bucket.upload(
      file.path,
      file.blob,
      {
        contentType: file.mime,
        upsert: false
      }
    );

    requireCurrent(context.isCurrent);

    if (!result.error) continue;

    // A previous upload may already have succeeded.
    // Verify its bytes instead of overwriting the object.
    const existing = await bucket.download(file.path);

    requireCurrent(context.isCurrent);

    if (existing.error || !existing.data) {
      throw result.error;
    }

    if (
      existing.data.size !== file.size ||
      await sha256(existing.data) !== file.sha256
    ) {
      throw new Error(
        'Attachment collision: different content'
      );
    }

    requireCurrent(context.isCurrent);
  }

  requireCurrent(context.isCurrent);
}
