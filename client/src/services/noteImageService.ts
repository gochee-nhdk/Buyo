/**
 * Service to handle Image compression, Screen Capture, and Clipboard operations for Notes
 */
import { saveOrDownloadFile } from '../lib/platform';
import { toSafeMediaUrl } from '../lib/htmlText';

export interface ProcessedImage {
  dataUrl: string;
  name: string;
  size: number;
}

/**
 * Format bytes to readable string (e.g. 150 KB, 1.2 MB)
 */
export const formatFileSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * Convert File or Blob to permanent base64 data URL using FileReader
 * Guarantees zero temporary blob: URLs are persisted in notes
 */
export const fileToDataUrl = (file: File | Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Không thể đọc dữ liệu hình ảnh dạng Base64'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Lỗi FileReader khi đọc file'));
    reader.readAsDataURL(file);
  });
};

export const NOTE_PREVIEW_LONG_EDGE = 1280;
export const NOTE_PREVIEW_SHORT_EDGE = 720;
const ORIGINAL_PASSTHROUGH_MAX_BYTES = 1_500_000; // Small, already-HD originals need no duplicate Blob

/**
 * Estimate decoded byte size from a base64 data URL accurately regardless of MIME header length.
 */
const estimateDataUrlBytes = (dataUrl: string, fallbackBytes: number): number => {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return fallbackBytes;
  const base64Len = dataUrl.length - (commaIdx + 1);
  const estimated = Math.round(base64Len * 0.75);
  return estimated > 0 ? estimated : fallbackBytes;
};

/**
 * Encode a canvas at FullHD+ sharpness: prefers high-quality WebP (crisp UI text without JPEG 4:2:0 chroma blur)
 * and falls back cleanly to near-lossless JPEG if WebP encoding is unsupported.
 */
const encodeCanvasHD = (
  canvas: HTMLCanvasElement,
  quality = 0.96
): { dataUrl: string; ext: 'webp' | 'jpg' } => {
  try {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) {
      return { dataUrl: webp, ext: 'webp' };
    }
  } catch {
    // Fall through to JPEG
  }
  return {
    dataUrl: canvas.toDataURL('image/jpeg', Math.min(0.97, quality + 0.01)),
    ext: 'jpg',
  };
};

/** Determine safe passthrough MIME from actual signature, not extension or claimed MIME. */
export function sniffSafeRasterMime(bytes: Uint8Array): string | null {
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.slice(offset, offset + length));
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 3) === 'PNG' && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(0, 2) === 'BM') return 'image/bmp';
  if (ascii(4, 4) === 'ftyp' && (ascii(8, 4) === 'avif' || ascii(8, 4) === 'avis')) return 'image/avif';
  return null;
}

export class InlineImageUnsupportedError extends Error {
  constructor() {
    super('Không thể xem ảnh an toàn trong trình duyệt. Hãy đính kèm tệp gốc để tải về.');
    this.name = 'InlineImageUnsupportedError';
  }
}

/**
 * Decode before admitting an image. Browser-specific formats can be safely
 * rasterized when a decoder exists, but must never be stored as invalid
 * inline data URLs. SVG/XML originals are not decoded or rendered inline.
 */
