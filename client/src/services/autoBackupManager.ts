/**
 * Auto Backup Manager
 * Enterprise-grade multi-layer automated backup engine.
 * Automatically and reactively triggers local encrypted snapshots & optional local-folder mirrors
 * whenever workspace data, notes, POs, templates, attachments, or links are modified.
 * Guards against sudden crashes, power outages, and browser tab teardowns.
 */

import { persistentStorage } from './storage/persistentStorage';
import { isQuotaExceededError, withExclusiveStorageLock } from './storage/indexedDb';
import { reportCommittedWrite, reportQuotaWriteFailure } from './storage/writeHealth';
import { ensureBuyoStorageMigrated, resolveSnapshotDbName } from './storage/dbMigration';
import { sealSecret, unsealSecret, isVaultUnlocked } from './localSecretVault';
import { syncPayloadToLocalFolder } from './localFolderBackup';
import { logRecoveredError } from '@/lib/logger';

// Dedicated IndexedDB for real workspace snapshots (capped to last N)
// Kept in its own database so the main workspace DB schema/version is untouched.
const SNAPSHOT_STORE = 'snapshots';
export const MAX_AUTO_SNAPSHOTS = 5;
const MAX_PRE_RESTORE_SNAPSHOTS = 2;
const MIN_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

export type AutoSnapshotReason = 'auto' | 'manual' | 'pre-restore';

export interface AutoSnapshotMeta {
  id: string;
  createdAt: string;
  checksum: string;
  counts: Record<string, number>;
  reason?: AutoSnapshotReason;
}

export interface AutoSnapshotRecord extends AutoSnapshotMeta {
  payload: string; // JSON string of FMBackupPayload (empty string when listed metadata-only)
}

type SnapshotPayloadProvider = (options?: {
  includeAttachments?: boolean;
  includePOFiles?: boolean;
}) => Promise<{ payloadStr: string; checksum: string; itemCounts: Record<string, number> }>;

type WorkspaceSummaryProvider = () => Promise<{
  totalLinks: number;
  totalAccounts: number;
  totalStores: number;
  totalNotes?: number;
  totalTodos?: number;
  totalPOs?: number;
}>;

let snapshotPayloadProvider: SnapshotPayloadProvider | null = null;
let workspaceSummaryProvider: WorkspaceSummaryProvider | null = null;

/**
 * Dependency injection hook registered by `backupService.ts` when loaded.
 * Breaks circular imports without triggering Vite's mixed dynamic/static chunk warning.
 */
export function registerSnapshotPayloadProvider(provider: SnapshotPayloadProvider): void {
  snapshotPayloadProvider = provider;
}

/**
 * Dependency injection hook registered by `dataService.ts` at startup.
 * Breaks circular import chains passing through `autoBackupManager -> dataService`.
 */
export function registerWorkspaceSummaryProvider(provider: WorkspaceSummaryProvider): void {
  workspaceSummaryProvider = provider;
}

async function resolveSnapshotPayloadProvider(): Promise<SnapshotPayloadProvider | null> {
  if (snapshotPayloadProvider) return snapshotPayloadProvider;
  try {
    const mod = await import('./backupService');
    if (mod?.backupService?.generateBackupPayload) {
      snapshotPayloadProvider = mod.backupService.generateBackupPayload;
      return snapshotPayloadProvider;
    }
  } catch (err) { logRecoveredError('autoBackupManager', err); }
  return snapshotPayloadProvider;
}

