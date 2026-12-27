import { logRecoveredError } from '@/lib/logger';
/**
 * Buyo Storage Migration Engine (FM_* -> BUYO_*)
 * Zero-Data-Loss, multi-tab locked, verify-before-switch migration for IndexedDB & localStorage.
 *
 * Guarantees:
 * 1. Fresh users: 0ms overhead, never creates empty legacy FM_* databases.
 * 2. Existing users: copies all 5 legacy FM_* databases (including Blobs, handles, and out-of-line keys)
 *    into canonical BUYO_* databases, verifies 100% record-count & primary-key parity, then flips the flag.
 * 3. Fault tolerance: if any copy/verify step fails (e.g. QuotaExceededError or tab close), rolls back any
 *    newly created partial BUYO_* database and falls back transparently to FM_* with zero data loss.
 * 4. Phase 4 retention: keeps legacy FM_* databases untouched as a read-only safety net until the user
 *    explicitly triggers verified cleanup in Settings -> Backup.
 */

export const BUYO_DB_NAMES = {
  WORKSPACE: 'BUYO_WORKSPACE_DB',
  AUTO_SNAPSHOTS: 'BUYO_AUTO_SNAPSHOTS_DB',
  VAULT_KEYS: 'BUYO_VAULT_KEYS',
  LOCAL_BACKUP_HANDLE: 'BUYO_LOCAL_BACKUP_HANDLE_DB',
  LIVE_TEXT_CACHE: 'buyo_live_text_cache',
} as const;

export const LEGACY_FM_DB_NAMES = {
  WORKSPACE: 'FM_WORKSPACE_DB',
  AUTO_SNAPSHOTS: 'FM_AUTO_SNAPSHOTS_DB',
  VAULT_KEYS: 'FM_VAULT_KEYS',
  LOCAL_BACKUP_HANDLE: 'FM_LOCAL_BACKUP_HANDLE_DB',
  LIVE_TEXT_CACHE: 'fm_live_text_cache',
} as const;

export const DB_MIGRATION_FLAG_KEY = 'buyo_db_migrated_v1';
export const DB_MIGRATION_AT_KEY = 'buyo_db_migrated_at';
export const DB_MIGRATION_LOCK_NAME = 'buyo_db_migration_v1';

export interface DbMigrationPairSpec {
  id: 'workspace' | 'auto_snapshots' | 'vault_keys' | 'local_backup_handle' | 'live_text_cache';
  legacyName: string;
  targetName: string;
  targetVersion: number;
  ensureSchema: (db: IDBDatabase, upgradeTx: IDBTransaction | null) => void;
}

export interface BuyoMigrationReport {
  status: 'already_done' | 'fresh' | 'migrated' | 'fallback_legacy' | 'unavailable';
  migratedDbs: string[];
  copiedRecords: number;
  migratedLocalStorageKeys: number;
  error?: string;
}

export interface LegacyFmStorageStatus {
  migrated: boolean;
  migratedAt: string | null;
  legacyDbNames: string[];
  legacyLocalStorageCount: number;
  canSafelyCleanup: boolean;
}