export const compressImageFile = async (
  file: File | Blob,
  maxWidth?: number,
  maxHeight?: number,
  quality = 0.90
): Promise<{ dataUrl: string; size: number; originalPreserved: boolean }> => {
  if (!file.size) throw new InlineImageUnsupportedError();
  const header = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const signature = sniffSafeRasterMime(header);
  const name = 'name' in file ? String(file.name) : '';
  const headerText = new TextDecoder().decode(header);
  if (/svg|xml/i.test(file.type) || /\.svgz?$/i.test(name) || /^\s*(?:<\?xml|<svg[\s>]|<!doctype\s+svg)/i.test(headerText.replace(/^\uFEFF/, ''))) {
    throw new InlineImageUnsupportedError();
  }

  // A known raster signature allows an exact-byte passthrough only after
  // successful decoding; a MIME mismatch must not produce a broken src.
  const source = signature && file.type !== signature ? new Blob([file], { type: signature }) : file;
  const processDecoded = async (image: CanvasImageSource, width: number, height: number) => {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new InlineImageUnsupportedError();
    const targetWidth = maxWidth ?? (width >= height ? NOTE_PREVIEW_LONG_EDGE : NOTE_PREVIEW_SHORT_EDGE);
    const targetHeight = maxHeight ?? (width >= height ? NOTE_PREVIEW_SHORT_EDGE : NOTE_PREVIEW_LONG_EDGE);
    if (signature && width <= targetWidth && height <= targetHeight && source.size <= ORIGINAL_PASSTHROUGH_MAX_BYTES) {
      return { dataUrl: await fileToDataUrl(source), size: source.size, originalPreserved: true };
    }
    if (width > targetWidth || height > targetHeight) {
      const scale = Math.min(targetWidth / width, targetHeight / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new InlineImageUnsupportedError();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, width, height);
      // Async encoding avoids blocking the main thread with a synchronous
      // full-resolution base64 encode. WebP preserves alpha; browsers without
      // its encoder return PNG rather than silently dropping transparency.
      const preview = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (!preview?.size || !/^image\/(?:png|webp|jpeg)$/.test(preview.type)) throw new InlineImageUnsupportedError();
      return { dataUrl: await fileToDataUrl(preview), size: preview.size, originalPreserved: false };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  // Native decoder first; both it and the Image fallback must succeed.
  if (typeof window !== 'undefined' && 'createImageBitmap' in window) {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(source);
      return await processDecoded(bitmap, bitmap.width, bitmap.height);
    } catch {
      // Browser DOM decoder may support additional safe raster formats.
    } finally {
      bitmap?.close();
    }
  }

  const objectUrl = URL.createObjectURL(source);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new InlineImageUnsupportedError());
      image.src = objectUrl;
    });
    return await processDecoded(image, image.naturalWidth || image.width, image.naturalHeight || image.height);
  } catch {
    throw new InlineImageUnsupportedError();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

interface CaptureControllerLike {
  setFocusBehavior?: (behavior: 'focus-captured-surface' | 'no-focus-change') => void;
}

/**
 * Requests a display capture stream while instructing Chromium/Edge NOT to switch OS/browser focus
 * away from Buyo when the user selects a browser tab or application window.
 */
async function requestDisplayStreamKeepingFocus(): Promise<MediaStream> {
  let controller: CaptureControllerLike | null = null;
  if (typeof window !== 'undefined' && 'CaptureController' in window) {
    try {
      const Ctor = (window as unknown as { CaptureController: new () => CaptureControllerLike }).CaptureController;
      controller = new Ctor();
      controller.setFocusBehavior?.('no-focus-change');
    } catch {
      controller = null;
    }
  }

  const displayOptions: DisplayMediaStreamOptions & {
    controller?: CaptureControllerLike;
    surfaceSwitching?: 'include' | 'exclude';
    selfBrowserSurface?: 'include' | 'exclude';
  } = {
    video: {
      displaySurface: 'monitor',
    },
    audio: false,
    ...(controller ? { controller } : {}),
    surfaceSwitching: 'exclude',
    selfBrowserSurface: 'include',
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
  } catch (err: any) {
    // Fallback for browsers rejecting experimental controller/surfaceSwitching options with TypeError
    if (err?.name === 'TypeError' && controller) {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor' },
        audio: false,
      });
    } else {
      throw err;
    }
  }

  // Re-assert no-focus-change immediately upon resolution for browser tabs / windows
  if (controller?.setFocusBehavior) {
    try {
      const track = stream.getVideoTracks()[0];
      const surface = (track?.getSettings?.() as { displaySurface?: string } | undefined)?.displaySurface;
      if (surface === 'browser' || surface === 'window') {
        controller.setFocusBehavior('no-focus-change');
      }
    } catch {
      // Ignore InvalidStateError (e.g. monitor surface or already finalized)
    }
  }

  return stream;
}

async function waitForVideoFrameReady(video: HTMLVideoElement): Promise<void> {
  if (video.readyState < 2) {
    await new Promise<void>((resolve) => {
      let settled = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (settled) return;
        settled = true;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        video.removeEventListener('loadeddata', done);
        resolve();
      };
      video.addEventListener('loadeddata', done, { once: true });
      fallbackTimer = setTimeout(done, 250);
    });
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 160)));
}

/**
 * Capture current screen / window / tab using standard Web Screen Capture API
 */
