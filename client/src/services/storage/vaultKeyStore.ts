/**
 * Vault Key Store (IndexedDB + In-Memory Fallback for Headless/Node Tests)
 * Stores the non-extractable AES-GCM-256 master CryptoKey when PIN lock is disabled,
 * or AES-KW wrapped master key blobs (derived via PBKDF2-HMAC-SHA256, 600,000 iterations)
 * when PIN / Passphrase protection is enabled.
 */

import {
  BUYO_DB_NAMES,
  LEGACY_FM_DB_NAMES,
  ensureBuyoStorageMigrated,
  hasExistingIndexedDb,
  resolveVaultKeyDbName,
} from './dbMigration';
import { logRecoveredError } from '@/lib/logger';

export const VAULT_KEY_DB_NAME = BUYO_DB_NAMES.VAULT_KEYS;
const VAULT_KEY_STORE_NAME = 'keys';

export const VAULT_KEY_SLOTS = {
  MASTER_KEY: 'master_key',
  WRAPPED_MASTER_KEY: 'wrapped_master_key',
  RECOVERY_WRAPPED_MASTER_KEY: 'recovery_wrapped_master_key',
  ROTATION_PENDING: 'rotation_pending_v1',
} as const;

export type VaultKeySlot = (typeof VAULT_KEY_SLOTS)[keyof typeof VAULT_KEY_SLOTS];

/** Temporary non-extractable key handles permit rollback after interruption.
 * Never store plaintext or the user's PIN; atomically remove journal and raw
 * master key when wrapped protection commits. */
export interface VaultRotationRecord {
  version: 1;
  id: string;
  oldKey: CryptoKey;
  newKey: CryptoKey;
}


export type LockCredentialMode = 'pin' | 'passphrase';

export interface WrappedMasterKeyRecord {
  version: 2;
  algorithm: 'AES-KW-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64 (16+ bytes)
  wrapped: string; // base64 AES-KW wrapped 32-byte AES-GCM key
  mode?: LockCredentialMode;
  createdAt: string;
}

// In-memory fallback for Node.js test environments where IndexedDB is unavailable
const memoryKeyStore = new Map<string, unknown>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openVaultKeyDbByName(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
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
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_KEY_STORE_NAME)) {
        db.createObjectStore(VAULT_KEY_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      clearBlockedTimer();
      const db = req.result;
      if (settled) {
        try {
          db.close();
        } catch (err) { logRecoveredError('vaultKeyStore', err); }
        return;
      }
      db.onversionchange = () => {
        try {
          db.close();
        } catch (err) { logRecoveredError('vaultKeyStore', err); }
      };
      settled = true;
      resolve(db);
    };
    req.onblocked = () => {
      console.warn('Vault key database open blocked by another tab.');
      if (blockedTimer === null && !settled) {
        blockedTimer = setTimeout(() => {
          blockedTimer = null;
          if (settled) return;
          settled = true;
          reject(new Error('Vault key database open blocked by another tab'));
        }, 5000);
      }
    };
    req.onerror = () => {
      clearBlockedTimer();
      if (settled) return;
      settled = true;
      reject(req.error || new Error('Failed to open vault key database'));
    };
  });
}

async function openVaultKeyDb(): Promise<IDBDatabase> {
  await ensureBuyoStorageMigrated().catch(() => undefined);
  return openVaultKeyDbByName(resolveVaultKeyDbName());
}

async function runKeyStoreTxOnDb<T>(
  dbName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openVaultKeyDbByName(dbName);
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(VAULT_KEY_STORE_NAME, mode);
      const req = action(tx.objectStore(VAULT_KEY_STORE_NAME));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Vault key transaction aborted'));
    });
  } finally {
    db.close();
  }
}

async function runKeyStoreTx<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openVaultKeyDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(VAULT_KEY_STORE_NAME, mode);
      const req = action(tx.objectStore(VAULT_KEY_STORE_NAME));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Vault key transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function getVaultKeyRecord<T = unknown>(slot: VaultKeySlot): Promise<T | null> {
  if (!hasIndexedDb()) {
    return (memoryKeyStore.get(slot) as T | undefined) ?? null;
  }
  // A failed IndexedDB read is not evidence of an absent key. Never turn
  // temporary I/O errors into null and let initialization replace a live key.
  const val = await runKeyStoreTx<T | undefined>('readonly', (store) => store.get(slot));
  if (val !== undefined && val !== null) return val;
  if (
    resolveVaultKeyDbName() !== LEGACY_FM_DB_NAMES.VAULT_KEYS &&
    (await hasExistingIndexedDb(LEGACY_FM_DB_NAMES.VAULT_KEYS))
  ) {
    const legacyVal = await runKeyStoreTxOnDb<T | undefined>(
      LEGACY_FM_DB_NAMES.VAULT_KEYS,
      'readonly',
      store => store.get(slot)
    );
    if (legacyVal !== undefined && legacyVal !== null) return legacyVal;
  }
  return null;
}