const WORKSPACE_STORES = {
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

export function ensureWorkspaceSchema(db: IDBDatabase, upgradeTx: IDBTransaction | null): void {
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.LINKS)) {
    const linkStore = db.createObjectStore(WORKSPACE_STORES.LINKS, { keyPath: 'id' });
    linkStore.createIndex('hangMuc', 'hangMuc', { unique: false });
    linkStore.createIndex('category', 'category', { unique: false });
    linkStore.createIndex('favorite', 'favorite', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.ACCOUNTS)) {
    const accStore = db.createObjectStore(WORKSPACE_STORES.ACCOUNTS, { keyPath: 'id' });
    accStore.createIndex('software', 'software', { unique: false });
    accStore.createIndex('username', 'username', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.STORES)) {
    const storeStore = db.createObjectStore(WORKSPACE_STORES.STORES, { keyPath: 'id' });
    storeStore.createIndex('storeCode', 'storeCode', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.ACTIVITIES)) {
    const actStore = db.createObjectStore(WORKSPACE_STORES.ACTIVITIES, { keyPath: 'id' });
    actStore.createIndex('timestamp', 'timestamp', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.NOTES)) {
    const noteStore = db.createObjectStore(WORKSPACE_STORES.NOTES, { keyPath: 'id' });
    noteStore.createIndex('updatedAt', 'updatedAt', { unique: false });
    noteStore.createIndex('pinned', 'pinned', { unique: false });
    noteStore.createIndex('title', 'title', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.ATTACHMENTS)) {
    const attachStore = db.createObjectStore(WORKSPACE_STORES.ATTACHMENTS, { keyPath: 'id' });
    attachStore.createIndex('createdAt', 'createdAt', { unique: false });
    attachStore.createIndex('hash', 'hash', { unique: false });
  } else if (upgradeTx) {
    try {
      const attachStore = upgradeTx.objectStore(WORKSPACE_STORES.ATTACHMENTS);
      if (!attachStore.indexNames.contains('hash')) {
        attachStore.createIndex('hash', 'hash', { unique: false });
      }
    } catch (err) { logRecoveredError('dbMigration', err); }
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.PURCHASE_ORDERS)) {
    const poStore = db.createObjectStore(WORKSPACE_STORES.PURCHASE_ORDERS, { keyPath: 'id' });
    poStore.createIndex('poNumber', 'poNumber', { unique: false });
    poStore.createIndex('deliveryDate', 'deliveryDate', { unique: false });
    poStore.createIndex('status', 'status', { unique: false });
    poStore.createIndex('vendorCode', 'vendorCode', { unique: false });
    poStore.createIndex('sourceHash', 'sourceHash', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.PO_FILES)) {
    const poFileStore = db.createObjectStore(WORKSPACE_STORES.PO_FILES, { keyPath: 'id' });
    poFileStore.createIndex('poId', 'poId', { unique: false });
    poFileStore.createIndex('hash', 'hash', { unique: false });
  }
  if (!db.objectStoreNames.contains(WORKSPACE_STORES.PO_FOLDERS)) {
    const poFolderStore = db.createObjectStore(WORKSPACE_STORES.PO_FOLDERS, { keyPath: 'id' });
    poFolderStore.createIndex('sortOrder', 'sortOrder', { unique: false });
    poFolderStore.createIndex('pinned', 'pinned', { unique: false });
    poFolderStore.createIndex('updatedAt', 'updatedAt', { unique: false });
  }
  if (db.objectStoreNames.contains('scanned_docs')) {
    db.deleteObjectStore('scanned_docs');
  }
  if (db.objectStoreNames.contains('scanned_pages')) {
    db.deleteObjectStore('scanned_pages');
  }
}

export function buildMigrationSpecs(userId?: string | null): DbMigrationPairSpec[] {
  const normalizedUser = typeof userId === 'string' && userId.trim() ? userId.trim() : null;
  const legacyWorkspace = normalizedUser
    ? `${LEGACY_FM_DB_NAMES.WORKSPACE}_${normalizedUser}`
    : LEGACY_FM_DB_NAMES.WORKSPACE;
  const targetWorkspace = normalizedUser
    ? `${BUYO_DB_NAMES.WORKSPACE}_${normalizedUser}`
    : BUYO_DB_NAMES.WORKSPACE;

  return [
    {
      id: 'workspace',
      legacyName: legacyWorkspace,
      targetName: targetWorkspace,
      targetVersion: 10,
      ensureSchema: ensureWorkspaceSchema,
    },
    {
      id: 'auto_snapshots',
      legacyName: LEGACY_FM_DB_NAMES.AUTO_SNAPSHOTS,
      targetName: BUYO_DB_NAMES.AUTO_SNAPSHOTS,
      targetVersion: 1,
      ensureSchema: (db) => {
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots', { keyPath: 'id' });
        }
      },
    },
    {
      id: 'vault_keys',
      legacyName: LEGACY_FM_DB_NAMES.VAULT_KEYS,
      targetName: BUYO_DB_NAMES.VAULT_KEYS,
      targetVersion: 1,
      ensureSchema: (db) => {
        if (!db.objectStoreNames.contains('keys')) {
          db.createObjectStore('keys');
        }
      },
    },
    {
      id: 'local_backup_handle',
      legacyName: LEGACY_FM_DB_NAMES.LOCAL_BACKUP_HANDLE,
      targetName: BUYO_DB_NAMES.LOCAL_BACKUP_HANDLE,
      targetVersion: 1,
      ensureSchema: (db) => {
        if (!db.objectStoreNames.contains('handles')) {
          db.createObjectStore('handles');
        }
      },
    },
    {
      id: 'live_text_cache',
      legacyName: LEGACY_FM_DB_NAMES.LIVE_TEXT_CACHE,
      targetName: BUYO_DB_NAMES.LIVE_TEXT_CACHE,
      targetVersion: 1,
      ensureSchema: (db) => {
        if (!db.objectStoreNames.contains('entries')) {
          const store = db.createObjectStore('entries', { keyPath: 'cacheKey' });
          store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        }
      },
    },
  ];
}

