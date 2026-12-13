import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { describe, it } from 'vitest';
import { validateReceiptGalleryPhoto } from '../../src/services/receipts/receiptGallery.js';

const jpeg = () => new File([Uint8Array.of(255, 216, 255, 224)], 'receipt.jpg', { type: 'image/jpeg' });
const png = () => new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], 'receipt.png', { type: 'image/png' });
const decode = async () => ({ width: 1200, height: 2400 });
const validate = file => validateReceiptGalleryPhoto(file, { decode });
const rejectsWith = (file, code, options = { decode }) =>
  assert.rejects(() => validateReceiptGalleryPhoto(file, options), { code });

describe('receipt gallery input', () => {
  it('preserves the original JPEG file identity and bytes', async () => {
    const file = jpeg();
    const result = await validate(file);
    assert.equal(result, file);
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), Uint8Array.of(255, 216, 255, 224));
  });

  it('preserves the original PNG file', async () => {
    const file = png();
    assert.equal(await validate(file), file);
  });

  it('rejects unsupported MIME types before decoding', async () => {
    await rejectsWith(new File(['gif'], 'receipt.gif', { type: 'image/gif' }), 'FORMAT', {
      decode: () => assert.fail('Unexpected decode')
    });
  });

  it('rejects empty images', async () => {
    await rejectsWith(new File([], 'receipt.jpg', { type: 'image/jpeg' }), 'SIZE');
  });

  it('rejects an oversized file before reading or decoding it', async () => {
    await rejectsWith({ type: 'image/jpeg', size: 48 * 1024 * 1024 + 1 }, 'SIZE', {
      decode: () => assert.fail('Unexpected decode')
    });
  });

  it('rejects mismatched image signatures', async () => {
    const file = new File([await png().arrayBuffer()], 'receipt.jpg', { type: 'image/jpeg' });
    await rejectsWith(file, 'FORMAT');
  });

  it('rejects unreadable image data', async () => {
    await rejectsWith(jpeg(), 'DECODE', { decode: async () => { throw new Error('Invalid image'); } });
  });

  it('rejects decoded images above the 24 MP limit', async () => {
    await rejectsWith(jpeg(), 'DIMENSIONS', { decode: async () => ({ width: 6001, height: 4000 }) });
  });

  it('accepts images exactly at the pixel limit', async () => {
    const file = jpeg();
    assert.equal(await validateReceiptGalleryPhoto(file, { decode: async () => ({ width: 6000, height: 4000 }) }), file);
  });

  it('rejects invalid decoded dimensions', async () => {
    await rejectsWith(jpeg(), 'DIMENSIONS', { decode: async () => ({ width: 0, height: 100 }) });
  });
});
