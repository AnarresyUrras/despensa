import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReceiptCapture } from '../../src/features/receipts/ReceiptCapture.jsx';
import { openReceiptCamera, captureReceiptPhoto } from '../../src/services/receipts/cameraService.js';
import { inspectReceiptPhoto } from '../../src/services/receipts/photoQuality.js';

vi.mock('../../src/services/receipts/cameraService.js', () => ({
  openReceiptCamera: vi.fn(), captureReceiptPhoto: vi.fn(), stopReceiptCamera: vi.fn()
}));
vi.mock('../../src/services/receipts/photoQuality.js', () => ({ inspectReceiptPhoto: vi.fn() }));

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const confirm = () => screen.getByRole('button', { name: 'Foto übernehmen' });
const first = new File(['fictional'], 'receipt-1.jpg', { type: 'image/jpeg' });
const second = new File(['fictional'], 'receipt-2.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  vi.resetAllMocks();
  openReceiptCamera.mockResolvedValue({ getTracks: () => [] });
  captureReceiptPhoto.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  inspectReceiptPhoto.mockResolvedValue([]);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1080);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1920);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(file => `blob:${file.name}`), revokeObjectURL: vi.fn()
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  const onComplete = vi.fn();
  render(<ReceiptCapture onClose={vi.fn()} onComplete={onComplete}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Foto aufnehmen' }).disabled).toBe(false));
  return onComplete;
}

describe('receipt capture quality hints', () => {
  it('displays framing guidance and leaves the original photo confirmable after a warning', async () => {
    inspectReceiptPhoto.mockResolvedValue(['dark']);
    const onComplete = await open();
    expect(screen.getByText(/Kassenbon möglichst formatfüllend/)).toBeTruthy();
    await act(async () => { click('Foto aufnehmen'); });
    expect(await screen.findByText('Das Foto ist möglicherweise zu dunkel.')).toBeTruthy();
    expect(inspectReceiptPhoto).toHaveBeenCalledWith(first);
    expect(confirm().disabled).toBe(false);
    click('Foto übernehmen');
    expect(onComplete).toHaveBeenCalledWith(first);
  });

  it('ignores a quality result that arrives after replacing the photo', async () => {
    let resolveFirst;
    inspectReceiptPhoto.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
    await open();
    await act(async () => { click('Foto aufnehmen'); });
    await waitFor(() => expect(inspectReceiptPhoto).toHaveBeenCalledWith(first));
    click('Foto wiederholen');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ersatzfoto aufnehmen' }).disabled).toBe(false));
    await act(async () => { click('Ersatzfoto aufnehmen'); });
    await waitFor(() => expect(inspectReceiptPhoto).toHaveBeenCalledWith(second));
    await act(async () => { resolveFirst(['dark']); });
    expect(screen.queryByText('Das Foto ist möglicherweise zu dunkel.')).toBeNull();
    expect(confirm().disabled).toBe(false);
  });
});
