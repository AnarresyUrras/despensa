import { prepareDurableFiles } from '../../services/outbox/durableAttachments.js';

// Files stay outside the JSON request until immutable paths have been prepared.
export async function prepareRecipeAttachmentCommand({ command, householdId, isCurrent }) {
  const { fileEdits, ...core } = command;
  if (!fileEdits) return { command: core, attachments: [] };
  if (core.type !== 'master' || core.payload.kind !== 'recipe' || !isCurrent()) throw new Error('Recipe attachment scope required');
  const { photo, pdf, removePhoto, removePdf } = fileEdits;
  if ((photo && removePhoto) || (pdf && removePdf)) throw new TypeError('Conflicting attachment edits');
  const files = await prepareDurableFiles({ draft: { photo, pdf }, householdId, isCurrent });
  const changes = { ...core.payload.changes };
  if (photo || removePhoto) changes.photoPath = removePhoto ? '' : files.photoPath;
  if (pdf || removePdf) changes.pdfPath = removePdf ? '' : files.pdfPath;
  return { command: { ...core, payload: { ...core.payload, changes } }, attachments: files.attachments };
}
