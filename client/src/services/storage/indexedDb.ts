// Native IndexedDB Engine with high-performance persistent storage & atomic multi-store transactions
import {
  ensureBuyoStorageMigrated,
  ensureWorkspaceSchema,
  resolveWorkspaceDbBaseName,
} from './dbMigration';
import { logRecoveredError } from '@/lib/logger';

const DB_VERSION = 10;
const LEGACY_FAKE_TOKEN = 'cloud-web-session';
const OPEN_BLOCKED_TIMEOUT_MS = 8000;
const STORAGE_SYNC_CHANNEL_NAME = 'buyo_storage_sync';
export const STORAGE_SYNC_EVENT = 'buyo:storage-sync';

export class StorageQuotaError extends Error {
  readonly isQuotaExceeded = true;
  readonly cause?: unknown;

  constructor(message = 'Bộ nhớ trình duyệt đã đầy (QuotaExceededError).', cause?: unknown) {
    super(message);
    this.name = 'QuotaExceededError';
    this.cause = cause;
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof StorageQuotaError) return true;
  const obj = err as { name?: string; code?: number; message?: string };
  if (obj.name === 'QuotaExceededError' || obj.name === 'NS_ERROR_DOM_QUOTA_REACHED' || obj.code === 22 || obj.code === 1014) {
    return true;
  }
  const msg = String(obj.message || '').toLowerCase();
  return msg.includes('quota') || msg.includes('disk space') || msg.includes('storage full');
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { name?: string; message?: string };
  return obj.name === 'AbortError' || String(obj.message || '').toLowerCase().includes('transaction aborted');
}

function normalizeIdbError(err: unknown, fallbackMessage: string): Error {
  if (isQuotaExceededError(err)) {
    return err instanceof StorageQuotaError ? err : new StorageQuotaError(undefined, err);
  }
  if (isAbortError(err)) {
    const abortErr = new Error('Giao dịch lưu trữ cục bộ bị gián đoạn tạm thời. Vui lòng thử lại.');
    abortErr.name = 'AbortError';
    return abortErr;
  }
  if (err instanceof Error) return err;
  return new Error(fallbackMessage);
}

function getIndexedDbFactory(): IDBFactory | null {
  if (typeof window !== 'undefined' && window.indexedDB) {
    return window.indexedDB;
  }
  if (typeof indexedDB !== 'undefined' && indexedDB) {
    return indexedDB;
  }
  return null;
}

const TAB_ID = (() => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (err) { logRecoveredError('indexedDb', err); }
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
})();

interface StorageSyncMessage {
  type: 'CLOSE_DB' | 'WORKSPACE_MUTATED';
  sourceTabId: string;
  dbName?: string;
  domains?: string[];
  timestamp: number;
}

let storageSyncChannel: BroadcastChannel | null = null;
const inProcessLocks = new Map<string, Promise<unknown>>();

function ensureStorageSyncChannel(): BroadcastChannel | null {
  if (storageSyncChannel) return storageSyncChannel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    const ch = new BroadcastChannel(STORAGE_SYNC_CHANNEL_NAME);
    (ch as unknown as { unref?: () => void }).unref?.();
    ch.onmessage = (event: MessageEvent<StorageSyncMessage>) => {
      const msg = event?.data;
      if (!msg || msg.sourceTabId === TAB_ID) return;
      if (msg.type === 'CLOSE_DB') {
        if (!msg.dbName || msg.dbName === getActiveDbName()) {
          closeDatabaseConnection();
        }
        return;
      }
      if (msg.type === 'WORKSPACE_MUTATED' && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('fm:workspace-refresh', { detail: { domains: msg.domains, crossTab: true } }));
        window.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT, { detail: { domains: msg.domains, crossTab: true } }));
      }
    };
    storageSyncChannel = ch;
    return ch;
  } catch {
    return null;
  }
}

