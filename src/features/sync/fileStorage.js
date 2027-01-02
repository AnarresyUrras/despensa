import {
  prepareDurableFiles
} from '../../services/outbox/durableAttachments.js';

export const BUCKET = 'household-files';

const fileError = (f, kind) => {
  if (kind === 'pdf') {
    if (f.type !== 'application/pdf') return 'Bitte eine PDF-Datei auswählen.';
    if (f.size > 15 * 1024 * 1024) return 'Das PDF darf höchstens 15 MB groß sein.';
    return '';
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
    return 'Ungültiges Format. Bitte JPG, PNG oder WebP verwenden.';
  }
  if (f.size > 10 * 1024 * 1024) {
    return 'Das Foto darf höchstens 10 MB groß sein.';
  }
  return '';
};

export function createFileStorage({
  supabase,
  household,
  captureScope,
  isCurrentScope,
  fileActionRef,
  fileDraftsRef,
  mutationRef,
  pendingAdjustmentRef,
  logoutPendingRef,
  processingRef,
  retryFormsRef,
  setMealBusy,
  setMessage,
  durableAttachments = false
}) {
  function assertUpload(file, kind) {
    if (!supabase || !household) {
      throw new Error('Für Fotos und PDFs muss ein Haushalt verbunden sein.');
    }
    const pe = fileError(file, kind);
    if (pe) throw new Error(pe);
  }

  function beginFileAction() {
    const scope = captureScope();
    if (!isCurrentScope(scope) || fileActionRef.current || mutationRef.current || pendingAdjustmentRef.current || logoutPendingRef.current || processingRef.current) return null;
    const action = { scope };
    fileActionRef.current = action;
    setMealBusy(true);
    setMessage('');
    return action;
  }

  function currentFileAction(action) {
    return fileActionRef.current === action && isCurrentScope(action.scope);
  }

  function finishFileAction(action) {
    if (fileActionRef.current === action) {
      fileActionRef.current = null;
      setMealBusy(false);
    }
  }

  function getFileDraft(kind, values, photo, pdf, id) {
    const signature = JSON.stringify(values);
    let draft = fileDraftsRef.current.get(kind);
    if (draft && (draft.signature !== signature || draft.photo !== photo || draft.pdf !== pdf)) {
      if (retryFormsRef.current.has(kind)) {
        throw new Error('Bitte die ursprünglichen Eingaben erneut speichern oder den Cloud-Bestand prüfen.');
      }
      // Validation or upload failed before any record write. Allow corrected inputs.
      draft = null;
    }
    if (!draft) {
      draft = { id: id || crypto.randomUUID(), signature, photo, pdf };
      fileDraftsRef.current.set(kind, draft);
    }
    return draft;
  }

  async function uploadFile(file, id, action) {
    if (!currentFileAction(action)) throw new Error('Session changed.');
    const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = action.scope.hid + '/recipes/' + id + '-' + crypto.randomUUID() + '.' + ext;
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (!currentFileAction(action)) throw new Error('Session changed.');
    if (error) throw error;
    return path;
  }

  async function prepareFiles(draft, action, originalPhoto = '', originalPdf = '') {
    if (durableAttachments) {
      return prepareDurableFiles({
        draft,
        householdId: action.scope.hid,
        membershipId: action.scope.membershipId,
        isCurrent: () => currentFileAction(action),
        originalPhoto,
        originalPdf
      });
    }
    // Validate the entire selection before performing any storage write.
    if (draft.photo && draft.photoPath === undefined) assertUpload(draft.photo, 'image');
    if (draft.pdf && draft.pdfPath === undefined) assertUpload(draft.pdf, 'pdf');
    if (draft.photo && draft.photoPath === undefined) {
      draft.photoPath = await uploadFile(draft.photo, draft.id, action);
    }
    if (!currentFileAction(action)) return null;
    if (draft.pdf && draft.pdfPath === undefined) {
      draft.pdfPath = await uploadFile(draft.pdf, draft.id, action);
    }
    if (!currentFileAction(action)) return null;
    return { photoPath: draft.photoPath ?? originalPhoto, pdfPath: draft.pdfPath ?? originalPdf };
  }

  return {
    beginFileAction,
    currentFileAction,
    finishFileAction,
    getFileDraft,
    prepareFiles
  };
}
