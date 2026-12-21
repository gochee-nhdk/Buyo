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
