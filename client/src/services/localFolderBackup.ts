/**
 * Local Folder Auto-Backup (File System Access API - 0đ)
 * Mirrors workspace backups to a user-selected local folder (or Google Drive / OneDrive Desktop folder)
 * so clearing browser site data never causes total data loss.
 *
 * Security rule: Auto-mirrored files ALWAYS strip plaintext account passwords, locked note passwords,
 * locked note bodies, and API/SMTP secrets before writing unencrypted JSON to disk.
 */

import { BUYO_BACKUP_APP_NAME, FM_BACKUP_VERSION } from '@/types/workspace';
import { BUYO_DB_NAMES, ensureBuyoStorageMigrated, resolveLocalBackupHandleDbName } from './storage/dbMigration';
import { logRecoveredError } from '@/lib/logger';
import { LOCKED_NOTE_BACKUP_PLACEHOLDER } from '@/lib/backupConstants';
const HANDLE_STORE = 'handles';
const HANDLE_KEY = 'primary';
const LATEST_BACKUP_FILENAME = 'Buyo_AutoBackup_Latest.buyobackup';
const META_STORAGE_KEY = 'fm_local_folder_backup_meta';

interface FileSystemWritableLike {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

interface DirectoryHandleLike {
  name: string;
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{
    createWritable: () => Promise<FileSystemWritableLike>;
  }>;
}

export interface LocalFolderBackupStatus {
  supported: boolean;
  connected: boolean;
  folderName: string | null;
  permission: 'granted' | 'prompt' | 'denied' | 'none';
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandleLike>;
}

export function isLocalFolderBackupSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function'
  );
}

async function openHandleDb(): Promise<IDBDatabase> {
  await ensureBuyoStorageMigrated().catch(() => undefined);
  const handleDbName = resolveLocalBackupHandleDbName();
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | null = null;
    const clearBlockedTimer = () => {
      if (blockedTimer !== null) {
        clearTimeout(blockedTimer);
        blockedTimer = null;
      }
    };
    const req = indexedDB.open(handleDbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => {
      clearBlockedTimer();
      const db = req.result;
      if (settled) {
        try {
          db.close();
        } catch (err) { logRecoveredError('localFolderBackup', err); }
        return;
      }
      db.onversionchange = () => {
        try {
          db.close();
        } catch (err) { logRecoveredError('localFolderBackup', err); }
      };
      settled = true;
      resolve(db);
    };
    req.onblocked = () => {
      console.warn('[LocalFolderBackup] Handle DB open blocked by another tab.');
      if (blockedTimer === null && !settled) {
        blockedTimer = setTimeout(() => {
          blockedTimer = null;
          if (settled) return;
          settled = true;
          reject(new Error('Handle database blocked by another tab'));
        }, 5000);
      }
    };
    req.onerror = () => {
      clearBlockedTimer();
      if (settled) return;
      settled = true;
      reject(req.error);
    };
  });
}

async function handleTx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openHandleDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, mode);
      const req = run(tx.objectStore(HANDLE_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Handle transaction aborted'));
    });
  } finally {
    db.close();
  }
}

async function getStoredHandle(): Promise<DirectoryHandleLike | null> {
  try {
    const handle = await handleTx<DirectoryHandleLike | undefined>('readonly', (s) => s.get(HANDLE_KEY));
    return handle || null;
  } catch {
    return null;
  }
}

function readMeta(): { lastSyncedAt: string | null; lastError: string | null } {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(META_STORAGE_KEY) : null;
    if (!raw) return { lastSyncedAt: null, lastError: null };
    const parsed = JSON.parse(raw);
    return {
      lastSyncedAt: typeof parsed?.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      lastError: typeof parsed?.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return { lastSyncedAt: null, lastError: null };
  }
}

function writeMeta(meta: { lastSyncedAt: string | null; lastError: string | null }): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
    }
  } catch (err) { logRecoveredError('localFolderBackup', err); }
}

/**
 * Scrubs ALL plaintext secrets (account passwords, locked note passwords, locked note bodies,
 * API/SMTP secrets, and reminder email) and updates manifest password counts before writing
 * any unencrypted automated backup to disk (SEC-07 / BKP-08).
 */