export function closeStorageSyncChannel(): void {
  if (!storageSyncChannel) return;
  try {
    storageSyncChannel.close();
  } catch (err) { logRecoveredError('indexedDb', err); }
  storageSyncChannel = null;
}

export function broadcastCloseDatabase(dbName?: string): void {
  try {
    ensureStorageSyncChannel()?.postMessage({
      type: 'CLOSE_DB',
      sourceTabId: TAB_ID,
      dbName: dbName || getActiveDbName(),
      timestamp: Date.now(),
    } satisfies StorageSyncMessage);
  } catch (err) { logRecoveredError('indexedDb', err); }
}

export function notifyCrossTabStorageChange(domains: string[] = ['all']): void {
  try {
    ensureStorageSyncChannel()?.postMessage({
      type: 'WORKSPACE_MUTATED',
      sourceTabId: TAB_ID,
      dbName: getActiveDbName(),
      domains,
      timestamp: Date.now(),
    } satisfies StorageSyncMessage);
  } catch (err) { logRecoveredError('indexedDb', err); }
}

/**
 * Serializes critical storage operations (backup, restore, wipe) across tabs via Web Locks API
 * with an in-process async mutex fallback for environments without `navigator.locks`.
 */
export async function withExclusiveStorageLock<T>(lockName: string, task: () => Promise<T>): Promise<T> {
  const runInProcess = async (): Promise<T> => {
    const prev = inProcessLocks.get(lockName) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.catch(() => undefined).then(() => gate);
    inProcessLocks.set(lockName, tail);
    await prev.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
      if (inProcessLocks.get(lockName) === tail) {
        inProcessLocks.delete(lockName);
      }
    }
  };

  if (
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(lockName, { mode: 'exclusive' }, () => runInProcess());
  }

  return runInProcess();
}

const readPersistedUserId = (): string | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const token = localStorage.getItem('token');
    const userStr = localStorage.getItem('user');
    if (!token || token === LEGACY_FAKE_TOKEN || !userStr) return null;
    const parsed = JSON.parse(userStr);
    if (typeof parsed?.id === 'string' && parsed.id.trim()) {
      return parsed.id.trim();
    }
  } catch (err) { logRecoveredError('indexedDb', err); }
  return null;
};

let activeUserId: string | null = readPersistedUserId();
let dbGeneration = 0;

export const getActiveUserId = (): string | null => activeUserId;

export const getActiveDbName = (): string => {
  const base = resolveWorkspaceDbBaseName();
  return activeUserId ? `${base}_${activeUserId}` : base;
};

/**
 * Explicitly close any open IndexedDB handle before deleting databases (prevents `onblocked` hangs on Wipe).
 */
export const closeDatabaseConnection = (): void => {
  dbGeneration += 1;
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (err) { logRecoveredError('indexedDb', err); }
  }
  dbInstance = null;
  dbOpenPromise = null;
};

export const switchDatabaseUser = async (newUserId?: string | null): Promise<boolean> => {
  const normalizedId = typeof newUserId === 'string' && newUserId.trim() ? newUserId.trim() : null;
  const userChanged = normalizedId !== activeUserId;
  if (!userChanged && dbInstance) {
    return false;
  }
  activeUserId = normalizedId;
  dbGeneration += 1;
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (err) { logRecoveredError('indexedDb', err); }
  }
  dbInstance = null;
  dbOpenPromise = null;
  if (getIndexedDbFactory()) {
    try {
      await getDB();
    } catch (err) {
      console.warn('Failed to open database:', err);
    }
  }
  return userChanged;
};

export const STORES = {
  LINKS: 'links',
  ACCOUNTS: 'accounts',
  STORES: 'stores',
  ACTIVITIES: 'activities',
  NOTES: 'notes',
  ATTACHMENTS: 'attachments',
  PURCHASE_ORDERS: 'purchase_orders',
  PO_FILES: 'po_files',
  PO_FOLDERS: 'po_folders',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];
