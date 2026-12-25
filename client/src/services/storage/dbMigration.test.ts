/**
 * Regression & Fault-Injection Test Suite for Buyo Storage Migration Engine (FM_* -> BUYO_*)
 * Verifies Zero-Data-Loss guarantees across all 4 phases:
 *  1. Fresh user: 0 legacy FM_* DBs created, immediate BUYO_* resolution.
 *  2. Existing user: atomic copy + 100% parity across all 5 FM_* DBs (8 workspace stores, Blobs,
 *     out-of-line keys) + fm_* localStorage mirror while preserving FM_* intact.
 *  3. Fault injection (QuotaExceededError mid-copy): rolls back newly created partial BUYO_* DBs
 *     and falls back transparently to FM_* with zero data loss.
 *  4. Idempotency: re-running migration never duplicates or overwrites newer BUYO_* records.
 *  5. Phase 4 cleanup guardrails: blocks cleanup when unverified/fallback, deletes ONLY legacy
 *     FM_* IndexedDBs when verified, never touches BUYO_* or active localStorage keys.
 *  6. Dual-read localStorage bridge (getBuyoStorageItem / setBuyoStorageItem / removeBuyoStorageItem).
 */

import {
  BUYO_DB_NAMES,
  LEGACY_FM_DB_NAMES,
  DB_MIGRATION_FLAG_KEY,
  ensureBuyoStorageMigrated,
  getBuyoStorageItem,
  setBuyoStorageItem,
  removeBuyoStorageItem,
  resolveWorkspaceDbBaseName,
  resolveSnapshotDbName,
  resolveVaultKeyDbName,
  resolveLocalBackupHandleDbName,
  resolveLiveTextCacheDbName,
  getLegacyFmStorageStatus,
  cleanupLegacyFmStorage,
  resetMigrationRuntimeStateForTests,
  ensureWorkspaceSchema,
} from './dbMigration';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

// ---------------------------------------------------------------------------
// Lightweight In-Memory IndexedDB + localStorage Simulator with Fault Injection
// ---------------------------------------------------------------------------

interface StoreData {
  keyPath: string | null;
  indexes: Set<string>;
  records: Map<string, { key: unknown; value: unknown }>;
}

interface DbData {
  name: string;
  version: number;
  stores: Map<string, StoreData>;
}

function createFakeLocalStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
  return { storage, map };
}

