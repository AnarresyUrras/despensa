import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReceiptCapture } from '../../src/features/receipts/ReceiptCapture.jsx';
import { openReceiptCamera, captureReceiptPhoto, stopReceiptCamera } from '../../src/services/receipts/cameraService.js';

vi.mock('../../src/services/receipts/cameraService.js', () => ({
  openReceiptCamera: vi.fn(),
  captureReceiptPhoto: vi.fn(),
  stopReceiptCamera: vi.fn()
}));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function photo(name) {
  return new File(['fictional-image'], name, { type: 'image/jpeg' });
}

const stream = { getTracks: () => [] };
const takeButton = () => screen.getByRole('button', { name: 'Foto aufnehmen' });
const completeButton = () => screen.getByRole('button', { name: 'Foto übernehmen' });

async function ready() {
  await waitFor(() => expect(takeButton().disabled).toBe(false));
}

function mount() {
  const onComplete = vi.fn();
  const onClose = vi.fn();
  const view = render(<ReceiptCapture onComplete={onComplete} onClose={onClose} />);
  return { ...view, onComplete, onClose };
}

beforeEach(() => {
  vi.resetAllMocks();
  openReceiptCamera.mockResolvedValue(stream);
  captureReceiptPhoto.mockImplementation((_video, name) => Promise.resolve(photo(name)));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1080);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1920);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(file => `blob:${file.name}`),
    revokeObjectURL: vi.fn()
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('receipt capture', () => {
  it('disables capture and confirmation until the necessary data is available', async () => {
    const pending = deferred();
    openReceiptCamera.mockReturnValue(pending.promise);
    mount();
    expect(takeButton().disabled).toBe(true);
    expect(completeButton().disabled).toBe(true);
    await act(async () => pending.resolve(stream));
    await ready();
    expect(completeButton().disabled).toBe(true);
  });

  it('accepts exactly one original file and releases the camera', async () => {
    const first = photo('receipt-1.jpg');
    captureReceiptPhoto.mockResolvedValueOnce(first);
    const { onComplete, unmount } = mount();
    await ready();
    fireEvent.click(takeButton());
    await screen.findByAltText('Kassenbon Foto');
    expect(screen.queryByRole('button', { name: 'Foto aufnehmen' })).toBeNull();
    expect(document.querySelector('video')).toBeNull();
    expect(stopReceiptCamera).toHaveBeenCalledExactlyOnceWith(stream);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Foto aufgenommen' }));
    expect(openReceiptCamera).toHaveBeenCalledOnce();
    expect(captureReceiptPhoto).toHaveBeenCalledOnce();
    expect(screen.getAllByAltText('Kassenbon Foto')).toHaveLength(1);
    fireEvent.click(completeButton());
    fireEvent.click(completeButton());
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete.mock.calls[0][0]).toBe(first);
    expect(stopReceiptCamera).toHaveBeenCalledWith(stream);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    expect(stopReceiptCamera).toHaveBeenCalledOnce();
  });

  it('removes a photo, releases its preview and allows a replacement', async () => {
    const { onComplete } = mount();
    await ready();
    fireEvent.click(takeButton());
    await screen.findByAltText('Kassenbon Foto');
    fireEvent.click(screen.getByRole('button', { name: 'Foto entfernen' }));
    expect(completeButton().disabled).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt-1.jpg');
    await ready();
    expect(openReceiptCamera).toHaveBeenCalledTimes(2);
    fireEvent.click(takeButton());
    await screen.findByAltText('Kassenbon Foto');
    fireEvent.click(completeButton());
    expect(onComplete.mock.calls[0][0].name).toBe('receipt-2.jpg');
  });

  it('retakes the photo without retaining the previous file', async () => {
    const { onComplete } = mount();
    await ready();
    await act(async () => { fireEvent.click(takeButton()); });
    await waitFor(() => {
      expect(screen.getByAltText('Kassenbon Foto').getAttribute('src')).toBe('blob:receipt-1.jpg');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Foto wiederholen' }));
    expect(completeButton().disabled).toBe(true);
    expect(screen.queryByAltText('Kassenbon Foto')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ersatzfoto aufnehmen' }).disabled).toBe(false));
    expect(openReceiptCamera).toHaveBeenCalledTimes(2);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Ersatzfoto aufnehmen' }));
    });
    await waitFor(() => {
      expect(completeButton().disabled).toBe(false);
      expect(screen.getByAltText('Kassenbon Foto').getAttribute('src')).toBe('blob:receipt-2.jpg');
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt-1.jpg');
    });
    expect(screen.getAllByAltText('Kassenbon Foto')).toHaveLength(1);
    fireEvent.click(completeButton());
    expect(onComplete.mock.calls[0][0].name).toBe('receipt-2.jpg');
  });

  it('canceling a retake preserves the original file', async () => {
    const first = photo('receipt-1.jpg');
    captureReceiptPhoto.mockResolvedValueOnce(first);
    const { onComplete } = mount();
    await ready();
    fireEvent.click(takeButton());
    await screen.findByAltText('Kassenbon Foto');
    fireEvent.click(screen.getByRole('button', { name: 'Foto wiederholen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Wiederholung abbrechen' }));
    expect(document.querySelector('video')).toBeNull();
    await screen.findByAltText('Kassenbon Foto');
    fireEvent.click(completeButton());
    expect(onComplete.mock.calls[0][0]).toBe(first);
  });

  it('releases a retake stream even if it resolves after returning to the original photo', async () => {
    const first = photo('receipt-1.jpg');
    captureReceiptPhoto.mockResolvedValueOnce(first);
    const { onComplete } = mount();
    await ready();
    fireEvent.click(takeButton());
    await screen.findByAltText('Kassenbon Foto');
    const pending = deferred();
    const late = { getTracks: () => [] };
    openReceiptCamera.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Foto wiederholen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Wiederholung abbrechen' }));
    await act(async () => pending.resolve(late));
    expect(stopReceiptCamera).toHaveBeenCalledWith(late);
    expect(document.querySelector('video')).toBeNull();
    fireEvent.click(completeButton());
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(first);
  });

  it('reports denied permission and supports a retry', async () => {
    openReceiptCamera.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
    mount();
    expect((await screen.findByRole('alert')).textContent).toContain('Kamerazugriff verweigert');
    fireEvent.click(screen.getByRole('button', { name: 'Kamera erneut öffnen' }));
    await ready();
    expect(openReceiptCamera).toHaveBeenCalledTimes(2);
  });

  it('releases a stream that resolves after cancellation', async () => {
    const pending = deferred();
    openReceiptCamera.mockReturnValue(pending.promise);
    const { onClose, onComplete, unmount } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    unmount();
    await act(async () => pending.resolve(stream));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();
    expect(stopReceiptCamera).toHaveBeenCalledWith(stream);
  });

  it('ignores a photo that finishes encoding after cancellation', async () => {
    const pending = deferred();
    captureReceiptPhoto.mockReturnValue(pending.promise);
    const { onClose, onComplete, unmount } = mount();
    await ready();
    fireEvent.click(takeButton());
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    unmount();
    await act(async () => pending.resolve(photo('late.jpg')));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('allows retrying a failed photo capture', async () => {
    captureReceiptPhoto.mockRejectedValueOnce(new Error('encoding failed'));
    mount();
    await ready();
    fireEvent.click(takeButton());
    expect((await screen.findByRole('alert')).textContent).toContain('Foto konnte nicht aufgenommen werden');
    await ready();
    fireEvent.click(takeButton());
    await screen.findByAltText('Kassenbon Foto');
    expect(completeButton().disabled).toBe(false);
  });

  it('blocks another capture and confirmation during encoding', async () => {
    const pending = deferred();
    captureReceiptPhoto.mockReturnValue(pending.promise);
    mount();
    await ready();
    fireEvent.click(takeButton());
    const busy = screen.getByRole('button', { name: 'Foto wird aufgenommen…' });
    expect(busy.disabled).toBe(true);
    expect(completeButton().disabled).toBe(true);
    fireEvent.click(busy);
    expect(captureReceiptPhoto).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(photo('receipt-1.jpg')));
    expect(completeButton().disabled).toBe(false);
  });
});