export const captureScreenViaMedia = async (): Promise<ProcessedImage | null> => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Trình duyệt của bạn chưa hỗ trợ tính năng chụp màn hình trực tiếp.');
  }

  let stream: MediaStream | null = null;
  try {
    stream = await requestDisplayStreamKeepingFocus();

    const track = stream.getVideoTracks()[0];
    if (!track) {
      throw new Error('Không nhận được luồng hình ảnh từ màn hình.');
    }

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await waitForVideoFrameReady(video);

    const width = video.videoWidth || 1920;
    const height = video.videoHeight || 1080;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    let dataUrl = '';
    let ext: 'webp' | 'jpg' = 'jpg';
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Không thể khởi tạo canvas đồ họa');
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(video, 0, 0, width, height);

      track.stop();
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      stream = null;
      try {
        window.focus();
      } catch {
        // Ignore focus restriction
      }

      const encoded = encodeCanvasHD(canvas, 0.95);
      dataUrl = encoded.dataUrl;
      ext = encoded.ext;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
    const estimatedSize = estimateDataUrlBytes(dataUrl, width * height);

    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`;
    const name = `Screenshot_${timeStr}.${ext}`;

    return {
      dataUrl,
      name,
      size: estimatedSize,
    };
  } catch (err: any) {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }

    if (err.name === 'NotAllowedError' || err.message?.includes('Permission denied')) {
      return null;
    }
    throw err;
  }
};

/**
 * Capture raw screen frame as high-res dataUrl for Snipping Tool interactive cropping
 */
export const captureScreenSnapshot = async (): Promise<string | null> => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Trình duyệt của bạn chưa hỗ trợ tính năng chụp màn hình trực tiếp.');
  }

  let stream: MediaStream | null = null;
  try {
    stream = await requestDisplayStreamKeepingFocus();

    const track = stream.getVideoTracks()[0];
    if (!track) {
      throw new Error('Không nhận được luồng hình ảnh từ màn hình.');
    }

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await waitForVideoFrameReady(video);

    const width = video.videoWidth || 1920;
    const height = video.videoHeight || 1080;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Không thể khởi tạo canvas đồ họa');

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(video, 0, 0, width, height);

      track.stop();
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      stream = null;
      try {
        window.focus();
      } catch {
        // Ignore focus restriction
      }

      return encodeCanvasHD(canvas, 0.95).dataUrl;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch (err: any) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (err.name === 'NotAllowedError' || err.message?.includes('Permission denied')) {
      return null;
    }
    throw err;
  }
};

/**
 * Trigger download of image to local disk across Web and Tauri Desktop
 */
export const downloadImage = async (dataUrl: string, filename = 'note-image.jpg'): Promise<boolean> => {
  const safeUrl = toSafeMediaUrl(dataUrl);
  if (!safeUrl) throw new Error('Dữ liệu ảnh không hợp lệ hoặc không an toàn.');
  if (safeUrl.startsWith('data:')) {
    // Use the same Blob download path as document attachments; some browsers
    // do not reliably hand off downloads from a data: URL.
    const comma = safeUrl.indexOf(',');
    const mimeType = safeUrl.slice(5, comma).split(';')[0];
    const binary = atob(safeUrl.slice(comma + 1));
    if (!binary.length) throw new Error('Ảnh không có dữ liệu để tải.');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const result = await saveOrDownloadFile({ blob: new Blob([bytes], { type: mimeType }), filename });
    return result.saved;
  }
  return (await saveOrDownloadFile({ url: safeUrl, filename })).saved;
};

/**
 * Copy image directly to system clipboard
 */
export const copyImageToClipboard = async (dataUrl: string): Promise<boolean> => {
  try {
    if (!navigator.clipboard || !window.ClipboardItem) return false;

    // Convert dataUrl to blob
    const res = await fetch(dataUrl);
    const blob = await res.blob();

    // ClipboardItem usually requires image/png
    let targetBlob = blob;
    if (blob.type !== 'image/png') {
      const img = new Image();
      targetBlob = await new Promise<Blob>((resolve, reject) => {
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            canvas.width = 0;
            canvas.height = 0;
            return reject();
          }
          ctx.drawImage(img, 0, 0);
          canvas.toBlob((b) => {
            canvas.width = 0;
            canvas.height = 0;
            if (b) resolve(b);
            else reject();
          }, 'image/png');
        };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }

    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': targetBlob,
      }),
    ]);
    return true;
  } catch (err) {
    console.warn('Could not copy image to clipboard:', err);
    return false;
  }
};