function createFakeIndexedDb() {
  const databases = new Map<string, DbData>();
  let failPutOnDb: { dbName: string; storeName?: string; error: Error } | null = null;

  function makeRequest<T>(executor: (req: any) => void): IDBRequest<T> {
    const req: any = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => executor(req));
    return req as IDBRequest<T>;
  }

  function makeDomStringList(names: string[]): DOMStringList {
    const arr = [...names] as any;
    arr.contains = (s: string) => names.includes(s);
    arr.item = (i: number) => names[i] ?? null;
    return arr as DOMStringList;
  }

  function wrapDb(dbData: DbData): IDBDatabase {
    const dbObj: any = {
      name: dbData.name,
      get version() {
        return dbData.version;
      },
      get objectStoreNames() {
        return makeDomStringList(Array.from(dbData.stores.keys()));
      },
      createObjectStore(name: string, options?: { keyPath?: string }) {
        const storeData: StoreData = {
          keyPath: options?.keyPath ?? null,
          indexes: new Set<string>(),
          records: new Map(),
        };
        dbData.stores.set(name, storeData);
        return {
          name,
          keyPath: storeData.keyPath,
          get indexNames() {
            return makeDomStringList(Array.from(storeData.indexes));
          },
          createIndex(idxName: string) {
            storeData.indexes.add(idxName);
          },
        };
      },
      deleteObjectStore(name: string) {
        dbData.stores.delete(name);
      },
      transaction(storeNames: string | string[], _mode?: IDBTransactionMode) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        for (const n of names) {
          if (!dbData.stores.has(n)) {
            throw new Error(`Object store not found: ${n}`);
          }
        }
        const tx: any = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          aborted: false,
          pending: 0,
          maybeFinish() {
            if (tx.pending === 0 && !tx.aborted) {
              queueMicrotask(() => {
                if (!tx.aborted && tx.oncomplete) tx.oncomplete({ target: tx });
              });
            }
          },
          objectStore(storeName: string) {
            const storeData = dbData.stores.get(storeName);
            if (!storeData) throw new Error(`Object store missing: ${storeName}`);
            return {
              name: storeName,
              keyPath: storeData.keyPath,
              get indexNames() {
                return makeDomStringList(Array.from(storeData.indexes));
              },
              createIndex(idxName: string) {
                storeData.indexes.add(idxName);
              },
              put(value: any, key?: unknown) {
                tx.pending += 1;
                return makeRequest((req) => {
                  if (
                    failPutOnDb &&
                    failPutOnDb.dbName === dbData.name &&
                    (!failPutOnDb.storeName || failPutOnDb.storeName === storeName)
                  ) {
                    const err = failPutOnDb.error;
                    req.error = err;
                    tx.error = err;
                    tx.aborted = true;
                    req.onerror?.({ target: req });
                    tx.onerror?.({ target: tx });
                    return;
                  }
                  const effectiveKey =
                    storeData.keyPath !== null ? value?.[storeData.keyPath] : key;
                  const mapKey = String(effectiveKey);
                  storeData.records.set(mapKey, { key: effectiveKey, value });
                  req.result = effectiveKey;
                  req.onsuccess?.({ target: req });
                  tx.pending -= 1;
                  tx.maybeFinish();
                });
              },
              get(key: unknown) {
                tx.pending += 1;
                return makeRequest((req) => {
                  req.result = storeData.records.get(String(key))?.value;
                  req.onsuccess?.({ target: req });
                  tx.pending -= 1;
                  tx.maybeFinish();
                });
              },
              getAll() {
                tx.pending += 1;
                return makeRequest((req) => {
                  req.result = Array.from(storeData.records.values()).map((r) => r.value);
                  req.onsuccess?.({ target: req });
                  tx.pending -= 1;
                  tx.maybeFinish();
                });
              },
              getAllKeys() {
                tx.pending += 1;
                return makeRequest((req) => {
                  req.result = Array.from(storeData.records.values()).map((r) => r.key);
                  req.onsuccess?.({ target: req });
                  tx.pending -= 1;
                  tx.maybeFinish();
                });
              },
              count() {
                tx.pending += 1;
                return makeRequest((req) => {
                  req.result = storeData.records.size;
                  req.onsuccess?.({ target: req });
                  tx.pending -= 1;
                  tx.maybeFinish();
                });
              },
              openCursor() {
                tx.pending += 1;
                const entries = Array.from(storeData.records.values());
                let idx = 0;
                const req: any = { result: null, error: null, onsuccess: null, onerror: null };
                const step = () => {
                  if (idx < entries.length) {
                    const entry = entries[idx];
                    idx += 1;
                    req.result = {
                      key: entry.key,
                      primaryKey: entry.key,
                      value: entry.value,
                      continue() {
                        queueMicrotask(step);
                      },
                    };
                    req.onsuccess?.({ target: req });
                  } else {
                    req.result = null;
                    req.onsuccess?.({ target: req });
                    tx.pending -= 1;
                    tx.maybeFinish();
                  }
                };
                queueMicrotask(step);
                return req;
              },
            };
          },
        };
        return tx;
      },
      close() {},
      onversionchange: null,
      onclose: null,
      onerror: null,
    };
    return dbObj as IDBDatabase;
  }

  const factory: any = {
    async databases() {
      return Array.from(databases.values()).map((d) => ({ name: d.name, version: d.version }));
    },
    open(name: string, version?: number) {
      const req: any = {
        result: null,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const existing = databases.get(name);
        let dbData = existing;
        let needsUpgrade = false;
        if (!dbData) {
          dbData = { name, version: version ?? 1, stores: new Map() };
          databases.set(name, dbData);
          needsUpgrade = true;
        } else if (version !== undefined && version > dbData.version) {
          dbData.version = version;
          needsUpgrade = true;
        }
        const wrapped = wrapDb(dbData);
        req.result = wrapped;
        if (needsUpgrade && req.onupgradeneeded) {
          req.transaction = {
            objectStore(storeName: string) {
              const storeData = dbData!.stores.get(storeName);
              return {
                name: storeName,
                get indexNames() {
                  return makeDomStringList(Array.from(storeData?.indexes ?? []));
                },
                createIndex(idxName: string) {
                  storeData?.indexes.add(idxName);
                },
              };
            },
          };
          req.onupgradeneeded({ target: req });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    deleteDatabase(name: string) {
      const req: any = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        databases.delete(name);
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };

  return {
    factory: factory as IDBFactory,
    databases,
    setFailPut(cfg: { dbName: string; storeName?: string; error: Error } | null) {
      failPutOnDb = cfg;
    },
    seedDb(name: string, version: number, stores: Record<string, { keyPath: string | null; items: Array<{ key?: unknown; value: any }> }>) {
      const dbData: DbData = { name, version, stores: new Map() };
      for (const [storeName, cfg] of Object.entries(stores)) {
        const storeData: StoreData = { keyPath: cfg.keyPath, indexes: new Set(), records: new Map() };
        for (const item of cfg.items) {
          const k = cfg.keyPath !== null ? item.value[cfg.keyPath] : item.key;
          storeData.records.set(String(k), { key: k, value: item.value });
        }
        dbData.stores.set(storeName, storeData);
      }
      databases.set(name, dbData);
    },
  };
}

function installGlobals(idb: IDBFactory, ls: Storage) {
  const prevIdb = (globalThis as any).indexedDB;
  const prevLs = (globalThis as any).localStorage;
  (globalThis as any).indexedDB = idb;
  (globalThis as any).localStorage = ls;
  return () => {
    (globalThis as any).indexedDB = prevIdb;
    (globalThis as any).localStorage = prevLs;
  };
}

// ---------------------------------------------------------------------------
// Test Scenarios
// ---------------------------------------------------------------------------

async function runTests(): Promise<void> {
  // Scenario 1: Fresh user creates NO legacy FM_* DBs and resolves straight to BUYO_*
  {
    resetMigrationRuntimeStateForTests();
    const fakeIdb = createFakeIndexedDb();
    const fakeLs = createFakeLocalStorage();
    const restore = installGlobals(fakeIdb.factory, fakeLs.storage);
    try {
      const report = await ensureBuyoStorageMigrated();
      assert(report.status === 'fresh', `1.1 Expected fresh status, got ${report.status}`);
      assert(fakeIdb.databases.size === 0, '1.2 Fresh user must not create any empty FM_* or BUYO_* DBs during migration');
      assert(resolveWorkspaceDbBaseName() === BUYO_DB_NAMES.WORKSPACE, '1.3 Workspace resolves to BUYO_WORKSPACE_DB');
      assert(resolveSnapshotDbName() === BUYO_DB_NAMES.AUTO_SNAPSHOTS, '1.4 Snapshots resolve to BUYO_AUTO_SNAPSHOTS_DB');
      assert(resolveVaultKeyDbName() === BUYO_DB_NAMES.VAULT_KEYS, '1.5 Vault keys resolve to BUYO_VAULT_KEYS');
      assert(resolveLocalBackupHandleDbName() === BUYO_DB_NAMES.LOCAL_BACKUP_HANDLE, '1.6 Backup handle resolves to BUYO_LOCAL_BACKUP_HANDLE_DB');
      assert(resolveLiveTextCacheDbName() === BUYO_DB_NAMES.LIVE_TEXT_CACHE, '1.7 Live text cache resolves to buyo_live_text_cache');
      assert(fakeLs.storage.getItem(DB_MIGRATION_FLAG_KEY) === 'done', '1.8 Migration flag set to done');
    } finally {
      restore();
    }
  }

  // Scenario 2: Existing user migrates all 5 FM_* DBs + Blobs + out-of-line keys + localStorage with 100% parity
  {
    resetMigrationRuntimeStateForTests();
    const fakeIdb = createFakeIndexedDb();
    const fakeLs = createFakeLocalStorage();
    const blobSample = new Blob(['PDF-BINARY-CONTENT'], { type: 'application/pdf' });

    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.WORKSPACE, 7, {
      links: { keyPath: 'id', items: [{ value: { id: 'l1', title: 'SAP Portal' } }] },
      accounts: { keyPath: 'id', items: [{ value: { id: 'a1', software: 'SAP', username: 'buyer' } }] },
      stores: { keyPath: 'id', items: [{ value: { id: 's1', storeCode: 'FM01' } }] },
      activities: { keyPath: 'id', items: [{ value: { id: 'act1', timestamp: '2026-12-23T00:00:00Z' } }] },
      notes: { keyPath: 'id', items: [{ value: { id: 'n1', title: 'Ghi chú HĐ', content: '<p>Test</p>' } }] },
      attachments: { keyPath: 'id', items: [{ value: { id: 'att1', blob: blobSample, hash: 'abc123' } }] },
      purchase_orders: { keyPath: 'id', items: [{ value: { id: 'po1', poNumber: '122879' } }] },
      po_files: { keyPath: 'id', items: [{ value: { id: 'pf1', poId: 'po1', blob: blobSample } }] },
    });
    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.AUTO_SNAPSHOTS, 1, {
      snapshots: { keyPath: 'id', items: [{ value: { id: 'snap1', payload: 'fmv2:cipher' } }] },
    });
    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.VAULT_KEYS, 1, {
      keys: {
        keyPath: null,
        items: [
          { key: 'master_key', value: { type: 'secret', algo: 'AES-GCM' } },
          { key: 'wrapped_master_key', value: { version: 2, wrapped: 'b64' } },
        ],
      },
    });
    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.LOCAL_BACKUP_HANDLE, 1, {
      handles: { keyPath: null, items: [{ key: 'primary', value: { kind: 'directory', name: 'BuyoBackups' } }] },
    });
    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.LIVE_TEXT_CACHE, 1, {
      entries: { keyPath: 'cacheKey', items: [{ value: { cacheKey: 'v13::100::abc', lastAccessedAt: 12345 } }] },
    });

    fakeLs.storage.setItem('fm-ui-preferences', '{"state":{"theme":"dark"}}');
    fakeLs.storage.setItem('fm_company_profile', '{"name":"Buyo Co"}');

    const restore = installGlobals(fakeIdb.factory, fakeLs.storage);
    try {
      const report = await ensureBuyoStorageMigrated();
      assert(report.status === 'migrated', `2.1 Expected migrated status, got ${report.status}`);
      assert(report.migratedDbs.length === 5, `2.2 Expected 5 migrated DBs, got ${report.migratedDbs.length}`);
      assert(report.copiedRecords === 13, `2.3 Expected 13 copied records, got ${report.copiedRecords}`);
      assert(report.migratedLocalStorageKeys === 2, `2.4 Expected 2 localStorage keys mirrored, got ${report.migratedLocalStorageKeys}`);

      // Verify target BUYO_* DBs have exact data including Blob and out-of-line keys
      const targetWs = fakeIdb.databases.get(BUYO_DB_NAMES.WORKSPACE);
      assert(targetWs?.stores.get('purchase_orders')?.records.get('po1')?.value, '2.5 PO record copied');
      const copiedPoFile = targetWs?.stores.get('po_files')?.records.get('pf1')?.value as any;
      assert(copiedPoFile?.blob instanceof Blob, '2.6 Blob preserved intact across migration');

      const targetVault = fakeIdb.databases.get(BUYO_DB_NAMES.VAULT_KEYS);
      assert(targetVault?.stores.get('keys')?.records.has('master_key'), '2.7 Out-of-line master_key preserved');
      assert(targetVault?.stores.get('keys')?.records.has('wrapped_master_key'), '2.8 Out-of-line wrapped_master_key preserved');

      const targetHandle = fakeIdb.databases.get(BUYO_DB_NAMES.LOCAL_BACKUP_HANDLE);
      assert((targetHandle?.stores.get('handles')?.records.get('primary')?.value as any)?.name === 'BuyoBackups', '2.9 Directory handle preserved');

      // Verify legacy FM_* DBs remain untouched as Phase 4 safety net
      assert(fakeIdb.databases.has(LEGACY_FM_DB_NAMES.WORKSPACE), '2.10 Legacy FM_WORKSPACE_DB retained untouched');
      assert(fakeLs.storage.getItem('buyo-ui-preferences') === '{"state":{"theme":"dark"}}', '2.11 buyo-ui-preferences mirrored');
      assert(fakeLs.storage.getItem('fm-ui-preferences') === '{"state":{"theme":"dark"}}', '2.12 fm-ui-preferences kept intact');

      // Scenario 4: Idempotent re-run must not duplicate or overwrite newer BUYO_* records
      targetWs?.stores.get('notes')?.records.set('n1', {
        key: 'n1',
        value: { id: 'n1', title: 'Updated in BUYO', content: '<p>New</p>' },
      });
      const secondRun = await ensureBuyoStorageMigrated();
      assert(secondRun.status === 'already_done', '4.1 Re-run returns already_done immediately');
      assert(
        (targetWs?.stores.get('notes')?.records.get('n1')?.value as any)?.title === 'Updated in BUYO',
        '4.2 Re-run never overwrites newer BUYO_* data'
      );

      // Scenario 5: Phase 4 verified cleanup
      const statusBefore = await getLegacyFmStorageStatus();
      assert(statusBefore.canSafelyCleanup === true && statusBefore.legacyDbNames.length === 5, '5.1 Phase 4 detects 5 legacy FM_* DBs ready for safe cleanup');

      const cleanupRes = await cleanupLegacyFmStorage();
      assert(cleanupRes.cleaned === true, '5.2 Phase 4 cleanup succeeds when verified');
      assert(cleanupRes.deletedDbs.length === 5, '5.3 All 5 legacy FM_* IndexedDBs deleted');
      assert(cleanupRes.deletedLocalStorageKeys === 0, '5.4 Active fm_* localStorage keys preserved safely');
      assert(!fakeIdb.databases.has(LEGACY_FM_DB_NAMES.WORKSPACE), '5.5 Legacy FM_WORKSPACE_DB removed');
      assert(fakeIdb.databases.has(BUYO_DB_NAMES.WORKSPACE), '5.6 Canonical BUYO_WORKSPACE_DB untouched after cleanup');
      assert(fakeLs.storage.getItem('fm-ui-preferences') !== null, '5.7 Live fm-ui-preferences still intact');

      const statusAfter = await getLegacyFmStorageStatus();
      assert(statusAfter.canSafelyCleanup === false && statusAfter.legacyDbNames.length === 0, '5.8 Cleanup UI hides once legacy DBs are cleared');

      // Regression guard: reading a missing vault key slot after F5 must NEVER resurrect FM_VAULT_KEYS
      const { getVaultKeyRecord, VAULT_KEY_SLOTS } = await import('./vaultKeyStore');
      const missingRecovery = await getVaultKeyRecord(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);
      assert(missingRecovery === null, '5.9 Missing recovery_wrapped_master_key returns null cleanly');
      assert(!fakeIdb.databases.has(LEGACY_FM_DB_NAMES.VAULT_KEYS), '5.10 Reading missing vault key never resurrects FM_VAULT_KEYS');
      const statusAfterVaultRead = await getLegacyFmStorageStatus();
      assert(statusAfterVaultRead.legacyDbNames.length === 0, '5.11 Legacy FM_* count stays 0 after simulated reload');
    } finally {
      restore();
    }
  }

  // Scenario 3: Fault injection (QuotaExceededError mid-copy) triggers atomic rollback + legacy fallback
  {
    resetMigrationRuntimeStateForTests();
    const fakeIdb = createFakeIndexedDb();
    const fakeLs = createFakeLocalStorage();

    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.WORKSPACE, 7, {
      notes: { keyPath: 'id', items: [{ value: { id: 'n1', title: 'Important Note' } }] },
      po_files: { keyPath: 'id', items: [{ value: { id: 'pf1', poId: 'po1' } }] },
    });
    fakeIdb.seedDb(LEGACY_FM_DB_NAMES.AUTO_SNAPSHOTS, 1, {
      snapshots: { keyPath: 'id', items: [{ value: { id: 'snap1', payload: 'cipher' } }] },
    });

    const quotaErr = new Error('QuotaExceededError: disk full');
    quotaErr.name = 'QuotaExceededError';
    fakeIdb.setFailPut({ dbName: BUYO_DB_NAMES.AUTO_SNAPSHOTS, error: quotaErr });

    const restore = installGlobals(fakeIdb.factory, fakeLs.storage);
    try {
      const report = await ensureBuyoStorageMigrated();
      assert(report.status === 'fallback_legacy', `3.1 Expected fallback_legacy on QuotaExceededError, got ${report.status}`);
      assert(!fakeIdb.databases.has(BUYO_DB_NAMES.WORKSPACE), '3.2 Partial newly created BUYO_WORKSPACE_DB rolled back cleanly');
      assert(!fakeIdb.databases.has(BUYO_DB_NAMES.AUTO_SNAPSHOTS), '3.3 Failed BUYO_AUTO_SNAPSHOTS_DB rolled back cleanly');
      assert(fakeIdb.databases.has(LEGACY_FM_DB_NAMES.WORKSPACE), '3.4 Legacy FM_WORKSPACE_DB 100% intact');
      assert(resolveWorkspaceDbBaseName() === LEGACY_FM_DB_NAMES.WORKSPACE, '3.5 Runtime transparently falls back to FM_WORKSPACE_DB');
      assert(fakeLs.storage.getItem(DB_MIGRATION_FLAG_KEY) === null, '3.6 Migration flag NOT set on failure');

      // Cleanup guardrail MUST block deletion in fallback mode
      const blockedCleanup = await cleanupLegacyFmStorage();
      assert(blockedCleanup.cleaned === false, '3.7 Phase 4 cleanup blocked when in fallback_legacy mode');
      assert(fakeIdb.databases.has(LEGACY_FM_DB_NAMES.WORKSPACE), '3.8 Legacy DB untouched after blocked cleanup');
    } finally {
      restore();
    }
  }

  // Scenario 6: Dual-read localStorage bridge
  {
    resetMigrationRuntimeStateForTests();
    const fakeIdb = createFakeIndexedDb();
    const fakeLs = createFakeLocalStorage();
    const restore = installGlobals(fakeIdb.factory, fakeLs.storage);
    try {
      fakeLs.storage.setItem('fm_demo_flag', 'legacy_val');
      assert(getBuyoStorageItem('buyo_demo_flag', 'fm_demo_flag') === 'legacy_val', '6.1 Reads legacy key when buyo key absent');
      setBuyoStorageItem('buyo_demo_flag', 'new_val', 'fm_demo_flag');
      assert(getBuyoStorageItem('buyo_demo_flag', 'fm_demo_flag') === 'new_val', '6.2 Prefers buyo key once written');
      assert(fakeLs.storage.getItem('fm_demo_flag') === 'new_val', '6.3 Mirrors write to legacy key for backward compatibility');
      removeBuyoStorageItem('buyo_demo_flag', 'fm_demo_flag');
      assert(getBuyoStorageItem('buyo_demo_flag', 'fm_demo_flag') === null, '6.4 Removes both keys cleanly');
    } finally {
      restore();
    }
  }

  // Scenario 7: Workspace DB v8 -> v9 upgrade cleanly drops legacy scanned_docs & scanned_pages without touching any other store
  {
    resetMigrationRuntimeStateForTests();
    const fakeIdb = createFakeIndexedDb();
    const fakeLs = createFakeLocalStorage();
    fakeLs.storage.setItem(DB_MIGRATION_FLAG_KEY, 'done');
    fakeIdb.seedDb(BUYO_DB_NAMES.WORKSPACE, 8, {
      links: { keyPath: 'id', items: [{ value: { id: 'l1', hangMuc: 'Portal', link: 'https://buyo.app' } }] },
      accounts: { keyPath: 'id', items: [{ value: { id: 'a1', software: 'SAP', username: 'admin' } }] },
      stores: { keyPath: 'id', items: [{ value: { id: 's1', storeCode: 'FM01', address: 'HCMC' } }] },
      activities: { keyPath: 'id', items: [{ value: { id: 'act1', action: 'create' } }] },
      notes: { keyPath: 'id', items: [{ value: { id: 'n1', title: 'Keep Me' } }] },
      attachments: { keyPath: 'id', items: [{ value: { id: 'att1', name: 'doc.pdf' } }] },
      purchase_orders: { keyPath: 'id', items: [{ value: { id: 'po1', poNumber: 'PO-124442' } }] },
      po_files: { keyPath: 'id', items: [{ value: { id: 'pf1', poId: 'po1' } }] },
      scanned_docs: { keyPath: 'id', items: [{ value: { id: 'sdoc1', title: 'Legacy Scan' } }] },
      scanned_pages: { keyPath: 'id', items: [{ value: { id: 'spage1', docId: 'sdoc1' } }] },
    });
    const restore = installGlobals(fakeIdb.factory, fakeLs.storage);
    try {
      const upgradedDb = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = fakeIdb.factory.open(BUYO_DB_NAMES.WORKSPACE, 9);
        req.onupgradeneeded = () => {
          ensureWorkspaceSchema(req.result, req.transaction);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        assert(upgradedDb.version === 9, `7.1 Expected DB version 9, got ${upgradedDb.version}`);
        assert(!upgradedDb.objectStoreNames.contains('scanned_docs'), '7.2 Legacy scanned_docs store deleted on v8->v9 upgrade');
        assert(!upgradedDb.objectStoreNames.contains('scanned_pages'), '7.3 Legacy scanned_pages store deleted on v8->v9 upgrade');
        assert(upgradedDb.objectStoreNames.contains('po_folders'), '7.4 PO Project Folders store created on schema upgrade');
        const preservedStores = ['links', 'accounts', 'stores', 'activities', 'notes', 'attachments', 'purchase_orders', 'po_files'];
        const dbSnap = fakeIdb.databases.get(BUYO_DB_NAMES.WORKSPACE);
        for (const storeName of preservedStores) {
          assert(upgradedDb.objectStoreNames.contains(storeName), `7.5 Store ${storeName} preserved on upgrade`);
          assert((dbSnap?.stores.get(storeName)?.records.size ?? 0) === 1, `7.6 Store ${storeName} record intact after upgrade`);
        }
      } finally {
        upgradedDb.close();
      }
    } finally {
      restore();
    }
  }

  console.log('✅ All 7 Zero-Data-Loss DB migration & v10 po_folders upgrade scenarios passed!');
}

runTests().catch((err) => {
  console.error('❌ dbMigration.test.ts failed:', err);
  process.exit(1);
});
