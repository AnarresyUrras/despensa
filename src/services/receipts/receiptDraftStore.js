// Temporary device-only receipt session. It is not part of household sync or
// the purchase outbox. Stable account/household scope, never a shared key.
const DB = 'squiroo-receipt-drafts-v1';
const STORE = 'drafts';
const TTL = 24 * 60 * 60 * 1000;
const queues = new Map();

export function receiptDraftScope(userId, householdId, membershipId = null) {
  if (membershipId != null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(membershipId)) return null;
  return typeof userId === 'string' && userId && typeof householdId === 'string' && householdId
    ? JSON.stringify([userId, householdId, ...(membershipId ? [membershipId] : [])]) : null;
}

function queue(scope, operation) {
  const prior = queues.get(scope) ?? Promise.resolve();
  const next = prior.catch(() => {}).then(operation);
  queues.set(scope, next);
  void next.finally(() => { if (queues.get(scope) === next) queues.delete(scope); }).catch(() => {});
  return next;
}

async function transaction(factory, action) {
  if (!factory) throw new Error('Temporary receipt storage unavailable');
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(DB, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'scope' });
      store.createIndex('updatedAt', 'updatedAt');
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Receipt storage interrupted'));
      // Cleanup uses only the timestamp and key, not another household's photo.
      const expired = store.index('updatedAt').openKeyCursor(IDBKeyRange.upperBound(Date.now() - TTL));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
        else action(store, value => { result = value; });
      };
    });
  } finally { db.close(); }
}

const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

function usableDraft(draft) {
  if (!record(draft) || !['capture', 'preparing', 'invoice'].includes(draft.phase)) return false;
  if(draft.phase==='invoice') return !draft.photo && record(draft.invoiceDraft) && typeof draft.invoiceDraft.id==='string' &&
    record(draft.invoiceDraft.invoice) && Array.isArray(draft.invoiceDraft.lines) &&
    (!draft.invoiceForm || (record(draft.invoiceForm) && draft.invoiceForm.id===draft.invoiceDraft.id && Array.isArray(draft.invoiceForm.lines)));
  const snapshot = draft.snapshot;
  if (snapshot === undefined || snapshot === null) return true;
  if (!record(snapshot)) return false;
  if (snapshot.result != null && (!record(snapshot.result) || typeof snapshot.result.text !== 'string')) return false;
  if (snapshot.normalizedDraft != null && (!record(snapshot.normalizedDraft) ||
      typeof snapshot.normalizedDraft.id !== 'string' || !Array.isArray(snapshot.normalizedDraft.lines))) return false;
  if (snapshot.formDraft != null && (!record(snapshot.formDraft) ||
      (snapshot.normalizedDraft && (snapshot.formDraft.id !== snapshot.normalizedDraft.id ||
        !Array.isArray(snapshot.formDraft.lines) || !Array.isArray(snapshot.formDraft.discountTargets))))) return false;
  return true;
}

export function readReceiptDraft(scope, factory = globalThis.indexedDB) {
  if (!scope) return Promise.resolve(null);
  return queue(scope, () => transaction(factory, (store, setResult) => {
    const req = store.get(scope);
    req.onsuccess = () => {
      const value = req.result;
      if (!value) return setResult(null);
      if (!Number.isFinite(value.updatedAt) || value.updatedAt <= Date.now() - TTL ||
          (!value.photo?.size && value.draft?.phase!=='invoice') || !usableDraft(value.draft)) {
        store.delete(scope);
        return setResult(null);
      }
      if(value.draft.phase==='invoice') return setResult(value.draft);
      const photo = new File([value.photo], value.name, { type: value.photo.type, lastModified: value.lastModified });
      setResult({ ...value.draft, photo });
    };
  }));
}

export function writeReceiptDraft(scope, draft, factory = globalThis.indexedDB) {
  if (!scope || (!draft?.photo && draft?.phase!=='invoice')) return Promise.resolve();
  if(draft.phase==='invoice'){
    if(!usableDraft(draft))return Promise.reject(new Error('Invalid invoice draft'));
    const state={phase:'invoice',invoiceDraft:draft.invoiceDraft,invoiceForm:draft.invoiceForm??null};
    return queue(scope,()=>transaction(factory,store=>store.put({scope,updatedAt:Date.now(),draft:state})));
  }
  const { photo, ...state } = draft;
  return queue(scope, () => transaction(factory, store => {
    store.put({ scope, updatedAt: Date.now(), photo, name: photo.name, lastModified: photo.lastModified, draft: state });
  }));
}

export function clearReceiptDraft(scope, factory = globalThis.indexedDB) {
  if (!scope) return Promise.resolve();
  return queue(scope, () => transaction(factory, store => { store.delete(scope); }));
}
