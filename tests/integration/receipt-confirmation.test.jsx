import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('../../src/services/receipts/ocrService.js', () => ({ recognizeReceipt: vi.fn() }));

const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const catalog = [{ id: 'milk', name: 'Milch', defaultLocation: 'Kühlschrank' }];
const locations = [{ id: 'fridge', name: 'Kühlschrank' }];
const defaultText = 'REWE\n12.12.2026\n2 Stk x MILCH 2,98\nSUMME 2,98';
const button = () => screen.getByRole('button', { name: 'Einkauf bestätigen' });
const response = id => ({ action: 'register_receipt_purchase', records: [{ kind: 'purchase', id: 'receipt:' + id }] });

async function open(props = {}) {
  const initial = { photo, catalog, locations, onClose: vi.fn(), onRetake: vi.fn(), ...props };
  const view = render(<ReceiptPreparation {...initial}/>);
  await screen.findByRole('heading', { name: 'Kassenbon prüfen' });
  return { ...view, update: next => view.rerender(<ReceiptPreparation {...initial} {...next}/>) };
}

beforeEach(() => {
  recognizeReceipt.mockReset();
  recognizeReceipt.mockResolvedValue({ text: defaultText, confidence: 90 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('receipt purchase confirmation', () => {
  it('submits only reviewed JSON and shows success after authoritative confirmation', async () => {
    const onConfirm = vi.fn(async (_payload, id, callback) => callback(response(id)));
    await open({ onConfirm });
    fireEvent.click(button());
    expect(await screen.findByText('Einkauf erfolgreich erfasst!')).toBeTruthy();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [payload, id] = onConfirm.mock.calls[0];
    expect(payload).toEqual({ retailer: 'REWE', date: '2026-12-12', totalCents: 298,
      items: [{ description: 'MILCH', sourceDescription: 'MILCH', kind: 'product', amountCents: 298,
        destination: 'existing', productId: 'milk', quantity: 2, unit: 'Stück', location: 'Kühlschrank' }] });
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(screen.queryByRole('button', { name: 'Einkauf bestätigen' })).toBeNull();
    expect(recognizeReceipt.mock.calls[0][0]).toBe(photo);
  });

  it('retains the selected location ID across a rename and submits its current label', async () => {
    const onConfirm = vi.fn(async (_payload, id, callback) => callback(response(id)));
    const view = await open({ onConfirm });
    expect(screen.getByLabelText('Lagerort').value).toBe('fridge');
    view.update({ locations: [{ id: 'fridge', name: 'Milk shelf' }] });
    expect(screen.getByLabelText('Lagerort').value).toBe('fridge');
    expect(screen.getByRole('option', { name: 'Milk shelf' })).toBeTruthy();
    fireEvent.click(button());
    await screen.findByText('Einkauf erfolgreich erfasst!');
    expect(onConfirm.mock.calls[0][0].items[0].location).toBe('Milk shelf');
  });

  it('requires an explicit new location when the selected location is removed', async () => {
    const onConfirm = vi.fn(async (_payload, id, callback) => callback(response(id)));
    const view = await open({ onConfirm });
    view.update({ locations: [{ id: 'other', name: 'Other shelf' }] });
    expect(screen.getByLabelText('Lagerort').value).toBe('');
    fireEvent.click(button());
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Lagerort'), { target: { value: 'other' } });
    fireEvent.click(button());
    await screen.findByText('Einkauf erfolgreich erfasst!');
    expect(onConfirm.mock.calls[0][0].items[0].location).toBe('Other shelf');
  });

  it('does not show success on local acceptance and locks changes while pending', async () => {
    const onConfirm = vi.fn(async () => true);
    const onRetry = vi.fn();
    const view = await open({ onConfirm, onRetry });
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByText('Speicherung noch nicht bestätigt.')).toBeTruthy());
    view.update({ pending: true, canConfirm: false });
    expect(screen.queryByText('Einkauf erfolgreich erfasst!')).toBeNull();
    expect(button().matches(':disabled')).toBe(true);
    expect(screen.getByLabelText('Menge').matches(':disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt synchronisieren' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const id = onConfirm.mock.calls[0][1];
    await act(async () => { view.update({ pending: false, purchases: [{ id: 'receipt:' + id, receiptFingerprint: 'a'.repeat(32) }] }); });
    expect(screen.getByText('Einkauf erfolgreich erfasst!')).toBeTruthy();
  });

  it('rejects invalid quantities before dispatching and keeps the photo', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    fireEvent.change(screen.getByLabelText('Menge'), { target: { value: '' } });
    fireEvent.click(button());
    expect(screen.getByRole('alert').textContent).toContain('Bitte Menge angeben');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText('1 Foto aufgenommen.')).toBeTruthy();
  });

  it('keeps the operation ID when retrying after an unconfirmed submission', async () => {
    const onConfirm = vi.fn(async () => false);
    await open({ onConfirm });
    fireEvent.click(button());
    await waitFor(() => expect(button().matches(':disabled')).toBe(false));
    fireEvent.click(button());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    expect(onConfirm.mock.calls[1][1]).toBe(onConfirm.mock.calls[0][1]);
    expect(screen.queryByText('Einkauf erfolgreich erfasst!')).toBeNull();
  });

  it('keeps the photo and uses a new operation ID after an explicit queue discard', async () => {
    const onConfirm = vi.fn(async () => false);
    const view = await open({ onConfirm });
    fireEvent.click(button());
    await waitFor(() => expect(button().matches(':disabled')).toBe(false));
    const previousId = onConfirm.mock.calls[0][1];
    view.update({ pending: true, canConfirm: false, syncControls: onDiscarded => (
      <button type="button" onClick={onDiscarded}>Test discard</button>
    ) });
    fireEvent.click(screen.getByRole('button', { name: 'Test discard' }));
    view.update({ pending: false, canConfirm: true });
    expect(screen.getByText('1 Foto aufgenommen.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Corrected milk' } });
    fireEvent.click(button());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    expect(onConfirm.mock.calls[1][1]).not.toBe(previousId);
    expect(onConfirm.mock.calls[1][0].items[0].description).toBe('Corrected milk');
  });

  it('requires explicit approval before overriding a possible duplicate', async () => {
    const onConfirm = vi.fn(async () => false);
    const approve = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await open({ onConfirm, purchases: [{ id: 'receipt:old', date: '2026-12-12', shop: 'Rewe', price: 2.98, qty: 1, receiptFingerprint: 'a'.repeat(32) }] });
    fireEvent.click(button());
    expect(approve).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(button());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0].allowDuplicate).toBe(true);
  });
});