export const ALL_STORE_NAMES: readonly StoreName[] = Object.values(STORES);

let dbInstance: IDBDatabase | null = null;
let dbOpenPromise: Promise<IDBDatabase> | null = null;

export const getDB = (): Promise<IDBDatabase> => {
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }

  if (dbOpenPromise) {
    return dbOpenPromise;
  }

  const idb = getIndexedDbFactory();
  if (!idb) {
    return Promise.reject(new Error('IndexedDB is not supported in this environment'));
  }

  ensureStorageSyncChannel();

  const openGeneration = dbGeneration;
  const openUserId = activeUserId;

  const openPromise = ensureBuyoStorageMigrated(openUserId)
    .catch(() => undefined)
    .then(
      () =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const dbName = getActiveDbName();
          let settled = false;
          let blockedTimer: ReturnType<typeof setTimeout> | null = null;
          const clearBlockedTimer = () => {
            if (blockedTimer !== null) {
              clearTimeout(blockedTimer);
              blockedTimer = null;
            }
          };

          const request = idb.open(dbName, DB_VERSION);

          request.onupgradeneeded = (event) => {
            const db = (event.target as IDBOpenDBRequest).result;
            const upgradeTx = (event.target as IDBOpenDBRequest).transaction;
            ensureWorkspaceSchema(db, upgradeTx);
            if (db.objectStoreNames.contains('suppliers')) {
              db.deleteObjectStore('suppliers');
            }
            if (db.objectStoreNames.contains('issues')) {
              db.deleteObjectStore('issues');
            }
            if (db.objectStoreNames.contains('scanned_docs')) {
              db.deleteObjectStore('scanned_docs');
            }
            if (db.objectStoreNames.contains('scanned_pages')) {
              db.deleteObjectStore('scanned_pages');
            }
          };

    request.onsuccess = (event) => {
      clearBlockedTimer();
      const db = (event.target as IDBOpenDBRequest).result;
      if (settled) {
        try {
          db.close();
        } catch (err) { logRecoveredError('indexedDb', err); }
        return;
      }

      // Guard against stale open resolving after switchDatabaseUser() changed activeUserId
      if (openGeneration !== dbGeneration || openUserId !== activeUserId) {
        try {
          db.close();
        } catch (err) { logRecoveredError('indexedDb', err); }
        if (dbOpenPromise === openPromise) {
          dbOpenPromise = null;
        }
        settled = true;
        getDB().then(resolve, reject);
        return;
      }

      dbInstance = db;
      if (dbOpenPromise === openPromise) {
        dbOpenPromise = null;
      }

      // Handle connection unexpected closure or version change gracefully
      db.onversionchange = () => {
        try {
          db.close();
        } catch (err) { logRecoveredError('indexedDb', err); }
        if (dbInstance === db) {
          dbInstance = null;
        }
        if (dbOpenPromise === openPromise) {
          dbOpenPromise = null;
        }
      };

      db.onclose = () => {
        if (dbInstance === db) {
          dbInstance = null;
        }
        if (dbOpenPromise === openPromise) {
          dbOpenPromise = null;
        }
      };

      // Do NOT null dbInstance on bubbled request errors (e.g. ConstraintError/QuotaExceededError)
      db.onerror = (errEvent) => {
        console.warn('IndexedDB database error:', (errEvent.target as IDBRequest | null)?.error);
      };

      settled = true;
      resolve(db);
    };

    request.onblocked = () => {
      console.warn('IndexedDB open blocked by another tab - requesting connection release.');
      broadcastCloseDatabase(dbName);
      if (blockedTimer === null && !settled) {
        blockedTimer = setTimeout(() => {
          blockedTimer = null;
          if (settled) return;
          settled = true;
          if (dbOpenPromise === openPromise) {
            dbOpenPromise = null;
          }
          reject(
            new Error(
              'Cơ sở dữ liệu cục bộ đang bị tab Buyo khác giữ kết nối. Vui lòng đóng bớt tab khác hoặc tải lại trang.'
            )
          );
        }, OPEN_BLOCKED_TIMEOUT_MS);
      }
    };

    request.onerror = (event) => {
      clearBlockedTimer();
      if (settled) return;
      settled = true;
      if (dbOpenPromise === openPromise) {
        dbOpenPromise = null;
      }
      console.error('IndexedDB open error:', (event.target as IDBOpenDBRequest).error);
      reject(normalizeIdbError((event.target as IDBOpenDBRequest).error, 'IndexedDB open failed'));
    };
        })
    );

  dbOpenPromise = openPromise;
  return openPromise;
};