async function openSnapshotDb(): Promise<IDBDatabase> {
  await ensureBuyoStorageMigrated().catch(() => undefined);
  const snapshotDbName = resolveSnapshotDbName();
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
    const req = indexedDB.open(snapshotDbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      clearBlockedTimer();
      const db = req.result;
      if (settled) {
        try {
          db.close();
        } catch (err) { logRecoveredError('autoBackupManager', err); }
        return;
      }
      db.onversionchange = () => {
        try {
          db.close();
        } catch (err) { logRecoveredError('autoBackupManager', err); }
      };
      settled = true;
      resolve(db);
    };
    req.onblocked = () => {
      console.warn('[AutoBackup] Snapshot DB open blocked by another tab.');
      if (blockedTimer === null && !settled) {
        blockedTimer = setTimeout(() => {
          blockedTimer = null;
          if (settled) return;
          settled = true;
          reject(new Error('Snapshot DB open blocked by another tab'));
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

async function snapshotTx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openSnapshotDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, mode);
      const req = run(tx.objectStore(SNAPSHOT_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Snapshot transaction aborted'));
    });
  } finally {
    db.close();
  }
}

function toSnapshotMeta(rec: AutoSnapshotRecord): AutoSnapshotMeta {
  return {
    id: rec.id,
    createdAt: rec.createdAt,
    checksum: rec.checksum,
    counts: rec.counts || {},
    ...(rec.reason ? { reason: rec.reason } : {}),
  };
}

/**
 * Stream records one at a time and immediately discard their encrypted payload.
 * Unlike getAll(), this never materializes every historical backup simultaneously.
 * Keep the cursor inside the same transaction for atomic retention decisions.
 */
export function scanSnapshotMetadata(
  store: IDBObjectStore,
  onComplete: (records: AutoSnapshotMeta[]) => void,
  onError: (error: unknown) => void,
  includeEmptyPayload = false,
): void {
  const metadata: AutoSnapshotMeta[] = [];
  const request = store.openCursor();
  request.onerror = () => onError(request.error);
  request.onsuccess = () => {
    try {
      const cursor = request.result;
      if (!cursor) {
        onComplete(metadata);
        return;
      }
      const record = cursor.value as AutoSnapshotRecord;
      if (record?.id && (includeEmptyPayload || record.payload)) metadata.push(toSnapshotMeta(record));
      cursor.continue();
    } catch (error) {
      onError(error);
    }
  };
}

/**
 * Lists snapshot metadata only (newest first, no AES decryption).
 * The cursor bounds the large encrypted payload working set to one record.
 */
export async function listAutoSnapshotMeta(): Promise<AutoSnapshotMeta[]> {
  const db = await openSnapshotDb().catch(() => null);
  if (!db) return [];
  try {
    return await new Promise<AutoSnapshotMeta[]>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
      let metadata: AutoSnapshotMeta[] = [];
      scanSnapshotMetadata(tx.objectStore(SNAPSHOT_STORE), (records) => {
        metadata = records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }, reject);
      tx.oncomplete = () => resolve(metadata);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return [];
  } finally {
    db.close();
  }
}

/**
 * Returns metadata of the newest snapshot with ZERO AES decryption (for checksum dedup).
 */
export async function getLatestAutoSnapshotMeta(): Promise<AutoSnapshotMeta | null> {
  const metas = await listAutoSnapshotMeta();
  return metas[0] || null;
}

/**
 * Decrypts a single snapshot on demand (only called when the user explicitly restores it).
 */
export async function readAutoSnapshotById(id: string): Promise<AutoSnapshotRecord | null> {
  if (!id) return null;
  try {
    const rec = await snapshotTx<AutoSnapshotRecord | undefined>('readonly', (s) => s.get(id));
    if (!rec || !rec.payload) return null;
    const plainPayload = await unsealSecret(rec.payload).catch(() => '');
    if (!plainPayload) return null;
    return {
      ...toSnapshotMeta(rec),
      payload: plainPayload,
    };
  } catch {
    return null;
  }
}

/**
 * Metadata-first list of snapshots for UI rendering (ZERO AES decryption).
 * `payload` is intentionally left empty and loaded on-demand by `restoreFromAutoSnapshot()` via `readAutoSnapshotById()`.
 */
export async function listAutoSnapshots(): Promise<AutoSnapshotRecord[]> {
  const metas = await listAutoSnapshotMeta();
  return metas.map((meta) => ({ ...meta, payload: '' }));
}

export async function deleteAutoSnapshot(id: string): Promise<boolean> {
  if (!id) return false;
  try {
    await snapshotTx('readwrite', (s) => s.delete(id));
    return true;
  } catch {
    return false;
  }
}

/**
 * Trim excess auto-snapshots to reclaim IndexedDB quota while always keeping
 * at least the newest recovery point (`keepCount >= 1`).
 */
export async function trimAutoSnapshots(keepCount = 1): Promise<number> {
  const safeKeep = Math.max(1, keepCount);
  const db = await openSnapshotDb().catch(() => null);
  if (!db) return 0;
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE);
      let scanError: unknown;
      let deletedCount = 0;

      scanSnapshotMetadata(store, (all) => {
        if (all.length <= safeKeep) return;
        const sorted = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const toDelete = sorted.slice(safeKeep);
        for (const stale of toDelete) {
          store.delete(stale.id);
          deletedCount += 1;
        }
      }, (error) => {
        scanError = error;
        try { tx.abort(); } catch { reject(error); }
      }, true);

      tx.oncomplete = () => resolve(deletedCount);
      tx.onerror = () => reject(scanError || tx.error);
      tx.onabort = () => reject(tx.error || new Error('Trim snapshots transaction aborted'));
    });
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