/** Atomically publish the first master key, never replace a winner in another
 * tab and never create an unwrapped key while a wrapped key exists. A null
 * candidate allows re-reading a concurrent winner without creating anything. */
export async function getOrCreateInitialVaultMasterKey(candidate: CryptoKey | null): Promise<CryptoKey> {
  if (!hasIndexedDb()) {
    if (memoryKeyStore.has(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY)) throw Error('Kho bí mật đang khóa.');
    const current = memoryKeyStore.get(VAULT_KEY_SLOTS.MASTER_KEY) as CryptoKey | undefined;
    if (current) return current;
    if (!candidate) throw Error('Không tìm thấy khóa gốc của dữ liệu đã mã hóa.');
    memoryKeyStore.set(VAULT_KEY_SLOTS.MASTER_KEY,candidate);
    return candidate;
  }
  const db = await openVaultKeyDb();
  try {
    return await new Promise<CryptoKey>((resolve,reject)=>{
      const tx=db.transaction(VAULT_KEY_STORE_NAME,'readwrite');
      const store=tx.objectStore(VAULT_KEY_STORE_NAME);
      let selected:CryptoKey|undefined, error:unknown;
      const fail=(cause:unknown)=>{error=cause;try{tx.abort();}catch{/* terminal handler settles */}};
      tx.oncomplete=()=> selected&&!error ? resolve(selected) : reject(error||Error('Không thể xác minh khóa gốc.'));
      tx.onabort=()=>reject(error||tx.error||Error('Giao dịch khóa gốc bị hủy.'));
      tx.onerror=()=>{if(!error)error=tx.error;};
      try{
        const wrapped=store.get(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
        wrapped.onsuccess=()=>{
          if(wrapped.result!==undefined&&wrapped.result!==null){fail(Error('Kho bí mật đang khóa.'));return;}
          try{
            const master=store.get(VAULT_KEY_SLOTS.MASTER_KEY);
            master.onsuccess=()=>{
              if(master.result!==undefined&&master.result!==null){selected=master.result as CryptoKey;return;}
              if(!candidate){fail(Error('Không tìm thấy khóa gốc của dữ liệu đã mã hóa.'));return;}
              try{store.add(candidate,VAULT_KEY_SLOTS.MASTER_KEY);selected=candidate;}catch(cause){fail(cause);}
            };
          }catch(cause){fail(cause);}
        };
      }catch(cause){fail(cause);}
    });
  }finally{db.close();}
}

/** Finish a rotation only if this is still the journal we prepared.
 * Wrapped commit updates all key slots in the same IndexedDB transaction. */
export async function finishVaultRotation(id: string, wrapped?: WrappedMasterKeyRecord): Promise<void> {
  const slot=VAULT_KEY_SLOTS.ROTATION_PENDING;
  if(!hasIndexedDb()){
    const journal=memoryKeyStore.get(slot) as VaultRotationRecord|undefined;
    if(journal?.id!==id)throw Error('Giao dịch khóa đã thay đổi.');
    if(wrapped){
      memoryKeyStore.set(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,wrapped);
      memoryKeyStore.delete(VAULT_KEY_SLOTS.MASTER_KEY);
      memoryKeyStore.delete(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);
    }else{
      if(memoryKeyStore.has(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY))throw Error('Kho đã được khóa ở cửa sổ khác.');
      memoryKeyStore.set(VAULT_KEY_SLOTS.MASTER_KEY,journal.oldKey);
    }
    memoryKeyStore.delete(slot);
    return;
  }
  const db=await openVaultKeyDb();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(VAULT_KEY_STORE_NAME,'readwrite');
      let failure:unknown;
      const fail=(err:unknown)=>{failure=err;try{tx.abort();}catch{/* wait for terminal event */}};
      tx.oncomplete=()=>failure?reject(failure):resolve();
      tx.onabort=()=>reject(failure||tx.error||Error('Giao dịch chuyển khóa bị hủy.'));
      tx.onerror=()=>{if(!failure)failure=tx.error;};
      try{
        const store=tx.objectStore(VAULT_KEY_STORE_NAME),request=store.get(slot);
        request.onsuccess=()=>{
          try{
            const journal=request.result as VaultRotationRecord|undefined;
            if(journal?.id!==id)throw Error('Giao dịch khóa đã thay đổi.');
            if(wrapped){
              store.put(wrapped,VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
              store.delete(VAULT_KEY_SLOTS.MASTER_KEY);
              store.delete(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);
              store.delete(slot);
            }else{
              const existing=store.get(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
              existing.onsuccess=()=>{
                try{
                  if(existing.result!==null&&existing.result!==undefined)throw Error('Kho đã được khóa ở cửa sổ khác.');
                  store.put(journal.oldKey,VAULT_KEY_SLOTS.MASTER_KEY);
                  store.delete(slot);
                }catch(err){fail(err);}
              };
            }
          }catch(err){fail(err);}
        };
      }catch(err){fail(err);}
    });
  }finally{db.close();}
}

