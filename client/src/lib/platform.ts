/**
 * Pure Web cross-platform file & external URL utilities for Buyo.
 * Zero desktop/Tauri/Rust IPC baggage; works uniformly across mobile, tablet, and desktop browsers.
 */
import { toSafeDownloadUrl } from '@/lib/htmlText';

export function isAllowedExternalUrl(rawUrl?: string | null): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:')
  );
}

export interface SaveFileResult {
  saved: boolean;
  cancelled: boolean;
  path?: string | null;
  bytes?: number;
}

export interface SaveOrDownloadFileOptions {
  blob?: Blob;
  bytes?: Uint8Array;
  dataUrl?: string;
  url?: string;
  filename: string;
  mimeType?: string;
}

const MIME_TO_EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-powerpoint': 'ppt',
  'text/plain': 'txt',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

export function sanitizeDownloadFilename(raw?: string | null): string {
  const base =
    String(raw || '')
      .split(/[\\/]/)
      .pop()
      ?.trim() || '';
  const cleaned = base
    // oxlint-disable-next-line no-control-regex -- intentionally strips ASCII control chars from untrusted filenames
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'buyo-file';
  }
  return cleaned;
}

export function ensureFilenameExtension(filename: string, mimeType?: string | null): string {
  const safe = sanitizeDownloadFilename(filename);
  const hasExt = /\.[a-z0-9]{1,16}$/i.test(safe);
  if (hasExt) return safe;
  const normalizedMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const inferredExt = MIME_TO_EXTENSION[normalizedMime];
  return inferredExt ? `${safe}.${inferredExt}` : safe;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    let binary = '';
    for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
      const slice = bytes.subarray(offset, offset + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }
  const BufferCtor = (
    globalThis as unknown as { Buffer?: { from: (b: Uint8Array) => { toString: (enc: string) => string } } }
  ).Buffer;
  if (BufferCtor) {
    return BufferCtor.from(bytes).toString('base64');
  }
  throw new Error('Base64 encoder is not available in this environment.');
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const marker = ';base64,';
        const idx = result.indexOf(marker);
        resolve(idx >= 0 ? result.slice(idx + marker.length) : '');
      };
      reader.onerror = () => reject(reader.error || new Error('Không thể đọc dữ liệu tệp để tải xuống.'));
      reader.readAsDataURL(blob);
    });
  }
  const buffer = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

/**
 * Unified cross-platform browser file download helper.
 * Triggers standard `<a download>` flow cleanly and revokes object URLs after handoff.
 */
export async function saveOrDownloadFile(
  options: SaveOrDownloadFileOptions
): Promise<SaveFileResult> {
  const safeName = sanitizeDownloadFilename(options.filename);

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { saved: false, cancelled: false };
  }

  let href = options.dataUrl || options.url || '';
  let shouldRevoke = false;

  if (!href) {
    let blob = options.blob;
    if (!blob && options.bytes) {
      const copy = new Uint8Array(options.bytes.byteLength);
      copy.set(options.bytes);
      blob = new Blob([copy.buffer], {
        type: options.mimeType || 'application/octet-stream',
      });
    }
    if (!blob) {
      throw new Error('Không có dữ liệu tệp để tải xuống.');
    }
    href = URL.createObjectURL(blob);
    shouldRevoke = true;
  }

  const safeHref = toSafeDownloadUrl(href);
  if (!safeHref) {
    if (shouldRevoke) {
      try {
        URL.revokeObjectURL(href);
      } catch {}
    }
    throw new Error('Đường dẫn tệp tải xuống không hợp lệ hoặc không an toàn.');
  }

  const anchor = document.createElement('a');
  anchor.href = safeHref;
  anchor.download = safeName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    if (document.body.contains(anchor)) {
      document.body.removeChild(anchor);
    }
    if (shouldRevoke) {
      try {
        URL.revokeObjectURL(href);
      } catch {}
    }
  }, 1000);

  return { saved: true, cancelled: false };
}

/**
 * Opens a locally stored Blob file (e.g. PO PDF/Excel) in a new browser tab cleanly
 * and automatically revokes its object URL after handoff.
 */
export async function openOrDownloadBlobFile(
  blob: Blob,
  filename: string,
  mimeType?: string
): Promise<SaveFileResult> {
  ensureFilenameExtension(filename, mimeType || blob.type);

  if (typeof window === 'undefined') {
    return { saved: false, cancelled: false };
  }

  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 60_000);
  return { saved: true, cancelled: false };
}
