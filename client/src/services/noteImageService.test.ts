import assert from 'node:assert/strict';
import { compressImageFile, downloadImage, InlineImageUnsupportedError, sniffSafeRasterMime } from './noteImageService';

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
  // Validate the actual Blob download handoff with byte-for-byte preservation.
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const anchor = { href: '', download: '', style: { display: '' }, click: () => { clicked = true; } };
  let clicked = false;
  let cleanup: (() => void) | undefined;
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      location: { origin: 'https://buyo-studio.vercel.app' },
      setTimeout: (callback: () => void) => { cleanup = callback; return 1; },
    } });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
      createElement: () => anchor,
      body: { appendChild: () => {}, contains: () => true, removeChild: () => {} },
    } });
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=';
    assert.equal(await downloadImage(`data:image/png;base64,${png}`, 'qa.png'), true);
    assert.equal(clicked, true);
    assert.equal(anchor.download, 'qa.png');
    assert.match(anchor.href, /^blob:/);
    const response = await fetch(anchor.href);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(png, 'base64'));
    cleanup?.();
    cleanup = undefined;
    clicked = false;
    await assert.rejects(downloadImage('data:image/svg+xml;base64,PHN2Zy8+', 'unsafe.svg'));
    assert.equal(clicked, false, 'unsafe image data must not start a download');
  } finally {
    cleanup?.();
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else Reflect.deleteProperty(globalThis, 'document');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
  }
  console.log('[PASS] Raster MIME signatures, corrupt/active image rejection and exact Blob download handoff');
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