async function saveSnapshotAtomic(record: AutoSnapshotRecord): Promise<boolean> {
  // Never attempt to seal/write snapshots while vault is locked
  if (!isVaultUnlocked()) return false;
  const sealedRecord: AutoSnapshotRecord = {
    ...record,
    payload: await sealSecret(record.payload),
  };

  let db: IDBDatabase | null = null;
  try {
    db = await openSnapshotDb();
    const connection = db;
    await new Promise<void>((resolve, reject) => {
      const tx = connection.transaction(SNAPSHOT_STORE, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE);
      let putReq: IDBRequest<IDBValidKey> | undefined;
      let requestError: unknown;

      scanSnapshotMetadata(store, (all) => {
        try {
          // Queue the planned retention deletes before writing the new record, in the
          // same atomic transaction. If the put/commit fails, all old snapshots survive.
          const existing = all.filter((r) => r.id !== sealedRecord.id);
          const preRestore = existing
            .filter((r) => r.reason === 'pre-restore')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          const regular = existing
            .filter((r) => r.reason !== 'pre-restore')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          const preRestoreKeep = MAX_PRE_RESTORE_SNAPSHOTS - (record.reason === 'pre-restore' ? 1 : 0);
          const regularKeep = MAX_AUTO_SNAPSHOTS - (record.reason === 'pre-restore' ? 0 : 1);
          for (const stale of [...preRestore.slice(preRestoreKeep), ...regular.slice(regularKeep)]) {
            const req = store.delete(stale.id);
            req.onerror = () => { requestError = req.error; };
          }
          putReq = store.put(sealedRecord);
          putReq.onerror = () => { requestError = putReq?.error; };
        } catch (err) {
          requestError = err;
          try { tx.abort(); } catch { reject(err); }
        }
      }, (error) => {
        requestError = error;
        try { tx.abort(); } catch { reject(error); }
      }, true);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(requestError || tx.error || new Error('Save snapshot transaction failed'));
      tx.onabort = () => reject(requestError || tx.error || new Error('Save snapshot transaction aborted'));
    });
    reportCommittedWrite(SNAPSHOT_STORE);
    return true;
  } catch (err) {
    if (isQuotaExceededError(err)) reportQuotaWriteFailure(SNAPSHOT_STORE);
    throw err;
  } finally {
    db?.close();
  }
}

/**
 * Persists a disk-backed pre-restore safety snapshot inside `FM_AUTO_SNAPSHOTS_DB`
 * before `importFullBackup` mutates IndexedDB/localStorage (BKP-03).
 */
