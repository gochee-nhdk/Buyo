/**
 * Zero-dependency platform bridge between Web (Vercel) and Desktop (Tauri 2 Windows).
 * Keeps client/package.json free of desktop-only runtime packages and adds 0 KB bloat to Web.
 */

interface TauriInternalsLike {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternalsLike;
  }
}

export function isTauriOrigin(origin?: string | null): boolean {
  const normalized = String(origin || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized.startsWith('tauri://') ||
    normalized.startsWith('http://tauri.localhost') ||
    normalized.startsWith('https://tauri.localhost')
  );
}

export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.__TAURI_INTERNALS__?.invoke === 'function') {
    return true;
  }
  return isTauriOrigin(window.location?.origin);
}

export async function invokeTauri<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const invoke = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__?.invoke : undefined;
  if (typeof invoke !== 'function') {
    throw new Error('Tauri runtime is not available in this environment.');
  }
  return invoke<T>(cmd, args);
}

export interface DesktopBackupWriteResult {
  success: boolean;
  path: string;
  bytes: number;
}

export async function desktopPickBackupFolder(): Promise<string | null> {
  return invokeTauri<string | null>('pick_backup_folder');
}

export async function desktopWriteBackupFile(
  folderPath: string,
  filename: string,
  content: string
): Promise<DesktopBackupWriteResult> {
  return invokeTauri<DesktopBackupWriteResult>('write_backup_file', {
    folderPath,
    filename,
    content,
  });
}

export async function desktopVerifySmtp<T = { success?: boolean; smtpPort?: number; message?: string }>(
  payload: Record<string, unknown>
): Promise<T> {
  return invokeTauri<T>('verify_smtp', { payload });
}

export async function desktopSendReminderEmail<T = { success?: boolean; message?: string }>(
  payload: Record<string, unknown>
): Promise<T> {
  return invokeTauri<T>('send_reminder_email', { payload });
}

export async function desktopSendNotification(title: string, body: string): Promise<boolean> {
  try {
    return await invokeTauri<boolean>('send_native_notification', { title, body });
  } catch {
    return false;
  }
}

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

export async function desktopOpenExternalUrl(url: string): Promise<boolean> {
  const trimmed = String(url || '').trim();
  if (!isAllowedExternalUrl(trimmed)) return false;
  try {
    return await invokeTauri<boolean>('open_external_url', { url: trimmed });
  } catch {
    return false;
  }
}

export interface DesktopSaveFileResult {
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
  const base = String(raw || '')
    .split(/[\\/]/)
    .pop()
    ?.trim() || '';
  const cleaned = base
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
  // Fallback for Node test environments
  const BufferCtor = (globalThis as unknown as { Buffer?: { from: (b: Uint8Array) => { toString: (enc: string) => string } } }).Buffer;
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

async function resolveDownloadBase64(options: SaveOrDownloadFileOptions): Promise<string> {
  if (options.dataUrl) {
    const marker = ';base64,';
    const idx = options.dataUrl.indexOf(marker);
    if (idx >= 0) {
      return options.dataUrl.slice(idx + marker.length);
    }
    const res = await fetch(options.dataUrl);
    return blobToBase64(await res.blob());
  }
  if (options.blob) {
    return blobToBase64(options.blob);
  }
  if (options.bytes) {
    return bytesToBase64(options.bytes);
  }
  if (options.url) {
    const res = await fetch(options.url);
    return blobToBase64(await res.blob());
  }
  throw new Error('Không có dữ liệu tệp để tải xuống.');
}

/**
 * Unified cross-platform file download helper.
 * - Tauri 2 Windows Desktop: opens native Windows Save As dialog (defaulting to Downloads)
 *   and writes atomically via Rust `save_downloaded_file` (never blocked by WebView2).
 * - Web (Vercel): triggers standard `<a download>` flow cleanly.
 */
export async function saveOrDownloadFile(
  options: SaveOrDownloadFileOptions
): Promise<DesktopSaveFileResult> {
  const safeName = sanitizeDownloadFilename(options.filename);

  if (isTauriDesktop()) {
    const contentBase64 = await resolveDownloadBase64(options);
    return invokeTauri<DesktopSaveFileResult>('save_downloaded_file', {
      filename: safeName,
      contentBase64,
    });
  }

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

  const anchor = document.createElement('a');
  anchor.href = href;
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
      } catch (_) {}
    }
  }, 1000);

  return { saved: true, cancelled: false };
}

/**
 * Opens a locally stored Blob file (e.g. PO PDF/Excel) cleanly across Web and Desktop.
 * - Tauri 2 Windows Desktop: writes to a temp preview file and opens in default OS app
 *   (Excel / PDF viewer / Photos) via Rust `open_local_blob_file`.
 * - Web: opens an object URL in a new browser tab.
 */
export async function openOrDownloadBlobFile(
  blob: Blob,
  filename: string,
  mimeType?: string
): Promise<DesktopSaveFileResult> {
  const safeName = ensureFilenameExtension(filename, mimeType || blob.type);

  if (isTauriDesktop()) {
    const contentBase64 = await blobToBase64(blob);
    return invokeTauri<DesktopSaveFileResult>('open_local_blob_file', {
      filename: safeName,
      contentBase64,
    });
  }

  if (typeof window === 'undefined') {
    return { saved: false, cancelled: false };
  }

  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }, 60_000);
  return { saved: true, cancelled: false };
}

/**
 * Installs a single global bridge on Tauri 2 Windows Desktop so every
 * <a href="https://...">, <a href="tel:...">, <a href="mailto:...">,
 * <a download href="blob:/data:...">, and window.open(...) works natively.
 * No-op on Web/Vercel.
 */
export function installDesktopExternalLinkBridge(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !isTauriDesktop()) {
    return () => {};
  }

  const shouldInterceptExternal = (rawHref: string): boolean => {
    const trimmed = rawHref.trim();
    if (!isAllowedExternalUrl(trimmed)) return false;
    // Keep same-origin Tauri internal navigations inside the app window
    if (isTauriOrigin(trimmed)) return false;
    return true;
  };

  const handleDocumentClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;

    const rawHref = anchor.getAttribute('href') || '';
    if (anchor.hasAttribute('download')) {
      const lowerHref = rawHref.trim().toLowerCase();
      if (lowerHref.startsWith('blob:') || lowerHref.startsWith('data:')) {
        event.preventDefault();
        const filename = anchor.getAttribute('download') || 'buyo-file';
        void saveOrDownloadFile({
          ...(lowerHref.startsWith('data:') ? { dataUrl: rawHref } : { url: rawHref }),
          filename,
        });
      }
      return;
    }

    if (!shouldInterceptExternal(rawHref)) return;

    event.preventDefault();
    void desktopOpenExternalUrl(rawHref);
  };

  const originalOpen = window.open.bind(window);
  window.open = ((
    url?: string | URL,
    target?: string,
    features?: string
  ): Window | null => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.toString() : '';
    if (href && shouldInterceptExternal(href)) {
      void desktopOpenExternalUrl(href);
      return null;
    }
    return originalOpen(url, target, features);
  }) as typeof window.open;

  // Use bubble phase (false) so component handlers (e.g. QuickNote entity popups)
  // can run first and call event.preventDefault() without being swallowed.
  document.addEventListener('click', handleDocumentClick, false);

  return () => {
    document.removeEventListener('click', handleDocumentClick, false);
    window.open = originalOpen;
  };
}