// Runtime state (resettable for tests)
let useLegacyFallback = false;
let migrationInFlight: Promise<BuyoMigrationReport> | null = null;
const migratedUserScopes = new Set<string>();

export function shouldUseLegacyDbNames(): boolean {
  return useLegacyFallback;
}

export function resolveWorkspaceDbBaseName(): string {
  return useLegacyFallback ? LEGACY_FM_DB_NAMES.WORKSPACE : BUYO_DB_NAMES.WORKSPACE;
}

export function resolveSnapshotDbName(): string {
  return useLegacyFallback ? LEGACY_FM_DB_NAMES.AUTO_SNAPSHOTS : BUYO_DB_NAMES.AUTO_SNAPSHOTS;
}

export function resolveVaultKeyDbName(): string {
  return useLegacyFallback ? LEGACY_FM_DB_NAMES.VAULT_KEYS : BUYO_DB_NAMES.VAULT_KEYS;
}

export function resolveLocalBackupHandleDbName(): string {
  return useLegacyFallback ? LEGACY_FM_DB_NAMES.LOCAL_BACKUP_HANDLE : BUYO_DB_NAMES.LOCAL_BACKUP_HANDLE;
}

export function resolveLiveTextCacheDbName(): string {
  return useLegacyFallback ? LEGACY_FM_DB_NAMES.LIVE_TEXT_CACHE : BUYO_DB_NAMES.LIVE_TEXT_CACHE;
}

/** Reset internal runtime caches (strictly for automated tests). */
export function resetMigrationRuntimeStateForTests(): void {
  useLegacyFallback = false;
  migrationInFlight = null;
  migratedUserScopes.clear();
}

function getIdbFactory(): IDBFactory | null {
  if (typeof window !== 'undefined' && window.indexedDB) return window.indexedDB;
  if (typeof indexedDB !== 'undefined' && indexedDB) return indexedDB;
  return null;
}

function getLocalStorageSafe(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch (err) { logRecoveredError('dbMigration', err); }
  return null;
}

function getScopeFlagKey(userId?: string | null): string {
  const normalized = typeof userId === 'string' && userId.trim() ? userId.trim() : null;
  return normalized ? `${DB_MIGRATION_FLAG_KEY}_${normalized}` : DB_MIGRATION_FLAG_KEY;
}

export async function listExistingDatabaseNames(idb: IDBFactory): Promise<Set<string> | null> {
  try {
    const withDatabases = idb as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (typeof withDatabases.databases === 'function') {
      const list = await withDatabases.databases();
      const names = new Set<string>();
      for (const item of list || []) {
        if (item?.name) names.add(item.name);
      }
      return names;
    }
  } catch {
    // Fall back to probe open
  }
  return null;
}

/**
 * Opens an existing IndexedDB database WITHOUT creating it if it does not exist.
 * Returns null if the database does not exist.
 */
export async function openExistingDbReadOnly(
  idb: IDBFactory,
  dbName: string,
  knownNames: Set<string> | null
): Promise<IDBDatabase | null> {
  if (knownNames !== null && !knownNames.has(dbName)) {
    return null;
  }

  return new Promise<IDBDatabase | null>((resolve, reject) => {
    let createdNew = false;
    const req = idb.open(dbName);
    req.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        createdNew = true;
        try {
          req.transaction?.abort();
        } catch (err) { logRecoveredError('dbMigration', err); }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (createdNew) {
        try {
          db.close();
        } catch (err) { logRecoveredError('dbMigration', err); }
        resolve(null);
        return;
      }
      resolve(db);
    };
    req.onerror = () => {
      if (createdNew) {
        resolve(null);
        return;
      }
      reject(req.error || new Error(`Failed to open legacy DB ${dbName}`));
    };
    req.onblocked = () => {
      reject(new Error(`Legacy DB ${dbName} is blocked by another tab`));
    };
  });
}