type VaultSlotChange={slot:VaultKeySlot;value?:unknown;remove?:boolean};
const sameWrappedRecord=(expected:WrappedMasterKeyRecord,current:unknown)=>{
  const row=current as Partial<WrappedMasterKeyRecord>|undefined;
  return Boolean(row&&row.version===expected.version&&row.algorithm===expected.algorithm&&
    row.kdf===expected.kdf&&row.salt===expected.salt&&row.iterations===expected.iterations&&
    row.wrapped===expected.wrapped&&row.mode===expected.mode&&row.createdAt===expected.createdAt);
};

/** Verified wrapping/unwrapping may take time. Refuse stale credentials and
 * commit changes to the master/wrapped/recovery slots atomically. */
export async function updateVaultSlotsGuarded(slot:VaultKeySlot,expected:WrappedMasterKeyRecord,changes:VaultSlotChange[]):Promise<void>{
  if(!hasIndexedDb()){
    if(!sameWrappedRecord(expected,memoryKeyStore.get(slot)))throw Error('Khóa bảo vệ kho đã thay đổi.');
    for(const change of changes){if(change.remove)memoryKeyStore.delete(change.slot);else memoryKeyStore.set(change.slot,change.value);}
    return;
  }
  const db=await openVaultKeyDb();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(VAULT_KEY_STORE_NAME,'readwrite');
      let failure:unknown;
      const fail=(err:unknown)=>{failure=err;try{tx.abort();}catch{/* terminal event settles */}};
      tx.oncomplete=()=>failure?reject(failure):resolve();
      tx.onabort=()=>reject(failure||tx.error||Error('Thay đổi khóa bảo vệ bị hủy.'));
      tx.onerror=()=>{if(!failure)failure=tx.error;};
      try{
        const store=tx.objectStore(VAULT_KEY_STORE_NAME),request=store.get(slot);
        request.onsuccess=()=>{
          try{
            if(!sameWrappedRecord(expected,request.result))throw Error('Khóa bảo vệ kho đã thay đổi.');
            for(const change of changes){if(change.remove)store.delete(change.slot);else store.put(change.value,change.slot);}
          }catch(err){fail(err);}
        };
      }catch(err){fail(err);}
    });
  }finally{db.close();}
}

export async function putVaultKeyRecord(slot: VaultKeySlot, value: unknown): Promise<void> {
  if (!hasIndexedDb()) {
    memoryKeyStore.set(slot, value);
    return;
  }
  await runKeyStoreTx('readwrite', (store) => store.put(value, slot));
}

export async function deleteVaultKeyRecord(slot: VaultKeySlot): Promise<void> {
  memoryKeyStore.delete(slot);
  if (!hasIndexedDb()) return;
  try {
    await runKeyStoreTx('readwrite', (store) => store.delete(slot));
  } catch {
    // Ignore delete errors if DB does not exist
  }
}

export async function clearVaultKeyStore(): Promise<void> {
  memoryKeyStore.clear();
  if (!hasIndexedDb()) return;
  const targets = [BUYO_DB_NAMES.VAULT_KEYS, LEGACY_FM_DB_NAMES.VAULT_KEYS];
  await Promise.all(
    targets.map(
      (name) =>
        new Promise<void>((resolve) => {
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          } catch {
            resolve();
          }
        })
    )
  );
}
