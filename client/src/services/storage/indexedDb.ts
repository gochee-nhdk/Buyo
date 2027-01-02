// Native IndexedDB Engine with high-performance persistent storage & atomic multi-store transactions
import {
  ensureBuyoStorageMigrated,
  ensureWorkspaceSchema,
  resolveWorkspaceDbBaseName,
} from './dbMigration';
import { logRecoveredError } from '@/lib/logger';
import { reportCommittedWrite, reportQuotaWriteFailure } from './writeHealth';

const DB_VERSION = 10;
const LEGACY_FAKE_TOKEN = 'cloud-web-session';
const OPEN_BLOCKED_TIMEOUT_MS = 8000;
const STORAGE_SYNC_CHANNEL_NAME = 'buyo_storage_sync';
export const STORAGE_SYNC_EVENT = 'buyo:storage-sync';

export class StorageQuotaError extends Error {
  readonly isQuotaExceeded = true;
  readonly cause?: unknown;

  constructor(message = 'Trình duyệt từ chối ghi dữ liệu (QuotaExceededError). Hạn mức hiển thị chỉ là ước tính.', cause?: unknown) {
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

function normalizeWriteError(store: StoreName, err: unknown, message: string): Error {
  const normalized = normalizeIdbError(err, message);
  if (isQuotaExceededError(normalized)) reportQuotaWriteFailure(store);
  return normalized;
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
      if (msg.type === 'WORKSPACE_MUTATED' && (!msg.dbName || msg.dbName === getActiveDbName()) && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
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

/** Read only the requested records in one consistent transaction. */
export const idbGetManyByIds = async <T>(storeName: StoreName, ids: readonly string[]): Promise<(T | null)[]> => {
  if (!ids.length) return [];
  return withDbRetry(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const records: (T | null)[] = new Array(ids.length).fill(null);
    for (let i = 0; i < ids.length; i++) {
      const req = store.get(ids[i]);
      req.onsuccess = () => { records[i] = (req.result as T) ?? null; };
    }
    tx.oncomplete = () => resolve(records);
    tx.onerror = () => reject(normalizeIdbError(tx.error, 'IndexedDB multi-record read failed'));
    tx.onabort = () => reject(normalizeIdbError(tx.error, 'IndexedDB multi-record read aborted'));
  }));
};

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

        request.onerror = () => reject(normalizeWriteError(storeName, request.error, 'IndexedDB put failed'));
        tx.oncomplete = () => { reportCommittedWrite(storeName); resolve(item); };
        tx.onerror = () => reject(normalizeWriteError(storeName, tx.error || request.error, 'IndexedDB transaction failed'));
        tx.onabort = () => reject(normalizeWriteError(storeName, tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbBulkPut = async <T>(storeName: StoreName, items: T[]): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);

        items.forEach((item) => {
          const request = store.put(item);
          request.onerror = () => reject(normalizeWriteError(storeName, request.error, 'IndexedDB bulk put failed'));
        });

        tx.oncomplete = () => { if (items.length > 0) reportCommittedWrite(storeName); resolve(); };
        tx.onerror = () => reject(normalizeWriteError(storeName, tx.error, 'IndexedDB bulk put failed'));
        tx.onabort = () => reject(normalizeWriteError(storeName, tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbDelete = async (storeName: StoreName, id: string): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const request = store.delete(id);

        request.onerror = () => reject(normalizeWriteError(storeName, request.error, 'IndexedDB delete failed'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeWriteError(storeName, tx.error || request.error, 'IndexedDB transaction failed'));
        tx.onabort = () => reject(normalizeWriteError(storeName, tx.error, 'IndexedDB transaction aborted'));
      })
  );

export const idbClear = async (storeName: StoreName): Promise<void> =>
  withDbRetry(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const request = store.clear();

        request.onerror = () => reject(normalizeWriteError(storeName, request.error, 'IndexedDB clear failed'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeWriteError(storeName, tx.error || request.error, 'IndexedDB transaction failed'));
        tx.onabort = () => reject(normalizeWriteError(storeName, tx.error, 'IndexedDB transaction aborted'));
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

type AtomicStoreData = Partial<Record<StoreName, unknown[]>>;
type StoreWritePlan = { clear: boolean; deletes: string[]; puts: unknown[] };

/** A transaction reported an error but nevertheless reached its committed terminal event. */
export class AtomicStoreCommitError extends Error {
  constructor(cause: Error) {
    super(cause.message, { cause });
    this.name = 'AtomicStoreCommitError';
  }
}

function isIdentifiedRecord(record: unknown): record is Record<string, unknown> & { id: string } {
  return record !== null && typeof record === 'object' && typeof (record as { id?: unknown }).id === 'string';
}

function sameRecord(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  // Existing staged records preserve their original Blob and nested object references.
  // A shallow comparison safely skips unchanged records, without decoding or hashing a Blob again.
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && Object.is(a[k], b[k]));
}

function planStoreWrites(next: unknown[], previous?: unknown[]): StoreWritePlan {
  if (!previous || !next.every(isIdentifiedRecord) || !previous.every(isIdentifiedRecord)) {
    return { clear: true, deletes: [], puts: next };
  }
  const before = new Map(previous.map((record) => [record.id, record]));
  const after = new Set(next.map((record) => record.id));
  return {
    clear: false,
    deletes: previous.filter((record) => !after.has(record.id)).map((record) => record.id),
    puts: next.filter((record) => {
      const old = before.get(record.id);
      return !old || !sameRecord(old, record);
    }),
  };
}

/** Approximate bytes written, excluding unchanged records. Storage estimates are advisory. */
export function estimateAtomicStoreWriteBytes(next: AtomicStoreData, previous?: AtomicStoreData): number {
  let total = 0;
  for (const [name, records] of Object.entries(next)) {
    for (const record of planStoreWrites(records ?? [], previous?.[name as StoreName]).puts) {
      if (record !== null && typeof record === 'object') {
        for (const value of Object.values(record)) {
          if (typeof Blob !== 'undefined' && value instanceof Blob) total += value.size;
        }
      }
      total += (JSON.stringify(record)?.length ?? 0) * 2;
    }
  }
  return total;
}

type AtomicWriteCheck = { id: string; test: (record: unknown) => boolean };

/**
 * Compare a freshly read persisted record to its earlier snapshot. IndexedDB
 * structured-clones nested values, so reference equality is intentionally not used.
 * Workspace binary records carry their hash/size/type and identity as metadata;
 * Blob bytes themselves cannot be rehashed synchronously inside an IDB transaction.
 */
export function samePersistedValue(expected: unknown, current: unknown, depth = 0): boolean {
  if (Object.is(expected, current)) return true;
  if (depth > 32 || !expected || !current || typeof expected !== 'object' || typeof current !== 'object') return false;
  if (expected instanceof Blob || current instanceof Blob) {
    return expected instanceof Blob && current instanceof Blob &&
      expected.size === current.size && expected.type === current.type;
  }
  if (expected instanceof Date || current instanceof Date) {
    return expected instanceof Date && current instanceof Date && expected.getTime() === current.getTime();
  }
  if (Array.isArray(expected) !== Array.isArray(current)) return false;
  const expectedObject = expected as Record<string, unknown>;
  const currentObject = current as Record<string, unknown>;
  const keys = Object.keys(expectedObject);
  return keys.length === Object.keys(currentObject).length &&
    keys.every((key) => Object.hasOwn(currentObject, key) &&
      samePersistedValue(expectedObject[key], currentObject[key], depth + 1));
}

function planGuardedStoreWrites(next: unknown[], previous?: unknown[]): StoreWritePlan & { checks?: AtomicWriteCheck[] } {
  const plan = planStoreWrites(next, previous);
  if (!previous) return plan;
  // Never fall back to a destructive clear for data whose identities cannot be checked.
  if (plan.clear) throw new Error('Không thể xác minh định danh dữ liệu để nhập hoặc hoàn tác an toàn.');
  const before = new Map(previous.filter(isIdentifiedRecord).map((record) => [record.id, record]));
  const touched = new Set([...plan.deletes, ...plan.puts.filter(isIdentifiedRecord).map((record) => record.id)]);
  return {
    ...plan,
    checks: [...touched].map((id) => ({
      id,
      test: (record) => samePersistedValue(before.get(id), record),
    })),
  };
}
type NamedStoreWritePlan = StoreWritePlan & { name: StoreName; checks?: AtomicWriteCheck[]; snapshot?: unknown[] };

// A store-wide snapshot guard also rejects new keys, not just changes to
// records that happen to be in the write plan. The read is part of the same
// readwrite transaction, so newly referenced binaries cannot escape validation.
function sameStoreSnapshot(expected: unknown[], current: unknown[]): boolean {
  if (expected.length !== current.length || !expected.every(isIdentifiedRecord) || !current.every(isIdentifiedRecord)) return false;
  const before = new Map(expected.map(record => [record.id, record]));
  return before.size === expected.length && current.every(record => before.has(record.id) && samePersistedValue(before.get(record.id), record));
}

function executeAtomicStoreWrites(db: IDBDatabase, allPlans: NamedStoreWritePlan[]): Promise<void> {
  const plans = allPlans.filter((plan) => plan.clear || plan.deletes.length || plan.puts.length || plan.checks?.length || plan.snapshot !== undefined);
  if (plans.length === 0) return Promise.resolve();
  for (const plan of plans) {
    if (!db.objectStoreNames.contains(plan.name)) {
      return Promise.reject(new Error(`Không tìm thấy kho dữ liệu ${plan.name}`));
    }
  }
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = (db.transaction as unknown as (
        names: StoreName[],
        mode: IDBTransactionMode,
        options?: { durability?: 'default' | 'strict' | 'relaxed' }
      ) => IDBTransaction)(plans.map((plan) => plan.name), 'readwrite', { durability: 'strict' });
    } catch {
      tx = db.transaction(plans.map((plan) => plan.name), 'readwrite');
    }

    let firstError: Error | undefined;
    const writePlans = plans.filter(plan=>plan.clear||plan.deletes.length||plan.puts.length);
    const reportAtomicQuota = (err:unknown, store?:StoreName) => {
      if (isQuotaExceededError(err)) {
        for (const plan of writePlans) {
          if (!store || plan.name===store) reportQuotaWriteFailure(plan.name);
        }
      }
    };
    const fail = (err: unknown, fallback: string, store?:StoreName) => {
      if (firstError) return;
      firstError = normalizeIdbError(err, fallback);
      reportAtomicQuota(firstError,store);
      try {
        tx.abort();
      } catch (err) { logRecoveredError('indexedDb', err); }
      // Let onabort/oncomplete settle the promise; an error event is not a terminal event.
    };

    tx.oncomplete = () => {
      if (firstError) reject(new AtomicStoreCommitError(firstError));
      else {
        for (const plan of writePlans) reportCommittedWrite(plan.name);
        resolve();
      }
    };
    tx.onerror = () => fail(tx.error, 'IndexedDB atomic restore transaction failed');
    tx.onabort = () => {
      if (!firstError) reportAtomicQuota(tx.error);
      reject(firstError ?? normalizeIdbError(tx.error, 'IndexedDB atomic restore transaction aborted'));
    };

    const queueWrites = () => {
      for (const plan of plans) {
        const store = tx.objectStore(plan.name);
        if (plan.clear) {
          const clearReq = store.clear();
          clearReq.onerror = () => fail(clearReq.error, `IndexedDB clear failed (${plan.name})`,plan.name);
        } else {
          for (const id of plan.deletes) {
            const req = store.delete(id);
            req.onerror = () => fail(req.error, `IndexedDB delete failed (${plan.name})`,plan.name);
          }
        }
        for (const item of plan.puts) {
          const putReq = store.put(item);
          putReq.onerror = () => fail(putReq.error, `IndexedDB put failed (${plan.name})`,plan.name);
        }
      }
    };
    try {
      // All record and full-store checks must pass before any write.
      const recordChecks = plans.flatMap(plan => (plan.checks ?? []).map(check => ({ ...check, name: plan.name })));
      const snapshotChecks = plans.filter(plan => plan.snapshot !== undefined);
      let remaining = recordChecks.length + snapshotChecks.length;
      if (!remaining) {
        queueWrites();
      } else {
        const checked = (valid: () => boolean) => {
          if (firstError) return;
          try {
            if (!valid()) {
              fail(new Error('Dữ liệu đã thay đổi hoặc được khóa ở cửa sổ khác. Vui lòng kiểm tra lại dữ liệu rồi thử lại.'), 'IndexedDB precondition failed');
              return;
            }
            if (--remaining === 0) queueWrites();
          } catch (err) { fail(err, 'IndexedDB precondition failed'); }
        };
        for (const check of recordChecks) {
          const req = tx.objectStore(check.name).get(check.id);
          req.onerror = () => fail(req.error, 'IndexedDB precondition read failed');
          req.onsuccess = () => checked(() => check.test(req.result));
        }
        for (const plan of snapshotChecks) {
          const req = tx.objectStore(plan.name).getAll();
          req.onerror = () => fail(req.error, 'IndexedDB snapshot precondition read failed');
          req.onsuccess = () => checked(() => sameStoreSnapshot(plan.snapshot!, req.result));
        }
      }
    } catch (syncErr) {
      fail(syncErr, 'IndexedDB atomic restore failed');
    }
  });
}

/**
 * Atomically replaces the contents of multiple object stores in a SINGLE readwrite transaction.
 * When a consistent previous snapshot is supplied, apply only its changed/deleted records.
 * The first request error is retained; callers cannot start recovery until the transaction
 * has reached its terminal abort or commit event.
 */
export const idbReplaceAllStoresAtomic = async (
  storeData: AtomicStoreData,
  previousStoreData?: AtomicStoreData,
  // Opt-in strict checks for stores whose complete membership/relationships
  // were used to stage a restore. Ordinary targeted mutations retain delta semantics.
  snapshotGuardStores: readonly StoreName[] = []
): Promise<void> => {
  for (const name of snapshotGuardStores) {
    if (!previousStoreData?.[name] || !(name in storeData)) {
      return Promise.reject(new Error('Thiếu bản chụp dữ liệu để xác minh khôi phục an toàn.'));
    }
  }
  return withDbRetry((db) => executeAtomicStoreWrites(
    db,
    (Object.keys(storeData) as StoreName[]).map((name) => {
      const plan = planGuardedStoreWrites(storeData[name] ?? [], previousStoreData?.[name]);
      const snapshot = snapshotGuardStores.includes(name) ? previousStoreData![name] : undefined;
      return { name, ...plan, checks: snapshot === undefined ? plan.checks : undefined, snapshot };
    })
  ));
};

/** Atomically apply targeted puts/deletes without clearing unrelated records. */
export const idbMutateStoresAtomic = async (
  mutations: Partial<Record<StoreName, { puts?: unknown[]; deletes?: string[]; checks?: AtomicWriteCheck[]; snapshot?: unknown[] }>>
): Promise<void> =>
  withDbRetry((db) => executeAtomicStoreWrites(
    db,
    (Object.keys(mutations) as StoreName[]).map((name) => ({
      name,
      clear: false,
      puts: mutations[name]?.puts ?? [],
      deletes: mutations[name]?.deletes ?? [],
      checks: mutations[name]?.checks,
      snapshot: mutations[name]?.snapshot,
    }))
  ));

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