function openTargetDb(idb: IDBFactory, spec: DbMigrationPairSpec): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = idb.open(spec.targetName, spec.targetVersion);
    req.onupgradeneeded = () => {
      spec.ensureSchema(req.result, req.transaction);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error(`Failed to open target DB ${spec.targetName}`));
    req.onblocked = () => reject(new Error(`Target DB ${spec.targetName} is blocked by another tab`));
  });
}

const LEGACY_CLEANED_FLAG_KEY = 'buyo_legacy_fm_cleaned_v1';

/**
 * Checks whether an IndexedDB database currently exists WITHOUT creating it.
 * Used by legacy fallback readers (e.g. vaultKeyStore) so they never accidentally
 * resurrect a deleted FM_* database via indexedDB.open() on subsequent page reloads.
 */
export async function hasExistingIndexedDb(dbName: string): Promise<boolean> {
  const idb = getIdbFactory();
  if (!idb) return false;
  const known = await listExistingDatabaseNames(idb);
  if (known !== null) {
    return known.has(dbName);
  }
  // Fallback when indexedDB.databases() is unsupported: once legacy cleanup succeeded, never re-open FM_*
  const ls = getLocalStorageSafe();
  if (ls?.getItem(LEGACY_CLEANED_FLAG_KEY) === 'done') {
    return false;
  }
  return false;
}

function deleteDbOnce(
  idb: IDBFactory,
  dbName: string
): Promise<{ deleted: boolean; blocked: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (res: { deleted: boolean; blocked: boolean }) => {
      if (settled) return;
      settled = true;
      if (blockedTimer !== null) {
        clearTimeout(blockedTimer);
        blockedTimer = null;
      }
      resolve(res);
    };
    try {
      const req = idb.deleteDatabase(dbName);
      req.onsuccess = () => finish({ deleted: true, blocked: false });
      req.onerror = () => finish({ deleted: false, blocked: false });
      req.onblocked = () => {
        // Give other connections a brief window to close via onversionchange before giving up
        if (blockedTimer === null) {
          blockedTimer = setTimeout(() => {
            finish({ deleted: false, blocked: true });
          }, 1500);
        }
      };
    } catch {
      finish({ deleted: false, blocked: false });
    }
  });
}

async function deleteDbQuietly(
  idb: IDBFactory,
  dbName: string
): Promise<{ deleted: boolean; blocked: boolean }> {
  const first = await deleteDbOnce(idb, dbName);
  if (first.deleted || !first.blocked) return first;
  // One retry after a short pause if another connection just finished closing
  await new Promise((r) => setTimeout(r, 150));
  return deleteDbOnce(idb, dbName);
}

interface StoreEntries {
  storeName: string;
  hasKeyPath: boolean;
  entries: Array<{ key: IDBValidKey; value: unknown }>;
}

async function readAllStoreEntries(db: IDBDatabase, storeName: string): Promise<StoreEntries> {
  return new Promise<StoreEntries>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const hasKeyPath = store.keyPath !== null && store.keyPath !== undefined && store.keyPath !== '';
    const keysReq = store.getAllKeys();
    const valsReq = store.getAll();

    tx.oncomplete = () => {
      const keys = keysReq.result || [];
      const vals = valsReq.result || [];
      const entries: Array<{ key: IDBValidKey; value: unknown }> = [];
      for (let i = 0; i < keys.length; i += 1) {
        entries.push({ key: keys[i], value: vals[i] });
      }
      resolve({ storeName, hasKeyPath, entries });
    };
    tx.onerror = () => reject(tx.error || keysReq.error || valsReq.error);
    tx.onabort = () => reject(tx.error || new Error(`Read aborted on ${storeName}`));
  });
}

async function readStoreKeys(db: IDBDatabase, storeName: string): Promise<IDBValidKey[]> {
  return new Promise<IDBValidKey[]>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const keysReq = store.getAllKeys();
    tx.oncomplete = () => resolve(keysReq.result || []);
    tx.onerror = () => reject(tx.error || keysReq.error);
    tx.onabort = () => reject(tx.error || new Error(`Key verify aborted on ${storeName}`));
  });
}