describe('original receipt photo sharing', () => {
  const restore = [];
  function stubProperty(target, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restore.push(() => {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else delete target[key];
    });
  }

  function mockSharing(supported = true) {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(supported);
    stubProperty(navigator, 'share', share);
    stubProperty(navigator, 'canShare', canShare);
    return { share, canShare };
  }

  async function save(props = {}) {
    const onConfirm = vi.fn(async (_payload, id, callback) => callback(response(id)));
    await open({ onConfirm, ...props });
    fireEvent.click(button());
    await screen.findByText('Einkauf erfolgreich erfasst!');
    return onConfirm;
  }

  const shareButton = () => screen.getByRole('button', { name: 'Foto teilen' });
  const downloadButton = () => screen.getByRole('button', { name: 'Foto herunterladen' });
  const discardButton = () => screen.getByRole('button', { name: 'Foto verwerfen' });

  afterEach(() => {
    vi.useRealTimers();
    while (restore.length) restore.pop()();
  });

  it('only offers sharing and download after server confirmation, not local acceptance', async () => {
    mockSharing();
    const onConfirm = vi.fn(async () => true);
    const view = await open({ onConfirm });
    expect(screen.queryByRole('button', { name: 'Foto teilen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Foto herunterladen' })).toBeNull();
    fireEvent.click(button());
    await screen.findByText('Speicherung noch nicht bestätigt.');
    view.update({ pending: true, canConfirm: false });
    expect(screen.queryByRole('button', { name: 'Foto teilen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Foto herunterladen' })).toBeNull();
    const id = onConfirm.mock.calls[0][1];
    view.update({ purchases: [{ id: 'receipt:' + id, receiptFingerprint: 'a'.repeat(32) }] });
    expect(shareButton()).toBeTruthy();
    expect(downloadButton()).toBeTruthy();
  });

  it('shares the original File and never submits the purchase again', async () => {
    const { share, canShare } = mockSharing();
    const onClose = vi.fn();
    const onConfirm = await save({ onClose });
    fireEvent.click(shareButton());
    await waitFor(() => expect(shareButton().disabled).toBe(false));
    expect(canShare).toHaveBeenCalledWith({ files: [photo] });
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].files[0]).toBe(photo);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(discardButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the photo after cancellation and permits another share', async () => {
    const { share } = mockSharing();
    share.mockRejectedValueOnce(new DOMException('Canceled', 'AbortError'));
    const onConfirm = await save();
    fireEvent.click(shareButton());
    await waitFor(() => expect(shareButton().disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(shareButton());
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    expect(share.mock.calls[1][0].files[0]).toBe(photo);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('keeps the photo and offers download after a share error', async () => {
    const { share } = mockSharing();
    share.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
    const onConfirm = await save();
    fireEvent.click(shareButton());
    expect((await screen.findByRole('alert')).textContent).toContain('Foto konnte nicht geteilt werden');
    expect(downloadButton().disabled).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('prevents discarding or opening another share while sharing is in progress', async () => {
    const { share } = mockSharing();
    let finish;
    share.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const onClose = vi.fn();
    await save({ onClose });
    fireEvent.click(shareButton());
    expect(shareButton().disabled).toBe(true);
    expect(discardButton().disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(discardButton().disabled).toBe(false);
  });

  it('downloads the original when file sharing is unsupported and revokes its temporary URL', async () => {
    const { share } = mockSharing(false);
    const create = vi.fn().mockReturnValue('blob:receipt');
    const revoke = vi.fn();
    stubProperty(URL, 'createObjectURL', create);
    stubProperty(URL, 'revokeObjectURL', revoke);
    let link;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { link = this; });
    const onConfirm = await save();
    expect(screen.queryByRole('button', { name: 'Foto teilen' })).toBeNull();
    vi.useFakeTimers();
    fireEvent.click(downloadButton());
    expect(create).toHaveBeenCalledWith(photo);
    expect(link.download).toBe(photo.name);
    expect(link.getAttribute('href')).toBe('blob:receipt');
    expect(link.isConnected).toBe(false);
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:receipt');
    expect(share).not.toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