export async function savePreRestoreSafetySnapshot(params: {
  payloadStr: string;
  checksum: string;
  counts: Record<string, number>;
}): Promise<string | null> {
  if (!isVaultUnlocked()) return null;
  const now = new Date();
  const id = `pre_restore_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    const saved = await saveSnapshotAtomic({
      id,
      createdAt: now.toISOString(),
      checksum: params.checksum,
      counts: params.counts,
      reason: 'pre-restore',
      payload: params.payloadStr,
    });
    return saved ? id : null;
  } catch (err) {
    console.warn('[AutoBackup] Could not persist pre-restore safety snapshot:', err);
    return null;
  }
}

class AutoBackupManager {
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private startupIdleId: number | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private isSyncing = false;
  private pendingResync = false;
  private isDirty = true;
  private initialized = false;
  private lastBackupTime: Date | null = null;
  private lastSnapshotAt = 0;
  private lastSnapshotAttemptAt = 0;
  private listeners: Array<(time: Date | null, isSyncing: boolean) => void> = [];
  private handleVisibilityChange: (() => void) | null = null;
  private handlePageHide: (() => void) | null = null;
  private handleBeforeUnload: (() => void) | null = null;

  /**
   * Subscribe to auto-backup state changes
   */
  subscribe(callback: (time: Date | null, isSyncing: boolean) => void): () => void {
    this.listeners.push(callback);
    callback(this.lastBackupTime, this.isSyncing);
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  private notify(): void {
    this.listeners.forEach((cb) => {
      try {
        cb(this.lastBackupTime, this.isSyncing);
      } catch (err) { logRecoveredError('autoBackupManager', err); }
    });
  }

  /**
   * Initialize auto-sync listeners and periodic snapshot timer
   */
  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    // 1. Request persistent storage on startup
    try {
      await persistentStorage.requestPersistence();
    } catch (err) { logRecoveredError('autoBackupManager', err); }

    // 2. Perform initial background sync during idle time after app startup (defer to avoid contention)
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      this.startupIdleId = window.requestIdleCallback(() => {
        this.startupIdleId = null;
        this.triggerSync('auto').catch(() => {});
      }, { timeout: 15000 });
    } else {
      this.startupTimer = setTimeout(() => {
        this.startupTimer = null;
        this.triggerSync('auto').catch(() => {});
      }, 10000);
    }

    // 3. Periodic snapshot every 3 minutes - skip when idle/unchanged or tab is hidden to save CPU/IO
    this.intervalTimer = setInterval(() => {
      if (!this.isDirty) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      this.triggerSync('snapshot').catch(() => {});
    }, 3 * 60 * 1000);

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      // 4. Flush immediately when user switches tabs or minimizes browser
      this.handleVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
          if (this.syncTimer) {
            clearTimeout(this.syncTimer);
            this.syncTimer = null;
          }
          if (this.isDirty) {
            this.triggerSync('auto').catch(() => {});
          }
        }
      };
      document.addEventListener('visibilitychange', this.handleVisibilityChange);

      // 5. Page Lifecycle: pagehide event (recommended by Google Chrome & W3C for reliable data preservation)
      this.handlePageHide = () => {
        if (this.syncTimer) {
          clearTimeout(this.syncTimer);
          this.syncTimer = null;
        }
        if (this.isDirty) {
          this.triggerSync('auto').catch(() => {});
        }
      };
      window.addEventListener('pagehide', this.handlePageHide);

      // 6. Best effort fallback on beforeunload
      this.handleBeforeUnload = () => {
        if (this.syncTimer) {
          clearTimeout(this.syncTimer);
          this.syncTimer = null;
          if (this.isDirty) {
            this.triggerSync('auto').catch(() => {});
          }
        }
      };
      window.addEventListener('beforeunload', this.handleBeforeUnload);
    }
  }

  /**
   * Cancel pending debounced sync (used before Wipe / Reset so empty workspace isn't immediately snapshotted)
   */
  cancelPendingSync(): void {
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    this.pendingResync = false;
    this.isDirty = false;
  }

  /**
   * Tear down listeners and timers cleanly (HMR / test cleanup)
   */
  destroy(): void {
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.startupIdleId !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
      window.cancelIdleCallback(this.startupIdleId);
      this.startupIdleId = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    if (typeof document !== 'undefined' && this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.handleVisibilityChange = null;
    }
    if (typeof window !== 'undefined') {
      if (this.handlePageHide) {
        window.removeEventListener('pagehide', this.handlePageHide);
        this.handlePageHide = null;
      }
      if (this.handleBeforeUnload) {
        window.removeEventListener('beforeunload', this.handleBeforeUnload);
        this.handleBeforeUnload = null;
      }
    }
    this.pendingResync = false;
    this.initialized = false;
  }

  /**
   * Schedule debounced auto-sync (called after note save, link edit, PO edit, template edit, attachment upload)
   */
  scheduleSync(delayMs = 2000): void {
    this.isDirty = true;
    if (this.isSyncing) {
      this.pendingResync = true;
    }

    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
    }

    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.triggerSync('auto').catch(() => {});
    }, delayMs);
  }

  /**
   * Execute local-first encrypted snapshot persistence + optional local-folder mirror
   */
  async triggerSync(type: 'auto' | 'manual' | 'snapshot' = 'auto'): Promise<boolean> {
    if (type === 'snapshot' && !this.isDirty) {
      return false;
    }
    // Never clear dirty flag or claim backup succeeded while vault is locked (BKP-08)
    if (!isVaultUnlocked()) {
      return false;
    }
    if (this.isSyncing) {
      this.pendingResync = true;
      return false;
    }

    this.isSyncing = true;
    this.pendingResync = false;
    this.notify();

    let snapshotOk = true;
    try {
      return await withExclusiveStorageLock('buyo_autobackup_sync', async () => {
        const now = new Date();

        // Real snapshot (throttled across reloads using persisted latest snapshot timestamp; manual always attempts)
        const latest = await getLatestAutoSnapshotMeta();
        if (!this.lastSnapshotAt && latest?.createdAt) {
          const parsedTs = Date.parse(latest.createdAt);
          if (Number.isFinite(parsedTs)) {
            this.lastSnapshotAt = parsedTs;
          }
        }
        // Display only the durable snapshot timestamp; a throttled check is not a backup.
        const latestTs = latest?.createdAt ? Date.parse(latest.createdAt) : NaN;
        this.lastBackupTime = Number.isFinite(latestTs) ? new Date(latestTs) : null;
        // A failed quota attempt must not re-encrypt/write on every keystroke.
        // Manual retries still bypass the cooldown and dirty changes remain queued.
        const lastAttempt = Math.max(latest ? this.lastSnapshotAt : 0, this.lastSnapshotAttemptAt);
        const stale = !lastAttempt || now.getTime() - lastAttempt >= MIN_SNAPSHOT_INTERVAL_MS;
        if (type !== 'manual' && !stale) {
          // Keep pending mutations dirty so the periodic check retries after the throttle.
          return false;
        }
        const summary = workspaceSummaryProvider ? await workspaceSummaryProvider() : null;
        const counts = {
          links: summary?.totalLinks ?? 0,
          accounts: summary?.totalAccounts ?? 0,
          stores: summary?.totalStores ?? 0,
          notes: summary?.totalNotes ?? 0,
          todos: summary?.totalTodos ?? 0,
          poOrders: summary?.totalPOs ?? 0,
        };

        const provider = await resolveSnapshotPayloadProvider();
        if (!provider) return false;
        this.lastSnapshotAttemptAt = now.getTime();
        try {
          // Exclude heavy binary attachments/PO PDFs from rolling in-browser snapshots so they stay fast & lean
          const { payloadStr, checksum, itemCounts } = await provider({
            includeAttachments: false,
            includePOFiles: false,
          });
          if (!latest || latest.checksum !== checksum) {
            const saved = await saveSnapshotAtomic({
              id: `snap_${now.getTime().toString(36)}`,
              createdAt: now.toISOString(),
              checksum,
              counts: itemCounts,
              reason: type === 'manual' ? 'manual' : 'auto',
              payload: payloadStr,
            });
            if (!saved) {
              snapshotOk = false;
            } else {
              this.lastBackupTime = now;
              await syncPayloadToLocalFolder(payloadStr, itemCounts).catch(() => {});
            }
          } else if (type === 'manual') {
            await syncPayloadToLocalFolder(payloadStr, itemCounts, { requestPermissionIfNeeded: true }).catch(() => {});
          }
          if (snapshotOk) {
            this.lastSnapshotAt = now.getTime();
          }
        } catch (snapErr) {
          snapshotOk = false;
          console.warn('[AutoBackup] Real snapshot failed (quota/lock?):', snapErr);
        }

        if (!snapshotOk) {
          return false;
        }

        try {
          const totalItems = Object.values(counts).reduce(
            (sum, n) => sum + (Number.isFinite(n) ? n : 0),
            0
          );
          localStorage.setItem(
            'fm_local_auto_snapshot_meta',
            JSON.stringify({ updatedAt: this.lastBackupTime?.toISOString(), totalItems })
          );
        } catch (err) { logRecoveredError('autoBackupManager', err); }
        this.isDirty = this.pendingResync;
        return true;
      });
    } catch (err) {
      console.warn('[AutoBackup] Local snapshot check failed:', err);
      return false;
    } finally {
      this.isSyncing = false;
      this.notify();
      if (this.pendingResync) {
        this.pendingResync = false;
        this.scheduleSync(500);
      }
    }
  }

  getLastBackupTime(): Date | null {
    return this.lastBackupTime;
  }

  /** Newest-first metadata list of encrypted workspace snapshots (ZERO decryption). */
  listSnapshots(): Promise<AutoSnapshotRecord[]> {
    return listAutoSnapshots();
  }

  /** Decrypt a single snapshot by ID on demand. */
  readSnapshot(id: string): Promise<AutoSnapshotRecord | null> {
    return readAutoSnapshotById(id);
  }

  /** Delete a single auto-snapshot by ID. */
  deleteSnapshot(id: string): Promise<boolean> {
    return deleteAutoSnapshot(id);
  }

  getIsSyncing(): boolean {
    return this.isSyncing;
  }
}

export const autoBackupManager = new AutoBackupManager();