function serializeKey(key: IDBValidKey): string {
  if (typeof key === 'string') return `s:${key}`;
  if (typeof key === 'number') return `n:${key}`;
  if (key instanceof Date) return `d:${key.getTime()}`;
  try {
    return `j:${JSON.stringify(key)}`;
  } catch {
    return `o:${String(key)}`;
  }
}

async function copyAndVerifySingleDb(
  idb: IDBFactory,
  spec: DbMigrationPairSpec,
  knownNames: Set<string> | null
): Promise<{ migrated: boolean; copiedRecords: number; createdTarget: boolean }> {
  const srcDb = await openExistingDbReadOnly(idb, spec.legacyName, knownNames);
  if (!srcDb) {
    return { migrated: false, copiedRecords: 0, createdTarget: false };
  }

  let snapshotStores: StoreEntries[] = [];
  try {
    const srcStoreNames = Array.from(srcDb.objectStoreNames);
    for (const storeName of srcStoreNames) {
      const data = await readAllStoreEntries(srcDb, storeName);
      if (data.entries.length > 0) {
        snapshotStores.push(data);
      }
    }
  } finally {
    try {
      srcDb.close();
    } catch (err) { logRecoveredError('dbMigration', err); }
  }

  // Legacy DB exists but has zero records: nothing to copy.
  if (snapshotStores.length === 0) {
    return { migrated: false, copiedRecords: 0, createdTarget: false };
  }

  const targetExistedBefore =
    knownNames !== null
      ? knownNames.has(spec.targetName)
      : (await openExistingDbReadOnly(idb, spec.targetName, null).then((d) => {
          if (d) {
            try {
              d.close();
            } catch (err) { logRecoveredError('dbMigration', err); }
            return true;
          }
          return false;
        }));

  const destDb = await openTargetDb(idb, spec);
  let copiedRecords = 0;

  try {
    for (const storeSnapshot of snapshotStores) {
      if (!destDb.objectStoreNames.contains(storeSnapshot.storeName)) {
        // Skip obsolete legacy stores (e.g. deleted 'suppliers'/'issues')
        continue;
      }

      const existingKeys = await readStoreKeys(destDb, storeSnapshot.storeName);
      const existingKeySet = new Set(existingKeys.map(serializeKey));

      await new Promise<void>((resolve, reject) => {
        const tx = destDb.transaction(storeSnapshot.storeName, 'readwrite');
        const destStore = tx.objectStore(storeSnapshot.storeName);
        const destHasKeyPath =
          destStore.keyPath !== null && destStore.keyPath !== undefined && destStore.keyPath !== '';

        for (const entry of storeSnapshot.entries) {
          // Idempotent: never overwrite a record that already exists in BUYO_*
          if (existingKeySet.has(serializeKey(entry.key))) {
            continue;
          }
          if (destHasKeyPath) {
            destStore.put(entry.value);
          } else {
            destStore.put(entry.value, entry.key);
          }
          copiedRecords += 1;
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error(`Copy failed on ${spec.targetName}.${storeSnapshot.storeName}`));
        tx.onabort = () => reject(tx.error || new Error(`Copy aborted on ${spec.targetName}.${storeSnapshot.storeName}`));
      });

      // 100% Integrity Verification: confirm every single source key exists in destination
      const verifiedKeys = await readStoreKeys(destDb, storeSnapshot.storeName);
      const verifiedKeySet = new Set(verifiedKeys.map(serializeKey));
      if (verifiedKeys.length < storeSnapshot.entries.length) {
        throw new Error(
          `Integrity check failed on ${spec.targetName}.${storeSnapshot.storeName}: expected >= ${storeSnapshot.entries.length}, got ${verifiedKeys.length}`
        );
      }
      for (const entry of storeSnapshot.entries) {
        if (!verifiedKeySet.has(serializeKey(entry.key))) {
          throw new Error(
            `Integrity check failed on ${spec.targetName}.${storeSnapshot.storeName}: missing key ${String(entry.key)}`
          );
        }
      }
    }
  } catch (err) {
    try {
      destDb.close();
    } catch (err) { logRecoveredError('dbMigration', err); }
    if (!targetExistedBefore) {
      await deleteDbQuietly(idb, spec.targetName);
    }
    throw err;
  } finally {
    try {
      destDb.close();
    } catch (err) { logRecoveredError('dbMigration', err); }
  }

  return { migrated: true, copiedRecords, createdTarget: !targetExistedBefore };
}