export function scrubSensitivePasswordsFromPayload(payloadStr: string): string {
  const parsed = JSON.parse(payloadStr);
  if (Array.isArray(parsed?.accounts)) {
    parsed.accounts = parsed.accounts.map((acc: Record<string, unknown>) => ({
      ...acc,
      password: '',
    }));
  }
  if (Array.isArray(parsed?.notes)) {
    parsed.notes = parsed.notes.map((note: Record<string, unknown>) => {
      const isLocked = Boolean(note?.isLocked);
      if (!isLocked) {
        return { ...note, password: '' };
      }
      return {
        ...note,
        password: '',
        content: `<p>${LOCKED_NOTE_BACKUP_PLACEHOLDER}</p>`,
        // Historical mixed notes can contain task text even outside checklist mode.
        checklistContent: '',
        taskReminders: [],
        tags: [],
        reminderAt: null,
        reminderEmail: null,
        reminderNotifyDesktop: false,
        reminderNotifyEmail: false,
        reminderCompleted: false,
        emailProvider: undefined,
        images: [],
      };
    });
  }
  if (parsed && typeof parsed === 'object') {
    if ('secrets' in parsed) {
      delete parsed.secrets;
    }
    if (parsed.settings && typeof parsed.settings === 'object' && 'preferredEmail' in parsed.settings) {
      delete parsed.settings.preferredEmail;
    }
    if (parsed.manifest && typeof parsed.manifest === 'object') {
      if (parsed.manifest.accounts && typeof parsed.manifest.accounts === 'object') {
        parsed.manifest.accounts.withPasswords = 0;
      }
      // Keep the summary faithful to the redacted representation rather than
      // disclosing protected task/image/tag/reminder counts as a side channel.
      if (Array.isArray(parsed.notes)) {
        const notes = parsed.notes as Array<Record<string, unknown>>;
        const visibleNotes = notes.filter(note => note.noteType !== 'checklist');
        const visibleTodos = notes.filter(note => note.noteType === 'checklist');
        if (parsed.manifest.notes && typeof parsed.manifest.notes === 'object') {
          const richFormatting = /<(?:h[1-6]|b|strong|i|em|u|s|strike|del|ins|sub|sup|mark|font|ul|ol|li|blockquote|table|code|pre|hr|img|a|details)\b|\bstyle\s*=/i;
          parsed.manifest.notes.withRichFormatting = visibleNotes.filter(note => richFormatting.test(String(note.content ?? ''))).length;
          parsed.manifest.notes.withImages = visibleNotes.filter(note =>
            (Array.isArray(note.images) && note.images.length > 0) || /<img\b/i.test(String(note.content ?? ''))).length;
          parsed.manifest.notes.withReminders = visibleNotes.filter(note => Boolean(note.reminderAt)).length;
          parsed.manifest.notes.totalTags = visibleNotes.reduce((sum, note) => sum + (Array.isArray(note.tags) ? note.tags.length : 0), 0);
        }
        if (parsed.manifest.todos && typeof parsed.manifest.todos === 'object') {
          let completedTasks = 0, pendingTasks = 0;
          for (const note of visibleTodos) {
            for (const line of String(note.checklistContent ?? '').split(/\r?\n/)) {
              if (/^(?:[-*•]\s*)?\[[xX]\]/.test(line.trim())) completedTasks++;
              else if (/^(?:[-*•]\s*)?\[\s\]/.test(line.trim())) pendingTasks++;
            }
          }
          parsed.manifest.todos.completedTasks = completedTasks;
          parsed.manifest.todos.pendingTasks = pendingTasks;
          parsed.manifest.todos.withReminders = visibleTodos.filter(note =>
            Boolean(note.reminderAt) || (Array.isArray(note.taskReminders) && note.taskReminders.length > 0)).length;
        }
      }
    }
  }
  return JSON.stringify(parsed);
}

/** Backward-compatible alias */
export const scrubAccountPasswordsFromPayload = scrubSensitivePasswordsFromPayload;

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function getLocalFolderStatus(): Promise<LocalFolderBackupStatus> {
  const supported = isLocalFolderBackupSupported();
  const meta = readMeta();
  if (!supported) {
    return {
      supported: false,
      connected: false,
      folderName: null,
      permission: 'none',
      ...meta,
    };
  }
  const handle = await getStoredHandle();
  if (!handle) {
    return {
      supported: true,
      connected: false,
      folderName: null,
      permission: 'none',
      ...meta,
    };
  }
  let permission: LocalFolderBackupStatus['permission'] = 'prompt';
  try {
    if (handle.queryPermission) {
      permission = await handle.queryPermission({ mode: 'readwrite' });
    }
  } catch {
    permission = 'prompt';
  }
  return {
    supported: true,
    connected: true,
    folderName: handle.name || 'Thư mục đã chọn',
    permission,
    ...meta,
  };
}

