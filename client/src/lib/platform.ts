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

/**
 * Installs a single global bridge on Tauri 2 Windows Desktop so every
 * <a href="https://...">, <a href="tel:...">, <a href="mailto:...">, and
 * window.open(...) opens natively in the user's default OS browser or app.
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
    if (anchor.hasAttribute('download')) return;

    const rawHref = anchor.getAttribute('href') || '';
    if (!shouldInterceptExternal(rawHref)) return;

    event.preventDefault();
    event.stopPropagation();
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

  document.addEventListener('click', handleDocumentClick, true);

  return () => {
    document.removeEventListener('click', handleDocumentClick, true);
    window.open = originalOpen;
  };
}