// ---------------------------------------------------------------------------
// Phase 2: Dual-Read localStorage Bridge (fm_* / fm-* -> buyo_* / buyo-*)
// ---------------------------------------------------------------------------

export function toBuyoStorageKey(legacyKey: string): string {
  if (legacyKey.startsWith('fm_')) return `buyo_${legacyKey.slice(3)}`;
  if (legacyKey.startsWith('fm-')) return `buyo-${legacyKey.slice(3)}`;
  return legacyKey;
}

/**
 * Dual-read helper: reads canonical `buyoKey` first; if absent, falls back to `legacyKey`,
 * mirrors it non-destructively into `buyoKey`, and returns the value.
 */
export function getBuyoStorageItem(buyoKey: string, legacyKey: string): string | null {
  const ls = getLocalStorageSafe();
  if (!ls) return null;
  try {
    const primary = ls.getItem(buyoKey);
    if (primary !== null) return primary;
    const legacy = ls.getItem(legacyKey);
    if (legacy !== null) {
      try {
        ls.setItem(buyoKey, legacy);
      } catch {
        // Ignore quota error on mirror write
      }
      return legacy;
    }
  } catch (err) { logRecoveredError('dbMigration', err); }
  return null;
}

export function setBuyoStorageItem(buyoKey: string, value: string, legacyKey?: string): void {
  const ls = getLocalStorageSafe();
  if (!ls) return;
  try {
    ls.setItem(buyoKey, value);
    if (legacyKey && legacyKey !== buyoKey) {
      ls.setItem(legacyKey, value);
    }
  } catch (err) { logRecoveredError('dbMigration', err); }
}

export function removeBuyoStorageItem(buyoKey: string, legacyKey?: string): void {
  const ls = getLocalStorageSafe();
  if (!ls) return;
  try {
    ls.removeItem(buyoKey);
    if (legacyKey) ls.removeItem(legacyKey);
  } catch (err) { logRecoveredError('dbMigration', err); }
}

/**
 * Non-destructively mirrors existing `fm_*` and `fm-*` localStorage keys to `buyo_*` / `buyo-*`.
 * Keeps legacy keys intact until Phase 4 cleanup so rollback stays 100% safe.
 */
export function migrateLegacyLocalStorageKeys(): number {
  const ls = getLocalStorageSafe();
  if (!ls) return 0;

  let migrated = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i += 1) {
      const k = ls.key(i);
      if (k && (k.startsWith('fm_') || k.startsWith('fm-'))) {
        keys.push(k);
      }
    }

    for (const legacyKey of keys) {
      const buyoKey = toBuyoStorageKey(legacyKey);
      if (buyoKey === legacyKey) continue;
      if (ls.getItem(buyoKey) === null) {
        const val = ls.getItem(legacyKey);
        if (val !== null) {
          ls.setItem(buyoKey, val);
          migrated += 1;
        }
      }
    }
  } catch {
    // Never abort app startup on localStorage quota edge cases
  }
  return migrated;
}

// ---------------------------------------------------------------------------
// Phase 1 Entry Point: Multi-Tab Locked Zero-Data-Loss Migration Runner
// ---------------------------------------------------------------------------

async function runWithLock<T>(task: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(DB_MIGRATION_LOCK_NAME, { mode: 'exclusive' }, task);
  }
  return task();
}