export async function pickLocalBackupFolder(): Promise<LocalFolderBackupStatus> {
  const picker = typeof window !== 'undefined' ? (window as WindowWithDirectoryPicker).showDirectoryPicker : undefined;
  if (typeof picker !== 'function') {
    throw new Error('Trình duyệt hiện tại chưa hỗ trợ File System Access API (hãy dùng Chrome hoặc Edge trên máy tính).');
  }
  const handle = await picker({
    id: 'fm-workspace-backup',
    mode: 'readwrite',
  });

  if (handle.requestPermission) {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    if (state !== 'granted') {
      throw new Error('Bạn chưa cấp quyền ghi file vào thư mục đã chọn.');
    }
  }

  await handleTx('readwrite', (s) => s.put(handle, HANDLE_KEY));
  writeMeta({ lastSyncedAt: readMeta().lastSyncedAt, lastError: null });
  return getLocalFolderStatus();
}

export async function disconnectLocalBackupFolder(): Promise<void> {
  try {
    await handleTx('readwrite', (s) => s.delete(HANDLE_KEY));
  } catch (err) { logRecoveredError('localFolderBackup', err); }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(META_STORAGE_KEY);
    }
  } catch (err) { logRecoveredError('localFolderBackup', err); }
}

/**
 * Mirror a scrubbed `.buyobackup` file to the connected local folder.
 * When `requestPermissionIfNeeded` is true (user-initiated click), prompts for permission if expired.
 */
export async function syncPayloadToLocalFolder(
  payloadStr: string,
  itemCounts: Record<string, number>,
  options: { requestPermissionIfNeeded?: boolean } = {}
): Promise<boolean> {
  if (!isLocalFolderBackupSupported()) return false;

  const handle = await getStoredHandle();
  if (!handle) return false;

  let writable: FileSystemWritableLike | null = null;
  try {
    let perm: 'granted' | 'denied' | 'prompt' = 'granted';
    if (handle.queryPermission) {
      perm = await handle.queryPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      if (options.requestPermissionIfNeeded && handle.requestPermission) {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      } else {
        return false;
      }
    }
    if (perm !== 'granted') return false;

    const scrubbedPayload = scrubSensitivePasswordsFromPayload(payloadStr);
    const checksum = await sha256Hex(scrubbedPayload);
    const nowIso = new Date().toISOString();

    const totalItems = {
      links: Number(itemCounts.links ?? 0),
      accounts: Number(itemCounts.accounts ?? 0),
      stores: Number(itemCounts.stores ?? 0),
      notes: Number(itemCounts.notes ?? 0),
      todos: Number(itemCounts.todos ?? 0),
      attachments: Number(itemCounts.attachments ?? 0),
      poOrders: Number(itemCounts.poOrders ?? 0),
      poFiles: Number(itemCounts.poFiles ?? 0),
      customTemplates: Number(itemCounts.customTemplates ?? 0),
    };

    const headerChecksum = await sha256Hex(
      JSON.stringify({
        appName: BUYO_BACKUP_APP_NAME,
        version: FM_BACKUP_VERSION,
        exportedAt: nowIso,
        encrypted: false,
        checksum,
        totalItems,
      })
    );

    const backupFile = {
      header: {
        appName: BUYO_BACKUP_APP_NAME,
        version: FM_BACKUP_VERSION,
        exportedAt: nowIso,
        checksum,
        headerChecksum,
        encrypted: false,
        totalItems,
      },
      payload: scrubbedPayload,
    };

    const fileHandle = await handle.getFileHandle(LATEST_BACKUP_FILENAME, { create: true });
    writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(backupFile));
    await writable.close();
    writable = null;

    writeMeta({ lastSyncedAt: nowIso, lastError: null });
    return true;
  } catch (err: any) {
    if (writable?.abort) {
      try {
        await writable.abort();
      } catch (err) { logRecoveredError('localFolderBackup', err); }
    }
    writeMeta({
      lastSyncedAt: readMeta().lastSyncedAt,
      lastError: err?.message || 'Không thể ghi file sao lưu vào thư mục cục bộ.',
    });
    return false;
  }
}

export const LOCAL_BACKUP_HANDLE_DB_NAME = BUYO_DB_NAMES.LOCAL_BACKUP_HANDLE;
