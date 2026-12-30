import assert from 'node:assert/strict';
import { compressImageFile, InlineImageUnsupportedError, sniffSafeRasterMime } from './noteImageService';

async function main() {
  assert.equal(sniffSafeRasterMime(new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
  assert.equal(sniffSafeRasterMime(new Uint8Array([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(sniffSafeRasterMime(new TextEncoder().encode('GIF89a')), 'image/gif');
  assert.equal(sniffSafeRasterMime(new TextEncoder().encode('RIFF\0\0\0\0WEBP')), 'image/webp');
  assert.equal(sniffSafeRasterMime(new TextEncoder().encode('<svg/>')), null);
  await assert.rejects(compressImageFile(new File(['<svg onload="alert(1)"/>'], 'sample.svg', { type: 'image/svg+xml' })), InlineImageUnsupportedError);
  await assert.rejects(compressImageFile(new File(['<?xml version="1.0"?><svg/>'], 'fake.png', { type: 'image/png' })), InlineImageUnsupportedError);
  await assert.rejects(compressImageFile(new File([], 'empty.jpg', { type: 'image/jpeg' })), InlineImageUnsupportedError);

  // Simulate actual decoder rejection, and verify there is no raw unreadable
  // FileReader fallback persisted as an inline image.
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  let attempted = 0;
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { createImageBitmap: true } });
    Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => { attempted++; throw new Error('decode failed'); } });
    Object.defineProperty(globalThis, 'Image', { configurable: true, value: class {
      onerror?: () => void;
      set src(_src: string) { attempted++; queueMicrotask(() => this.onerror?.()); }
    } });
    const corrupt = new File([new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10, 0x00])], 'broken.png', { type: 'image/png' });
    await assert.rejects(compressImageFile(corrupt), InlineImageUnsupportedError);
    assert.equal(attempted, 2, 'Both decoders reject; no invalid inline bytes returned');
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (originalImage) Object.defineProperty(globalThis, 'Image', originalImage); else Reflect.deleteProperty(globalThis, 'Image');
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap); else Reflect.deleteProperty(globalThis, 'createImageBitmap');
  }
  console.log('[PASS] Raster MIME signatures and corrupt/active image rejection');
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