/**
 * Transparently recover from stale/closing IndexedDB connections (e.g. after OS sleep/wake
 * or cross-tab versionchange) by reopening once on InvalidStateError.
 */
const RECOVERABLE_IDB_STATE_ERRORS = new Set(['InvalidStateError', 'TransactionInactiveError']);

const withDbRetry = async <T>(op: (db: IDBDatabase) => Promise<T>): Promise<T> => {
  const db = await getDB();
  try {
    return await op(db);
  } catch (err: unknown) {
    const errName = err && typeof err === 'object' ? (err as { name?: string }).name : undefined;
    if (errName && RECOVERABLE_IDB_STATE_ERRORS.has(errName)) {
      if (dbInstance === db) dbInstance = null;
      dbOpenPromise = null;
      const freshDb = await getDB();
      return op(freshDb);
    }
    throw err;
  }
};

export const idbCount = async (storeName: StoreName): Promise<number> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const request = store.count();

        request.onsuccess = () => resolve(Number(request.result || 0));
        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB count failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbGetAll = async <T>(storeName: StoreName): Promise<T[]> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const request = store.getAll();

        request.onsuccess = () => {
          const raw = Array.isArray(request.result) ? request.result : [];
          // Guard against corrupted null/undefined records stored by interrupted browser writes
          const clean = raw.filter((item): item is T => item !== null && item !== undefined);
          resolve(clean);
        };
        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB getAll failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbGetById = async <T>(storeName: StoreName, id: string): Promise<T | null> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const request = store.get(id);

        request.onsuccess = () => resolve((request.result as T) || null);
        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB get failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbGetByIndex = async <T>(
  storeName: StoreName,
  indexName: string,
  key: IDBValidKey
): Promise<T | null> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        if (!store.indexNames.contains(indexName)) {
          resolve(null);
          return;
        }
        const request = store.index(indexName).get(key);

        request.onsuccess = () => resolve((request.result as T) || null);
        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB index get failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbGetAllByIndex = async <T>(
  storeName: StoreName,
  indexName: string,
  key: IDBValidKey
): Promise<T[]> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        if (!store.indexNames.contains(indexName)) {
          resolve([]);
          return;
        }
        const request = store.index(indexName).getAll(key);

        request.onsuccess = () => resolve((request.result as T[]) || []);
        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB index getAll failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbPut = async <T>(storeName: StoreName, item: T): Promise<T> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const request = store.put(item);

        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB put failed'));
        tx.oncomplete = () => resolve(item);
        tx.onerror = () => reject(normalizeIdbError(tx.error || request.error, 'IndexedDB transaction failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbBulkPut = async <T>(storeName: StoreName, items: T[]): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);

        items.forEach((item) => {
          store.put(item);
        });

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeIdbError(tx.error, 'IndexedDB bulk put failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbDelete = async (storeName: StoreName, id: string): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const request = store.delete(id);

        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB delete failed'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeIdbError(tx.error || request.error, 'IndexedDB transaction failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbClear = async (storeName: StoreName): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const request = store.clear();

        request.onerror = () => reject(normalizeIdbError(request.error, 'IndexedDB clear failed'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeIdbError(tx.error || request.error, 'IndexedDB transaction failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB transaction aborted'));
      })
  );

/**
 * Atomic point-in-time snapshot across all requested object stores in a SINGLE readonly transaction.
 * Prevents torn cross-store references (e.g. notes/attachments or POs/po_files) during concurrent edits.
 */
export const idbSnapshotAllStores = async (
  storeNames: readonly StoreName[] = ALL_STORE_NAMES
): Promise<Record<StoreName, unknown[]>> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const available = storeNames.filter((name) => db.objectStoreNames.contains(name));
        const snapshot = {} as Record<StoreName, unknown[]>;
        for (const name of ALL_STORE_NAMES) {
          snapshot[name] = [];
        }
        if (available.length === 0) {
          resolve(snapshot);
          return;
        }
        const tx = db.transaction(available, 'readonly');
        for (const name of available) {
          const req = tx.objectStore(name).getAll();
          req.onsuccess = () => {
            snapshot[name] = (req.result as unknown[]) || [];
          };
          req.onerror = () => {
            reject(normalizeIdbError(req.error, `IndexedDB snapshot read failed (${name})`));
          };
        }
        tx.oncomplete = () => resolve(snapshot);
        tx.onerror = () => reject(normalizeIdbError(tx.error, 'IndexedDB snapshot transaction failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB snapshot transaction aborted'));
      })
  );

