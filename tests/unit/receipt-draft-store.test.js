import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { clearReceiptDraft, readReceiptDraft, receiptDraftScope, writeReceiptDraft } from '../../src/services/receipts/receiptDraftStore.js';

let factory;
const scope = receiptDraftScope('fictional-user', 'fictional-household');
const other = receiptDraftScope('other-user', 'fictional-household');
const photo = () => new File(['fictional receipt'], 'synthetic.jpg', { type: 'image/jpeg', lastModified: 1 });
beforeEach(() => {
  factory = new IDBFactory(); vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => vi.unstubAllGlobals());

test('restores a photo, OCR and review data for the exact account and household only', async () => {
  await writeReceiptDraft(scope, { photo: photo(), phase: 'preparing', snapshot: { result: { text: 'FICTIONAL', confidence: 90 }, formDraft: { id: 'stable-purchase', date: '2026-03-16' } } }, factory);
  expect(await readReceiptDraft(other, factory)).toBeNull();
  expect(await readReceiptDraft(receiptDraftScope('fictional-user', 'other-household'), factory)).toBeNull();
  const recovered = await readReceiptDraft(scope, factory);
  expect(recovered.photo.name).toBe('synthetic.jpg');
  expect(await recovered.photo.text()).toBe('fictional receipt');
  expect(recovered.snapshot.formDraft.id).toBe('stable-purchase');
  expect(recovered.snapshot.result.text).toBe('FICTIONAL');
  await clearReceiptDraft(scope, factory);
  expect(await readReceiptDraft(scope, factory)).toBeNull();
});

test('serializes overlapping draft writes and discard, expiring older temporary sessions', async () => {
  await Promise.all([writeReceiptDraft(scope, { photo: photo(), phase: 'capture' }, factory),
    writeReceiptDraft(scope, { photo: photo(), phase: 'preparing' }, factory), clearReceiptDraft(scope, factory)]);
  expect(await readReceiptDraft(scope, factory)).toBeNull();
  await writeReceiptDraft(scope, { photo: photo(), phase: 'capture' }, factory);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 25 * 60 * 60 * 1000);
  try { expect(await readReceiptDraft(scope, factory)).toBeNull(); }
  finally { vi.restoreAllMocks(); }
  expect(await readReceiptDraft(scope, factory)).toBeNull();
});

test('rejects malformed or obsolete review records without disturbing another scope', async () => {
  await writeReceiptDraft(other, { photo: photo(), phase: 'capture' }, factory);
  await writeReceiptDraft(scope, { photo: photo(), phase: 'unknown' }, factory);
  expect(await readReceiptDraft(scope, factory)).toBeNull();
  await writeReceiptDraft(scope, { photo: photo(), phase: 'preparing', snapshot: {
    result: { text: 'FICTIONAL' }, normalizedDraft: { id: 'stable-purchase', lines: [] },
    formDraft: { id: 'different-purchase', lines: [], discountTargets: [] }
  } }, factory);
  expect(await readReceiptDraft(scope, factory)).toBeNull();
  expect((await readReceiptDraft(other, factory)).phase).toBe('capture');
});

test('restores a sanitized invoice draft without persisting the PDF, input name or other household data',async()=>{
  const invoiceDraft={id:'fixture-invoice',invoice:{source:'rewe-delivery',bonusCents:0,cardCents:240},lines:[{id:'one',description:'Fixture product',amount:'2.40'}]};
  const invoiceForm={id:invoiceDraft.id,lines:[{...invoiceDraft.lines[0],destination:'expense'}]};
  await writeReceiptDraft(scope,{phase:'invoice',invoiceDraft,invoiceForm,rawText:'PRIVATE FIXTURE',filename:'private.pdf'},factory);
  expect(await readReceiptDraft(scope,factory)).toEqual({phase:'invoice',invoiceDraft,invoiceForm});
  expect(await readReceiptDraft(other,factory)).toBeNull();
  await clearReceiptDraft(scope,factory);expect(await readReceiptDraft(scope,factory)).toBeNull();
});

test('does not resume a legacy or retired membership receipt in a rejoined membership', async () => {
  const old = receiptDraftScope('fictional-user', 'fictional-household', '00000000-0000-4000-8000-000000000101');
  const next = receiptDraftScope('fictional-user', 'fictional-household', '00000000-0000-4000-8000-000000000102');
  await writeReceiptDraft(scope, { photo: photo(), phase: 'capture' }, factory);
  await writeReceiptDraft(old, { photo: photo(), phase: 'preparing' }, factory);
  expect(await readReceiptDraft(next, factory)).toBeNull();
  expect((await readReceiptDraft(old, factory)).phase).toBe('preparing');
  expect((await readReceiptDraft(scope, factory)).phase).toBe('capture');
  expect(receiptDraftScope('fictional-user', 'fictional-household', 'invalid')).toBeNull();
});