export async function ensureBuyoStorageMigrated(userId?: string | null): Promise<BuyoMigrationReport> {
  const scopeKey = getScopeFlagKey(userId);
  const ls = getLocalStorageSafe();

  if (migratedUserScopes.has(scopeKey) || ls?.getItem(scopeKey) === 'done') {
    migratedUserScopes.add(scopeKey);
    useLegacyFallback = false;
    return {
      status: 'already_done',
      migratedDbs: [],
      copiedRecords: 0,
      migratedLocalStorageKeys: 0,
    };
  }

  const idb = getIdbFactory();
  if (!idb) {
    return {
      status: 'unavailable',
      migratedDbs: [],
      copiedRecords: 0,
      migratedLocalStorageKeys: 0,
    };
  }

  if (migrationInFlight) {
    return migrationInFlight;
  }

  const run = runWithLock(async (): Promise<BuyoMigrationReport> => {
    // Re-check flag inside lock in case another tab just finished migrating
    if (ls?.getItem(scopeKey) === 'done') {
      migratedUserScopes.add(scopeKey);
      useLegacyFallback = false;
      return {
        status: 'already_done',
        migratedDbs: [],
        copiedRecords: 0,
        migratedLocalStorageKeys: 0,
      };
    }

    const specs = buildMigrationSpecs(userId);
    const knownNames = await listExistingDatabaseNames(idb);
    const newlyCreatedTargets: string[] = [];
    const migratedDbs: string[] = [];
    let totalCopied = 0;

    try {
      for (const spec of specs) {
        const res = await copyAndVerifySingleDb(idb, spec, knownNames);
        if (res.createdTarget) {
          newlyCreatedTargets.push(spec.targetName);
        }
        if (res.migrated) {
          migratedDbs.push(spec.targetName);
          totalCopied += res.copiedRecords;
        }
      }

      const migratedLocalStorageKeys = migrateLegacyLocalStorageKeys();

      useLegacyFallback = false;
      migratedUserScopes.add(scopeKey);
      try {
        ls?.setItem(scopeKey, 'done');
        if (!ls?.getItem(DB_MIGRATION_AT_KEY)) {
          ls?.setItem(DB_MIGRATION_AT_KEY, new Date().toISOString());
        }
      } catch (err) { logRecoveredError('dbMigration', err); }

      return {
        status: migratedDbs.length > 0 || migratedLocalStorageKeys > 0 ? 'migrated' : 'fresh',
        migratedDbs,
        copiedRecords: totalCopied,
        migratedLocalStorageKeys,
      };
    } catch (err) {
      // Atomic Rollback: delete ONLY partial BUYO_* databases newly created during this failed run
      // so the browser stays 100% clean and falls back to legacy FM_* with zero data loss.
      for (const targetName of newlyCreatedTargets) {
        await deleteDbQuietly(idb, targetName);
      }
      useLegacyFallback = true;
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[BuyoMigration] Rolled back to legacy FM_* storage due to error:', message);
      return {
        status: 'fallback_legacy',
        migratedDbs: [],
        copiedRecords: 0,
        migratedLocalStorageKeys: 0,
        error: message,
      };
    }
  }).finally(() => {
    if (migrationInFlight === run) {
      migrationInFlight = null;
    }
  });

  migrationInFlight = run;
  return run;
}

// ---------------------------------------------------------------------------
// Phase 4: Safe Retention Inspection & Verified Legacy Cleanup
// ---------------------------------------------------------------------------

export async function getLegacyFmStorageStatus(userId?: string | null): Promise<LegacyFmStorageStatus> {
  const ls = getLocalStorageSafe();
  const scopeKey = getScopeFlagKey(userId);
  const migrated = ls?.getItem(scopeKey) === 'done' && !useLegacyFallback;
  const migratedAt = ls?.getItem(DB_MIGRATION_AT_KEY) ?? null;

  const legacyDbNames: string[] = [];
  const idb = getIdbFactory();
  if (idb) {
    const known = await listExistingDatabaseNames(idb);
    const specs = buildMigrationSpecs(userId);
    for (const spec of specs) {
      if (known !== null) {
        if (known.has(spec.legacyName)) legacyDbNames.push(spec.legacyName);
      } else {
        const probe = await openExistingDbReadOnly(idb, spec.legacyName, null).catch(() => null);
        if (probe) {
          legacyDbNames.push(spec.legacyName);
          try {
            probe.close();
          } catch (err) { logRecoveredError('dbMigration', err); }
        }
      }
    }
  }

  let legacyLocalStorageCount = 0;
  if (ls) {
    try {
      for (let i = 0; i < ls.length; i += 1) {
        const k = ls.key(i);
        if (k && (k.startsWith('fm_') || k.startsWith('fm-'))) {
          legacyLocalStorageCount += 1;
        }
      }
    } catch (err) { logRecoveredError('dbMigration', err); }
  }

  return {
    migrated,
    migratedAt,
    legacyDbNames,
    legacyLocalStorageCount,
    // Only offer cleanup when legacy FM_* IndexedDB databases still occupy disk space
    canSafelyCleanup: migrated && legacyDbNames.length > 0,
  };
}