/**
 * Atomically replaces the contents of multiple object stores in a SINGLE readwrite transaction.
 * If any put/clear fails (including QuotaExceededError), IndexedDB aborts and rolls back ALL stores.
 */
export const idbReplaceAllStoresAtomic = async (
  storeData: Partial<Record<StoreName, unknown[]>>
): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const targetStores = (Object.keys(storeData) as StoreName[]).filter((name) =>
          db.objectStoreNames.contains(name)
        );
        if (targetStores.length === 0) {
          resolve();
          return;
        }

        let tx: IDBTransaction;
        try {
          tx = (db.transaction as unknown as (
            names: StoreName[],
            mode: IDBTransactionMode,
            options?: { durability?: 'default' | 'strict' | 'relaxed' }
          ) => IDBTransaction)(targetStores, 'readwrite', { durability: 'strict' });
        } catch {
          tx = db.transaction(targetStores, 'readwrite');
        }

        let failed = false;
        const fail = (err: unknown, fallback: string) => {
          if (failed) return;
          failed = true;
          try {
            tx.abort();
          } catch (err) { logRecoveredError('indexedDb', err); }
          reject(normalizeIdbError(err, fallback));
        };

        tx.oncomplete = () => {
          if (!failed) resolve();
        };
        tx.onerror = () => fail(tx.error, 'IndexedDB atomic restore transaction failed');
        tx.onabort = () => fail(tx.error, 'IndexedDB atomic restore transaction aborted');

        try {
          for (const storeName of targetStores) {
            const store = tx.objectStore(storeName);
            const clearReq = store.clear();
            clearReq.onerror = () => fail(clearReq.error, `IndexedDB clear failed (${storeName})`);
            const items = storeData[storeName] || [];
            for (const item of items) {
              const putReq = store.put(item);
              putReq.onerror = () => fail(putReq.error, `IndexedDB put failed (${storeName})`);
            }
          }
        } catch (syncErr) {
          fail(syncErr, 'IndexedDB atomic restore failed');
        }
      })
  );

/**
 * Atomically clears all workspace object stores in a single readwrite transaction.
 */
export const idbClearAll = async (): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const available = ALL_STORE_NAMES.filter((name) => db.objectStoreNames.contains(name));
        if (available.length === 0) {
          resolve();
          return;
        }
        const tx = db.transaction(available, 'readwrite');
        for (const name of available) {
          const req = tx.objectStore(name).clear();
          req.onerror = () => reject(normalizeIdbError(req.error, `IndexedDB clear failed (${name})`));
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeIdbError(tx.error, 'IndexedDB clearAll transaction failed'));
        tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB clearAll transaction aborted'));
      })
  );
