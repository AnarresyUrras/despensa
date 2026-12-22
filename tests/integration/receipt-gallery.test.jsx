import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReceiptCapture } from '../../src/features/receipts/ReceiptCapture.jsx';
import { openReceiptCamera, captureReceiptPhoto, stopReceiptCamera } from '../../src/services/receipts/cameraService.js';
import { inspectReceiptPhoto } from '../../src/services/receipts/photoQuality.js';
import { validateReceiptGalleryPhoto } from '../../src/services/receipts/receiptGallery.js';

vi.mock('../../src/services/receipts/cameraService.js', () => ({
  openReceiptCamera: vi.fn(), captureReceiptPhoto: vi.fn(), stopReceiptCamera: vi.fn()
}));
vi.mock('../../src/services/receipts/photoQuality.js', () => ({ inspectReceiptPhoto: vi.fn() }));
vi.mock('../../src/services/receipts/receiptGallery.js', async importOriginal => ({
  ...await importOriginal(), validateReceiptGalleryPhoto: vi.fn()
}));

const stream = { getTracks: () => [] };
const file = (contents = 'fictional') => new File([contents], 'receipt.png', { type: 'image/png' });
const button = name => screen.getByRole('button', { name });
const choose = chosen => fireEvent.change(screen.getByLabelText('Kassenbon aus Galerie auswählen'), { target: { files: [chosen] } });

function mount() {
  const onComplete = vi.fn();
  const onClose = vi.fn();
  return { ...render(<ReceiptCapture onComplete={onComplete} onClose={onClose}/>), onComplete, onClose };
}

beforeEach(() => {
  vi.resetAllMocks();
  openReceiptCamera.mockResolvedValue(stream);
  inspectReceiptPhoto.mockResolvedValue([]);
  validateReceiptGalleryPhoto.mockImplementation(async chosen => chosen);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1080);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1920);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(chosen => `blob:${chosen.name}`), revokeObjectURL: vi.fn()
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('receipt gallery workflow', () => {
  it('previews and confirms exactly the selected original without a camera capture', async () => {
    const original = file();
    const { onComplete } = mount();
    expect(button('Aus Galerie auswählen').disabled).toBe(false);
    choose(original);
    await screen.findByAltText('Kassenbon Foto');
    expect(document.querySelector('video')).toBeNull();
    expect(stopReceiptCamera).toHaveBeenCalledWith(stream);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Foto aufgenommen' }));
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(button('Foto übernehmen'));
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(original);
    expect(captureReceiptPhoto).not.toHaveBeenCalled();
    expect(stopReceiptCamera).toHaveBeenCalledWith(stream);
  });

  it('allows importing when camera permission is denied', async () => {
    openReceiptCamera.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
    const { onComplete } = mount();
    await screen.findByText(/Kamerazugriff verweigert/);
    const original = file();
    choose(original);
    await screen.findByAltText('Kassenbon Foto');
    fireEvent.click(button('Foto übernehmen'));
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(original);
  });

  it('keeps the previous preview when a replacement is rejected', async () => {
    const original = file();
    const { onComplete } = mount();
    choose(original);
    await screen.findByAltText('Kassenbon Foto');
    validateReceiptGalleryPhoto.mockRejectedValueOnce(Object.assign(new Error('Invalid'), { code: 'FORMAT' }));
    choose(file('invalid'));
    await screen.findByText(/Nur JPEG- und PNG/);
    expect(button('Foto übernehmen').disabled).toBe(false);
    fireEvent.click(button('Foto übernehmen'));
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(original);
  });

  it('replaces a same-name photo and resets its quality warnings', async () => {
    const first = file();
    const second = file('replacement');
    inspectReceiptPhoto.mockResolvedValueOnce(['dark']).mockResolvedValueOnce([]);
    const createUrl = URL.createObjectURL;
    const revokeUrl = URL.revokeObjectURL;
    createUrl.mockReturnValueOnce('blob:first-preview').mockReturnValueOnce('blob:second-preview');
    const { onComplete } = mount();
    await act(async () => { choose(first); });
    await screen.findByText(/möglicherweise zu dunkel/);
    await waitFor(() => {
      expect(createUrl).toHaveBeenCalledWith(first);
      expect(screen.getByAltText('Kassenbon Foto').getAttribute('src')).toBe('blob:first-preview');
    });
    await act(async () => { choose(second); });
    await waitFor(() => {
      expect(inspectReceiptPhoto).toHaveBeenCalledWith(second);
      expect(createUrl).toHaveBeenCalledWith(second);
      expect(screen.getByAltText('Kassenbon Foto').getAttribute('src')).toBe('blob:second-preview');
      expect(revokeUrl).toHaveBeenCalledWith('blob:first-preview');
    });
    expect(screen.queryByText(/möglicherweise zu dunkel/)).toBeNull();
    expect(revokeUrl).not.toHaveBeenCalledWith('blob:second-preview');
    fireEvent.click(button('Foto übernehmen'));
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(second);
  });

  it('blocks confirmation and camera capture while validating a selection', async () => {
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    validateReceiptGalleryPhoto.mockReturnValueOnce(pending);
    const original = file();
    mount();
    choose(original);
    expect(button('Foto übernehmen').disabled).toBe(true);
    expect(button('Foto aufnehmen').disabled).toBe(true);
    expect(button('Aus Galerie auswählen').disabled).toBe(true);
    await act(async () => resolve(original));
    expect(button('Foto übernehmen').disabled).toBe(false);
  });

  it('ignores a validation result after cancellation', async () => {
    let resolve;
    validateReceiptGalleryPhoto.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const { onClose, onComplete, unmount } = mount();
    const original = file();
    choose(original);
    fireEvent.click(button('Abbrechen'));
    unmount();
    await act(async () => resolve(original));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