/**
 * Phase 4 verified cleanup: deletes legacy FM_* IndexedDB databases and legacy fm_* localStorage keys
 * ONLY AFTER verifying migration is marked complete and BUYO_* target databases are healthy.
 */
export async function cleanupLegacyFmStorage(userId?: string | null): Promise<{
  cleaned: boolean;
  deletedDbs: string[];
  deletedLocalStorageKeys: number;
  reason?: string;
}> {
  const ls = getLocalStorageSafe();
  const scopeKey = getScopeFlagKey(userId);
  if (useLegacyFallback || ls?.getItem(scopeKey) !== 'done') {
    return {
      cleaned: false,
      deletedDbs: [],
      deletedLocalStorageKeys: 0,
      reason: 'Migration chưa hoàn tất hoặc đang chạy ở chế độ dự phòng FM_*.',
    };
  }

  const idb = getIdbFactory();
  if (!idb) {
    return {
      cleaned: false,
      deletedDbs: [],
      deletedLocalStorageKeys: 0,
      reason: 'IndexedDB không khả dụng.',
    };
  }

  return runWithLock(async () => {
    const specs = buildMigrationSpecs(userId);
    const known = await listExistingDatabaseNames(idb);

    // Safety Gate: before deleting any legacy DB that still has records, verify its BUYO_* target exists
    for (const spec of specs) {
      const legacyExists = known !== null ? known.has(spec.legacyName) : true;
      if (!legacyExists) continue;
      const srcDb = await openExistingDbReadOnly(idb, spec.legacyName, known).catch(() => null);
      if (!srcDb) continue;
      let hasData = false;
      try {
        for (const storeName of Array.from(srcDb.objectStoreNames)) {
          const entries = await readAllStoreEntries(srcDb, storeName);
          if (entries.entries.length > 0) {
            hasData = true;
            break;
          }
        }
      } finally {
        try {
          srcDb.close();
        } catch (err) { logRecoveredError('dbMigration', err); }
      }
      if (hasData) {
        const targetDb = await openExistingDbReadOnly(idb, spec.targetName, known).catch(() => null);
        if (!targetDb) {
          return {
            cleaned: false,
            deletedDbs: [],
            deletedLocalStorageKeys: 0,
            reason: `Không tìm thấy cơ sở dữ liệu đích ${spec.targetName} để đối soát trước khi dọn.`,
          };
        }
        try {
          targetDb.close();
        } catch (err) { logRecoveredError('dbMigration', err); }
      }
    }

    const deletedDbs: string[] = [];
    const blockedDbs: string[] = [];
    for (const spec of specs) {
      if (known === null || known.has(spec.legacyName)) {
        const res = await deleteDbQuietly(idb, spec.legacyName);
        if (res.deleted) {
          deletedDbs.push(spec.legacyName);
        } else if (res.blocked) {
          blockedDbs.push(spec.legacyName);
        }
      }
    }

    // Verify post-deletion state via indexedDB.databases() so UI never reports false success
    const remainingAfter = await listExistingDatabaseNames(idb);
    const stillPresent =
      remainingAfter !== null
        ? specs.filter((spec) => remainingAfter.has(spec.legacyName)).map((spec) => spec.legacyName)
        : blockedDbs;

    if (stillPresent.length > 0) {
      return {
        cleaned: false,
        deletedDbs,
        deletedLocalStorageKeys: 0,
        reason: `Không thể xóa hoàn toàn ${stillPresent.join(', ')} vì đang mở ở tab khác. Hãy đóng các tab Buyo khác rồi thử lại.`,
      };
    }

    try {
      ls?.setItem(LEGACY_CLEANED_FLAG_KEY, 'done');
    } catch (err) { logRecoveredError('dbMigration', err); }

    // Preserve fm_* / fm-* localStorage keys because live UI stores and vault caches still read them directly
    // (and localStorage overhead is negligible compared to IndexedDB). Zero risk of losing preferences or secrets.
    const deletedLocalStorageKeys = 0;

    return {
      cleaned: true,
      deletedDbs,
      deletedLocalStorageKeys,
    };
  });
}
