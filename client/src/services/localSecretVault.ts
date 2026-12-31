/**
 * Local Secret Vault v2 (Commercial-Grade AES-GCM-256 + AES-KW PIN Wrapping)
 *
 * Security architecture:
 * - All new secrets are encrypted with Web Crypto AES-GCM-256 and a random 96-bit IV (`fmv2:<b64>`).
 * - When PIN/Passphrase lock is OFF: the AES-GCM master key is stored in IndexedDB (`FM_VAULT_KEYS`)
 *   as a non-extractable `CryptoKey` handle (cannot be exported by JS).
 * - When PIN/Passphrase lock is ON: the raw/unwrapped master key is DELETED from IndexedDB; only an
 *   AES-KW wrapped blob encrypted via PBKDF2-HMAC-SHA256 (600,000 iterations) remains on disk.
 *   Unlocking requires cryptographically unwrapping the master key using the real PIN/passphrase.
 * - Legacy `fmv1:` XOR entries are read-only for automatic transparent migration to `fmv2:`.
 */

import {
  VAULT_KEY_SLOTS,
  WrappedMasterKeyRecord,
  LockCredentialMode,
  getVaultKeyRecord,
  getOrCreateInitialVaultMasterKey,
  finishVaultRotation,
  updateVaultSlotsGuarded,
  type VaultRotationRecord,
  putVaultKeyRecord,
  clearVaultKeyStore,
} from './storage/vaultKeyStore';
import { ensureBuyoStorageMigrated, resolveSnapshotDbName } from './storage/dbMigration';
import { STORES, idbGetAll, withExclusiveStorageLock, idbMutateStoresAtomic, samePersistedValue } from './storage/indexedDb';
import type { AccountItem, QuickNoteItem } from '../types/workspace';
import { logRecoveredError } from '@/lib/logger';

export const VAULT_V2_PREFIX = 'fmv2:';
const LEGACY_V1_PREFIX = 'fmv1:';
export const VAULT_UNLOCKED_EVENT = 'fm:vault-unlocked';
export const VAULT_LOCKED_EVENT = 'fm:vault-locked';

export const VAULT_PBKDF2_ITERATIONS = 600_000;
const MIN_WRAP_ITERATIONS = 100_000;
const MAX_WRAP_ITERATIONS = 2_000_000;
const IV_BYTES = 12;

const MANAGED_LOCALSTORAGE_SECRET_KEYS = [
  'fm_gemini_api_keys_pool',
  'fm_gemini_keys_pool',
  'fm_gemini_api_key',
  'gemini_api_key',
  'buyo_ai_usage_v1',
  'fm_local_smtp_config_v1',
  'fm_user_smtp_vault',
  'fm_user_preferred_reminder_email',
  'fm_quick_notes_cache',
];

const MANAGED_LOCALSTORAGE_SECRET_PREFIXES = ['fm_quick_notes_cache_'];

function getManagedLocalStorageSecretKeys(strict=false): string[] {
  const keys = new Set<string>(MANAGED_LOCALSTORAGE_SECRET_KEYS);
  if (
    typeof localStorage !== 'undefined' &&
    typeof localStorage.length === 'number' &&
    typeof localStorage.key === 'function'
  ) {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (MANAGED_LOCALSTORAGE_SECRET_PREFIXES.some((prefix) => k.startsWith(prefix))) {
          keys.add(k);
          continue;
        }
        const val = localStorage.getItem(k);
        if (val && (val.startsWith(VAULT_V2_PREFIX) || val.startsWith(LEGACY_V1_PREFIX))) {
          keys.add(k);
        }
      }
    } catch (err) {
      if(strict)throw err;
      // Non-mutating hydration can skip inaccessible entries; key conversion cannot.
    }
  }
  return Array.from(keys);
}

let activeVaultKey: CryptoKey | null = null;
let vaultLockedByPolicy = false;
let initPromise: Promise<boolean> | null = null;
let rotationCompletion: Promise<void> | null = null;
// Every current-app unlocked tab holds a shared browser lease. Conversion to
// a new master key requires the exclusive lease; no other unlocked tab may
// keep using the retired key. IDB atomic initialization works independently.
const VAULT_SESSION_LOCK='buyo_vault_active_session_v1';
let sessionLease: {ready:Promise<void>;release:()=>void;done:Promise<void>}|null=null;
function currentLocks():LockManager|undefined{
  return typeof navigator!=='undefined'?navigator.locks:undefined;
}
function releaseVaultSession():Promise<void>{
  const previous=sessionLease;
  sessionLease=null;
  previous?.release();
  return previous?.done??Promise.resolve();
}
async function holdVaultSession():Promise<void>{
  const locks=currentLocks();
  if(!locks)return;
  if(sessionLease)return sessionLease.ready;
  let ready!:()=>void,rejectReady!:(err:unknown)=>void,release!:()=>void;
  const acquired=new Promise<void>((resolve,reject)=>{ready=resolve;rejectReady=reject;});
  const held=new Promise<void>(resolve=>{release=resolve;});
  const controller=new AbortController();
  const lease={ready:acquired,release:()=>{controller.abort();release();},done:Promise.resolve()};
  sessionLease=lease;
  lease.done=locks.request(VAULT_SESSION_LOCK,{mode:'shared',signal:controller.signal},async()=>{
    ready();await held;
  }).catch(err=>{rejectReady(err);if(sessionLease===lease)sessionLease=null;});
  return acquired;
}
async function withExclusiveVaultSession<T>(task:()=>Promise<T>):Promise<T>{
  const locks=currentLocks();
  if(!locks){
    if(typeof window!=='undefined'&&typeof indexedDB!=='undefined'){
      throw Error('Trình duyệt không hỗ trợ khóa liên cửa sổ an toàn. Vui lòng dùng trình duyệt được cập nhật để bật bảo vệ kho bí mật.');
    }
    return task();
  }
  // Give a recently closed peer time to release its lease, but do not wait
  // indefinitely when another tab is still actively using the vault.
  const controller=new AbortController();
  let acquired=false;
  const timer=setTimeout(()=>controller.abort(),750);
  try{
    return await locks.request(VAULT_SESSION_LOCK,{mode:'exclusive',signal:controller.signal},async lock=>{
      acquired=Boolean(lock);
      clearTimeout(timer);
      if(!lock)throw Error('Không thể lấy khóa chuyển đổi kho bí mật.');
      return task();
    });
  }catch(err){
    if(!acquired&&controller.signal.aborted)throw Error('Vui lòng đóng các cửa sổ Buyo khác trước khi chuyển khóa bảo vệ dữ liệu.');
    throw err;
  }finally{clearTimeout(timer);}
}

const unlockedSecretCache = new Map<string, string>();
const pendingWrites = new Set<Promise<void>>();
const keyWriteVersions = new Map<string, number>();
let vaultEpoch = 0;

function bumpKeyWriteVersion(storageKey: string): number {
  const next = (keyWriteVersions.get(storageKey) ?? 0) + 1;
  keyWriteVersions.set(storageKey, next);
  return next;
}

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API (SubtleCrypto) is unavailable in this environment');
  }
  return globalThis.crypto.subtle;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

// ────────────────────────────────────────────────────────────────────────────
// Legacy v1 decoder (READ-ONLY - strictly for one-way migration to fmv2:)
// ────────────────────────────────────────────────────────────────────────────
function getLegacyOriginSalt(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}::fm-workspace-vault`;
  }
  return 'local::fm-workspace-vault';
}

function deriveLegacyStreamByte(seed: string, index: number): number {
  let h = 0x811c9dc5 ^ index;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) & 0xff;
}

export function unsealLegacyV1Secret(stored: string | null | undefined): string {
  if (!stored || typeof stored !== 'string') return '';
  if (!stored.startsWith(LEGACY_V1_PREFIX)) {
    return stored.startsWith(VAULT_V2_PREFIX) ? '' : stored;
  }
  try {
    const payload = fromBase64(stored.slice(LEGACY_V1_PREFIX.length));
    if (payload.length < 8) return '';
    const nonce = payload.subarray(0, 8);
    const cipher = payload.subarray(8);
    const nonceSeed = `${getLegacyOriginSalt()}:${Array.from(nonce).join(',')}`;
    const plainBytes = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i++) {
      plainBytes[i] = cipher[i] ^ deriveLegacyStreamByte(nonceSeed, i);
    }
    return new TextDecoder().decode(plainBytes);
  } catch {
    return '';
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Web Crypto Key Generation & AES-KW Key Wrapping (PBKDF2-HMAC-SHA256)
// ────────────────────────────────────────────────────────────────────────────
async function generateMasterKey(extractable: boolean): Promise<CryptoKey> {
  return getSubtle().generateKey(
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

async function deriveWrappingKey(
  secret: string,
  salt: Uint8Array,
  iterations: number,
  domain: 'PIN' | 'RECOVERY'
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(`FM_VAULT_WRAP_${domain}::${secret}`),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-KW', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

async function wrapMasterKeyWithSecret(
  extractableMasterKey: CryptoKey,
  secret: string,
  domain: 'PIN' | 'RECOVERY',
  mode?: LockCredentialMode,
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<WrappedMasterKeyRecord> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const wrappingKey = await deriveWrappingKey(secret, salt, iterations, domain);
  const wrappedBuf = await getSubtle().wrapKey('raw', extractableMasterKey, wrappingKey, 'AES-KW');
  return {
    version: 2,
    algorithm: 'AES-KW-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: toBase64(salt),
    wrapped: toBase64(new Uint8Array(wrappedBuf)),
    ...(mode ? { mode } : {}),
    createdAt: new Date().toISOString(),
  };
}

async function unwrapMasterKeyWithSecret(
  record: WrappedMasterKeyRecord,
  secret: string,
  domain: 'PIN' | 'RECOVERY',
  extractable: boolean
): Promise<CryptoKey | null> {
  if (
    !record ||
    record.version !== 2 ||
    record.algorithm !== 'AES-KW-256' ||
    typeof record.salt !== 'string' ||
    typeof record.wrapped !== 'string'
  ) {
    return null;
  }
  const iterations = Number(record.iterations);
  if (!Number.isInteger(iterations) || iterations < MIN_WRAP_ITERATIONS || iterations > MAX_WRAP_ITERATIONS) {
    return null;
  }
  try {
    const salt = fromBase64(record.salt);
    const wrappedBytes = fromBase64(record.wrapped);
    if (salt.byteLength < 16 || wrappedBytes.byteLength < 32) return null;
    const wrappingKey = await deriveWrappingKey(secret, salt, iterations, domain);
    return await getSubtle().unwrapKey(
      'raw',
      wrappedBytes as BufferSource,
      wrappingKey,
      'AES-KW',
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt']
    );
  } catch {
    return null;
  }
}

async function toNonExtractableKey(extractableKey: CryptoKey): Promise<CryptoKey> {
  const raw = await getSubtle().exportKey('raw', extractableKey);
  const rawBytes = new Uint8Array(raw);
  try {
    return await getSubtle().importKey(
      'raw',
      rawBytes,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    rawBytes.fill(0);
  }
}

function dispatchVaultEvent(name: string): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(name));
  }
}

function isSecurityLockEnabledInStorage(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem('fm_local_security_v1');
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.state?.isLockEnabled);
  } catch {
    return false;
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Core Encrypt / Decrypt (AES-GCM-256)
// ────────────────────────────────────────────────────────────────────────────
async function encryptWithKey(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await getSubtle().encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(IV_BYTES + cipherBytes.byteLength);
  combined.set(iv, 0);
  combined.set(cipherBytes, IV_BYTES);
  return `${VAULT_V2_PREFIX}${toBase64(combined)}`;
}

async function decryptWithKey(key: CryptoKey, stored: string): Promise<string> {
  const payload = fromBase64(stored.slice(VAULT_V2_PREFIX.length));
  if (payload.byteLength < IV_BYTES + 16) {
    throw new Error('Dữ liệu mã hóa cục bộ bị cắt ngắn hoặc bị hỏng.');
  }
  const iv = payload.subarray(0, IV_BYTES);
  const ciphertext = payload.subarray(IV_BYTES);
  const plainBuf = await getSubtle().decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );
  return new TextDecoder().decode(plainBuf);
}

// ────────────────────────────────────────────────────────────────────────────
// Vault Lifecycle & Migration
// ────────────────────────────────────────────────────────────────────────────
export function isVaultUnlocked(): boolean {
  return activeVaultKey !== null;
}

export async function hasWrappedMasterKey(): Promise<boolean> {
  const wrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (wrapped && (wrapped.version !== 2 || !wrapped.wrapped)) throw Error('Khóa bảo vệ kho bí mật không hợp lệ.');
  return Boolean(wrapped);
}

export async function hasRecoveryWrappedMasterKey(): Promise<boolean> {
  const wrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);
  return Boolean(wrapped && wrapped.version === 2 && wrapped.wrapped);
}

export async function getWrappedCredentialMode(): Promise<LockCredentialMode | null> {
  const wrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  return wrapped?.mode ?? null;
}

async function hydrateUnlockedCache(): Promise<void> {
  unlockedSecretCache.clear();
  const key=activeVaultKey,epoch=vaultEpoch;
  if (typeof localStorage === 'undefined' || !key) return;
  for (const name of getManagedLocalStorageSecretKeys()) {
    if (epoch!==vaultEpoch || activeVaultKey!==key) return;
    try {
      const raw = localStorage.getItem(name);
      if (!raw) continue;
      const plain = raw.startsWith(VAULT_V2_PREFIX)
        ? await decryptWithKey(key,raw)
        : raw.startsWith(LEGACY_V1_PREFIX) ? unsealLegacyV1Secret(raw) : raw;
      if (epoch!==vaultEpoch || activeVaultKey!==key) return;
      unlockedSecretCache.set(name,plain);
    } catch {
      // Skip unreadable/corrupt entry without crashing app boot.
    }
  }
}

export async function migrateLegacySecrets(): Promise<number> {
  const vaultKey=activeVaultKey,epoch=vaultEpoch;
  if (!vaultKey) return 0;
  const current=()=>epoch===vaultEpoch&&activeVaultKey===vaultKey;
  let migrated = 0;

  // 1. Migrate managed localStorage secrets (fmv1: or legacy plaintext -> fmv2:)
  if (typeof localStorage !== 'undefined') {
    for (const key of getManagedLocalStorageSecretKeys()) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw || raw.startsWith(VAULT_V2_PREFIX)) continue;
        const plain = raw.startsWith(LEGACY_V1_PREFIX) ? unsealLegacyV1Secret(raw) : raw;
        if (!plain) continue;
        const sealed = await encryptWithKey(vaultKey, plain);
        if(!current()||localStorage.getItem(key)!==raw)continue;
        localStorage.setItem(key, sealed);
        unlockedSecretCache.set(key, plain);
        migrated++;
      } catch {
        // Keep original untouched on failure
      }
    }
  }

  // 2. Migrate IndexedDB account passwords & note passwords (fmv1: or legacy plaintext -> fmv2:)
  if (typeof indexedDB !== 'undefined') {
    try {
      const accounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
      for (const acc of accounts) {
        if (!acc.password || acc.password.startsWith(VAULT_V2_PREFIX)) continue;
        const plain = acc.password.startsWith(LEGACY_V1_PREFIX)
          ? unsealLegacyV1Secret(acc.password)
          : acc.password;
        if (!plain) continue;
        const sealed = await encryptWithKey(vaultKey,plain);
        if(!current())return migrated;
        await idbMutateStoresAtomic({[STORES.ACCOUNTS]:{puts:[{...acc,password:sealed}],checks:[{id:acc.id,test:raw=>samePersistedValue(acc,raw)}]}});
        migrated++;
      }
    } catch {
      // Ignore if workspace DB isn't initialized yet
    }
    try {
      const notes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      for (const note of notes) {
        if (!note.password || note.password.startsWith(VAULT_V2_PREFIX)) continue;
        const plain = note.password.startsWith(LEGACY_V1_PREFIX)
          ? unsealLegacyV1Secret(note.password)
          : note.password;
        if (!plain) continue;
        const sealed = await encryptWithKey(vaultKey,plain);
        if(!current())return migrated;
        await idbMutateStoresAtomic({[STORES.NOTES]:{puts:[{...note,password:sealed}],checks:[{id:note.id,test:raw=>samePersistedValue(note,raw)}]}});
        migrated++;
      }
    } catch {
      // Ignore if workspace DB isn't initialized yet
    }
  }

  return migrated;
}

/** Check only on the exceptional no-key path. Existing ciphertext means
 * missing key is not a new installation. Snapshot bodies are inspected one at
 * a time, never bulk-loaded into memory. Any uncertainty rejects initialization. */
async function hasPersistedVaultCiphertext(): Promise<boolean> {
  if (typeof localStorage !== 'undefined') {
    for(let i=0;i<localStorage.length;i++){
      const name=localStorage.key(i);
      if(name&&localStorage.getItem(name)?.startsWith(VAULT_V2_PREFIX))return true;
    }
  }
  if (typeof indexedDB === 'undefined') return false;
  const [accounts,notes]=await Promise.all([idbGetAll<AccountItem>(STORES.ACCOUNTS),idbGetAll<QuickNoteItem>(STORES.NOTES)]);
  if(accounts.some(row=>row.password?.startsWith(VAULT_V2_PREFIX))||notes.some(row=>row.password?.startsWith(VAULT_V2_PREFIX)))return true;
  const dbName=resolveSnapshotDbName();
  if(typeof indexedDB.databases==='function'){
    const names=await indexedDB.databases();
    if(!names.some(row=>row.name===dbName))return false;
  }
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('snapshots'))req.result.createObjectStore('snapshots',{keyPath:'id'});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||Error('Không thể kiểm tra bản chụp.'));
    req.onblocked=()=>reject(Error('Kho bản chụp đang được sử dụng.'));
  });
  try{
    if(!db.objectStoreNames.contains('snapshots'))return false;
    return await new Promise<boolean>((resolve,reject)=>{
      const tx=db.transaction('snapshots','readonly');let found=false;
      const request=tx.objectStore('snapshots').openCursor();
      request.onsuccess=()=>{
        const cursor=request.result;
        if(!cursor)return;
        if(typeof cursor.value?.payload==='string'&&cursor.value.payload.startsWith(VAULT_V2_PREFIX))found=true;
        else cursor.continue();
      };
      tx.oncomplete=()=>resolve(found);
      tx.onerror=()=>reject(tx.error||request.error);
      tx.onabort=()=>reject(tx.error||Error('Không thể xác minh bản chụp.'));
    });
  }finally{db.close();}
}

function validateMasterKey(key:CryptoKey):void{
  if(key?.type!=='secret'||key.algorithm?.name!=='AES-GCM'||(key.algorithm as AesKeyAlgorithm).length!==256||
     key.extractable||!key.usages.includes('encrypt')||!key.usages.includes('decrypt')){
    throw Error('Khóa gốc kho bí mật không hợp lệ; dữ liệu hiện có được giữ nguyên.');
  }
}

export async function initVault(options?: { isLockEnabled?: boolean }): Promise<boolean> {
  if (initPromise) return initPromise;
  const epoch=vaultEpoch;
  const pending=(async()=>{
    await holdVaultSession();
    if(epoch!==vaultEpoch)return false;
    return withExclusiveStorageLock('buyo_vault_master_init',async()=>{
    // A crash during key conversion must restore the old key's ciphertext
    // before deciding whether the vault is locked or safe to initialize.
    await recoverPendingVaultRotation();
    const lockEnabled=options?.isLockEnabled??isSecurityLockEnabledInStorage();
    if(lockEnabled||await hasWrappedMasterKey()){
      if(epoch===vaultEpoch){vaultLockedByPolicy=true;activeVaultKey=null;unlockedSecretCache.clear();}
      return false;
    }
    if(epoch!==vaultEpoch)return false;
    if(activeVaultKey)return true;
    let key=await getVaultKeyRecord<CryptoKey>(VAULT_KEY_SLOTS.MASTER_KEY);
    if(!key){
      const hasCiphertext=await hasPersistedVaultCiphertext();
      key=await getOrCreateInitialVaultMasterKey(hasCiphertext?null:await generateMasterKey(false));
    }
    validateMasterKey(key);
    if(epoch!==vaultEpoch)return false;
    vaultLockedByPolicy=false;
    activeVaultKey=key;
    await hydrateUnlockedCache();
    if(epoch!==vaultEpoch||activeVaultKey!==key)return false;
    await migrateLegacySecrets();
    if(epoch!==vaultEpoch||activeVaultKey!==key)return false;
    dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
    return true;
    });
  })();
  initPromise=pending;
  try{
    const opened=await pending;
    if(!opened)releaseVaultSession();
    return opened;
  }catch(err){if(!activeVaultKey)releaseVaultSession();throw err;}
  finally{if(initPromise===pending)initPromise=null;}
}

export async function vaultReady(): Promise<boolean> {
  if (activeVaultKey) return true;
  return initVault();
}

export function lockVault(): void {
  releaseVaultSession();
  vaultEpoch += 1;
  activeVaultKey = null;
  vaultLockedByPolicy = true;
  unlockedSecretCache.clear();
  dispatchVaultEvent(VAULT_LOCKED_EVENT);
}

/**
 * Re-hydrate the synchronous unlocked secret RAM cache directly from localStorage ciphertexts.
 * Used after rollback/restore so raw `fmv2:` strings are cleanly decrypted into RAM instead of poisoned.
 */
export async function rehydrateUnlockedCache(): Promise<void> {
  await flushPendingVaultWrites();
  await hydrateUnlockedCache();
}

export async function flushPendingVaultWrites(): Promise<void> {
  if (pendingWrites.size === 0) return;
  await Promise.allSettled(Array.from(pendingWrites));
}

async function ensureActiveVaultKey(): Promise<CryptoKey> {
  if(rotationCompletion)await rotationCompletion;
  if (!activeVaultKey) {
    if (vaultLockedByPolicy || isSecurityLockEnabledInStorage() || (await hasWrappedMasterKey())) {
      throw new Error('VAULT_LOCKED: Không thể mã hóa khi ứng dụng đang khóa.');
    }
    const ok = await initVault({ isLockEnabled: false });
    if (!ok || !activeVaultKey) {
      throw new Error('VAULT_LOCKED: Không thể khởi tạo khóa mã hóa cục bộ.');
    }
  }
  return activeVaultKey;
}

export async function sealSecret(plaintext: string): Promise<string> {
  if (!plaintext) return '';
  const key = await ensureActiveVaultKey();
  const effectivePlaintext = plaintext.startsWith(VAULT_V2_PREFIX)
    ? await decryptWithKey(key, plaintext)
    : plaintext;
  return encryptWithKey(key, effectivePlaintext);
}

export async function unsealSecret(stored: string | null | undefined): Promise<string> {
  if (!stored || typeof stored !== 'string') return '';

  if (stored.startsWith(VAULT_V2_PREFIX)) {
    if(rotationCompletion)await rotationCompletion;
    if (!activeVaultKey) {
      if (!vaultLockedByPolicy && !isSecurityLockEnabledInStorage() && !(await hasWrappedMasterKey())) {
        await initVault({ isLockEnabled: false });
      }
    }
    if (!activeVaultKey) {
      throw new Error('VAULT_LOCKED: Ứng dụng đang khóa, không thể giải mã bí mật.');
    }
    return decryptWithKey(activeVaultKey, stored);
  }

  if (stored.startsWith(LEGACY_V1_PREFIX)) {
    return unsealLegacyV1Secret(stored);
  }

  return stored;
}

// ────────────────────────────────────────────────────────────────────────────
// Synchronous RAM Cache Layer for React UI Consumers (localStorage-backed)
// Never writes plaintext or fmv1: to localStorage; writes fmv2: asynchronously.
// ────────────────────────────────────────────────────────────────────────────
export function hasSealedLocalSecret(storageKey: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(storageKey);
    return Boolean(raw && raw.startsWith(VAULT_V2_PREFIX));
  } catch {
    return false;
  }
}

export function getCachedLocalSecret(storageKey: string): string {
  if (activeVaultKey && unlockedSecretCache.has(storageKey)) {
    return unlockedSecretCache.get(storageKey) || '';
  }
  if (vaultLockedByPolicy || isSecurityLockEnabledInStorage()) {
    return '';
  }
  if (typeof localStorage === 'undefined') return '';
  const raw = localStorage.getItem(storageKey);
  if (!raw) return '';
  if (raw.startsWith(VAULT_V2_PREFIX)) {
    // Vault is still initializing asynchronously; never leak ciphertext
    return '';
  }
  if (raw.startsWith(LEGACY_V1_PREFIX)) {
    return unsealLegacyV1Secret(raw);
  }
  return raw;
}

export function setCachedLocalSecret(storageKey: string, plaintext: string): Promise<void> {
  if (!plaintext) {
    removeCachedLocalSecret(storageKey);
    return Promise.resolve();
  }
  const writeVersion = bumpKeyWriteVersion(storageKey);
  const writeEpoch = vaultEpoch;
  unlockedSecretCache.set(storageKey, plaintext);
  const task = (async () => {
    try {
      const key = await ensureActiveVaultKey();
      const effectivePlaintext = plaintext.startsWith(VAULT_V2_PREFIX)
        ? await decryptWithKey(key, plaintext)
        : plaintext;
      const sealed = await encryptWithKey(key, effectivePlaintext);
      // Guard against out-of-order async writes, concurrent deletes, or vault lock/wipe
      if (vaultEpoch !== writeEpoch || keyWriteVersions.get(storageKey) !== writeVersion) {
        return;
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(storageKey, sealed);
      }
      unlockedSecretCache.set(storageKey,effectivePlaintext);
    } catch (err) {
      console.warn(`[LocalSecretVault] Failed to seal key "${storageKey}":`, err);
    }
  })();
  pendingWrites.add(task);
  task.finally(() => pendingWrites.delete(task));
  return task;
}

export function removeCachedLocalSecret(storageKey: string): void {
  bumpKeyWriteVersion(storageKey);
  unlockedSecretCache.delete(storageKey);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(storageKey);
    } catch (err) { logRecoveredError('localSecretVault', err); }
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Re-encryption & PIN / Passphrase Wrapping Operations
// ────────────────────────────────────────────────────────────────────────────
/** Idempotent: recover/rotate from either key, skip ciphertext already
 * under the target, never swallow a read/crypto/write error. */
async function resealForRotation(raw:string,target:CryptoKey,alternate:CryptoKey):Promise<string>{
  if(!raw)return raw;
  if(raw.startsWith(VAULT_V2_PREFIX)){
    try{await decryptWithKey(target,raw);return raw;}catch{/* may use alternate */}
    return encryptWithKey(target,await decryptWithKey(alternate,raw));
  }
  const plain=raw.startsWith(LEGACY_V1_PREFIX)?unsealLegacyV1Secret(raw):raw;
  if(!plain)throw Error('Không thể xác minh dữ liệu bí mật khi chuyển khóa.');
  return encryptWithKey(target,plain);
}

async function rewriteVaultCiphertexts(target:CryptoKey,alternate:CryptoKey):Promise<void>{
  if(typeof localStorage!=='undefined'){
    for(const name of getManagedLocalStorageSecretKeys(true)){
      const raw=localStorage.getItem(name);
      if(!raw)continue;
      const next=await resealForRotation(raw,target,alternate);
      if(raw!==localStorage.getItem(name))throw Error('Dữ liệu kho bí mật vừa thay đổi ở cửa sổ khác.');
      if(next!==raw)localStorage.setItem(name,next);
    }
  }
  if(typeof indexedDB==='undefined')return;
  // Guard each affected account and note inside the one write transaction.
  for(const name of [STORES.ACCOUNTS,STORES.NOTES] as const){
    const rows=await idbGetAll<AccountItem|QuickNoteItem>(name);
    const puts:Array<AccountItem|QuickNoteItem>=[],checks:Array<{id:string;test:(current:unknown)=>boolean}>=[];
    for(const row of rows){
      if(!row.password)continue;
      const next=await resealForRotation(row.password,target,alternate);
      if(next===row.password)continue;
      puts.push({...row,password:next});
      checks.push({id:row.id,test:current=>samePersistedValue(row,current)});
    }
    if(puts.length)await idbMutateStoresAtomic({[name]:{puts,checks}});
  }
  await rewriteSnapshotCiphertexts(target,alternate);
}

async function rewriteSnapshotCiphertexts(target:CryptoKey,alternate:CryptoKey):Promise<void>{
  await ensureBuyoStorageMigrated();
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open(resolveSnapshotDbName(),1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('snapshots'))req.result.createObjectStore('snapshots',{keyPath:'id'});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||Error('Không thể đọc bản chụp.'));
    req.onblocked=()=>reject(Error('Kho bản chụp đang bị chặn.'));
  });
  try{
    const ids=await new Promise<IDBValidKey[]>((resolve,reject)=>{
      const tx=db.transaction('snapshots','readonly'),req=tx.objectStore('snapshots').getAllKeys();
      tx.oncomplete=()=>resolve(req.result||[]);
      tx.onerror=()=>reject(tx.error||req.error);tx.onabort=()=>reject(tx.error||Error('Không đọc được danh sách bản chụp.'));
    });
    for(const id of ids){
      const row=await new Promise<{id:string;payload:string}|undefined>((resolve,reject)=>{
        const tx=db.transaction('snapshots','readonly'),req=tx.objectStore('snapshots').get(id);
        tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error||req.error);tx.onabort=()=>reject(tx.error||Error('Không đọc được bản chụp.'));
      });
      if(!row||typeof row.payload!=='string'||!row.payload)continue;
      const payload=await resealForRotation(row.payload,target,alternate);
      if(payload===row.payload)continue;
      await new Promise<void>((resolve,reject)=>{
        const tx=db.transaction('snapshots','readwrite'),store=tx.objectStore('snapshots'),req=store.get(id);
        let failure:unknown;
        req.onsuccess=()=>{
          try{
            if(!samePersistedValue(row,req.result))throw Error('Bản chụp đã thay đổi trong lúc chuyển khóa.');
            store.put({...row,payload});
          }catch(err){failure=err;tx.abort();}
        };
        tx.oncomplete=()=>failure?reject(failure):resolve();
        tx.onerror=()=>reject(tx.error||req.error);tx.onabort=()=>reject(failure||tx.error||Error('Không thể ghi bản chụp.'));
      });
    }
  }finally{db.close();}
}

/** Crash recovery rolls all mixed ciphertext back to the still-persisted
 * old device key, retaining both non-extractable handles until complete. */
async function recoverPendingVaultRotation():Promise<void>{
  const journal=await getVaultKeyRecord<VaultRotationRecord>(VAULT_KEY_SLOTS.ROTATION_PENDING);
  if(!journal)return;
  if(journal.version!==1||!journal.id)throw Error('Hồ sơ chuyển khóa không hợp lệ. Dữ liệu được giữ nguyên.');
  validateMasterKey(journal.oldKey);validateMasterKey(journal.newKey);
  await rewriteVaultCiphertexts(journal.oldKey,journal.newKey);
  await finishVaultRotation(journal.id);
}

/**
 * Enable cryptographic PIN/Passphrase protection:
 * Generates a fresh master key, wraps it via PBKDF2-600k + AES-KW, re-encrypts all local secrets,
 * and deletes any unprotected master key from IndexedDB.
 */
export async function enablePinVaultProtection(
  secret:string,
  mode:LockCredentialMode='pin',
  iterations=VAULT_PBKDF2_ITERATIONS
):Promise<void>{
  await flushPendingVaultWrites();
  if(initPromise)await initPromise;
  if(rotationCompletion)throw Error('Kho bí mật đang chuyển khóa.');
  const epoch=vaultEpoch;
  let release!:()=>void;
  rotationCompletion=new Promise<void>(resolve=>{release=resolve;});
  await releaseVaultSession();
  try{
    return await withExclusiveVaultSession(()=>withExclusiveStorageLock('buyo_vault_master_init',async()=>{
      await recoverPendingVaultRotation();
      if(await hasWrappedMasterKey())throw Error('Kho bí mật đã có PIN. Vui lòng xác thực trước khi đổi.');
      let oldKey:CryptoKey|null=null;
      oldKey=await getVaultKeyRecord<CryptoKey>(VAULT_KEY_SLOTS.MASTER_KEY);
      if(!oldKey)oldKey=await getOrCreateInitialVaultMasterKey(await hasPersistedVaultCiphertext()?null:await generateMasterKey(false));
      validateMasterKey(oldKey);
      const transient=await generateMasterKey(true);
      const wrapped=await wrapMasterKeyWithSecret(transient,secret,'PIN',mode,iterations);
      const newKey=await toNonExtractableKey(transient);
      const journal:VaultRotationRecord={version:1,id:crypto.randomUUID(),oldKey,newKey};
      await putVaultKeyRecord(VAULT_KEY_SLOTS.ROTATION_PENDING,journal);
      try{
        await rewriteVaultCiphertexts(newKey,oldKey);
        if(epoch!==vaultEpoch)throw Error('Phiên kho bí mật đã khóa trước khi chuyển khóa hoàn tất.');
        await finishVaultRotation(journal.id,wrapped);
      }catch(err){
        try{
          await recoverPendingVaultRotation();
          if(epoch===vaultEpoch){activeVaultKey=oldKey;await hydrateUnlockedCache();}
        }catch{
          // Journal still holds the original and tentative non-extractable keys.
          activeVaultKey=null;unlockedSecretCache.clear();
          throw Error('Chuyển khóa chưa hoàn tất. Dữ liệu và khóa khôi phục vẫn được giữ; mở lại Buyo để phục hồi.');
        }
        throw err;
      }
      if(epoch===vaultEpoch){activeVaultKey=newKey;vaultLockedByPolicy=false;await hydrateUnlockedCache();dispatchVaultEvent(VAULT_UNLOCKED_EVENT);}
    }));
  }finally{
    try{if(activeVaultKey&&epoch===vaultEpoch)await holdVaultSession();}
    catch{activeVaultKey=null;unlockedSecretCache.clear();}
    finally{rotationCompletion=null;release();}
  }
}

/**
 * Unlock vault by cryptographically unwrapping the AES-KW master key with PIN/Passphrase.
 * Returns true ONLY if unwrapKey succeeds.
 */
export async function unlockVaultWithSecret(secret: string): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    return false;
  }
  const unwrapped = await unwrapMasterKeyWithSecret(wrappedRecord, secret, 'PIN', false);
  if (!unwrapped) {
    return false;
  }

  const epoch=vaultEpoch;
  await holdVaultSession();
  if(epoch!==vaultEpoch)return false;
  activeVaultKey = unwrapped;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  await migrateLegacySecrets();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
  }
  return true;
}

/**
 * Change PIN/Passphrase atomically without needing to re-encrypt every record:
 * Unwraps the master key with currentSecret, re-wraps the same master key with newSecret.
 */
export async function changePinVaultProtection(
  currentSecret: string,
  newSecret: string,
  newMode: LockCredentialMode = 'pin',
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    // Legacy user had PIN enabled before vault v2 wrapping existed -> create wrapped key now
    await enablePinVaultProtection(newSecret, newMode, iterations);
    return true;
  }
  const transientMasterKey = await unwrapMasterKeyWithSecret(wrappedRecord, currentSecret, 'PIN', true);
  if (!transientMasterKey) return false;

  const newWrapped = await wrapMasterKeyWithSecret(transientMasterKey, newSecret, 'PIN', newMode, iterations);
  await updateVaultSlotsGuarded(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,wrappedRecord,[
    {slot:VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,value:newWrapped},
  ]);
  activeVaultKey = await toNonExtractableKey(transientMasterKey);
  return true;
}

/**
 * Wrap the active master key with the user's Recovery Key so recovery preserves 100% of encrypted data.
 */
export async function wrapVaultKeyForRecovery(
  currentSecret: string,
  normalizedRecoveryKey: string,
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    // Migrate legacy PIN user first so master key exists in wrapped form
    await enablePinVaultProtection(currentSecret, 'pin', iterations);
  }
  const currentWrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!currentWrapped) return false;

  const transientMasterKey = await unwrapMasterKeyWithSecret(currentWrapped, currentSecret, 'PIN', true);
  if (!transientMasterKey) return false;

  const recoveryWrapped = await wrapMasterKeyWithSecret(
    transientMasterKey,
    normalizedRecoveryKey,
    'RECOVERY',
    undefined,
    iterations
  );
  await updateVaultSlotsGuarded(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,currentWrapped,[
    {slot:VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY,value:recoveryWrapped},
  ]);
  return true;
}

/**
 * Disable PIN protection and return to non-extractable device master key stored in IndexedDB.
 */
export async function disablePinVaultProtection(currentSecret: string): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    vaultLockedByPolicy = false;
    return initVault({ isLockEnabled: false });
  }
  const unwrappedNonExtractable = await unwrapMasterKeyWithSecret(wrappedRecord, currentSecret, 'PIN', false);
  if (!unwrappedNonExtractable) return false;

  await updateVaultSlotsGuarded(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,wrappedRecord,[
    {slot:VAULT_KEY_SLOTS.MASTER_KEY,value:unwrappedNonExtractable},
    {slot:VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,remove:true},
    {slot:VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY,remove:true},
  ]);

  await holdVaultSession();
  activeVaultKey = unwrappedNonExtractable;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
  return true;
}

/**
 * Unlock and disable PIN protection via Recovery Key while preserving all encrypted data.
 */
export async function unlockAndDisablePinWithRecovery(normalizedRecoveryKey: string): Promise<boolean> {
  const recoveryWrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(
    VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY
  );
  if (!recoveryWrapped) {
    // Legacy user without recovery-wrapped master key -> if no wrapped master key exists, unlock normally
    const hasWrapped = await hasWrappedMasterKey();
    if (!hasWrapped) {
      vaultLockedByPolicy = false;
      return initVault({ isLockEnabled: false });
    }
    return false;
  }

  const unwrappedNonExtractable = await unwrapMasterKeyWithSecret(
    recoveryWrapped,
    normalizedRecoveryKey,
    'RECOVERY',
    false
  );
  if (!unwrappedNonExtractable) return false;

  await updateVaultSlotsGuarded(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY,recoveryWrapped,[
    {slot:VAULT_KEY_SLOTS.MASTER_KEY,value:unwrappedNonExtractable},
    {slot:VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY,remove:true},
    {slot:VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY,remove:true},
  ]);

  await holdVaultSession();
  activeVaultKey = unwrappedNonExtractable;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  await migrateLegacySecrets();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
  }
  return true;
}

/**
 * Completely destroy all vault keys and clear memory (called on Wipe & Reset).
 */
export async function wipeVaultKeys(): Promise<void> {
  releaseVaultSession();
  vaultEpoch += 1;
  keyWriteVersions.clear();
  activeVaultKey = null;
  vaultLockedByPolicy = false;
  unlockedSecretCache.clear();
  await clearVaultKeyStore();
}

/**
 * Test-only reset helper to reset in-memory state between unit tests.
 */
export function __resetVaultMemoryForTests(): void {
  releaseVaultSession();
  vaultEpoch += 1;
  keyWriteVersions.clear();
  activeVaultKey = null;
  vaultLockedByPolicy = false;
  initPromise = null;
  unlockedSecretCache.clear();
}

/**
 * @deprecated Legacy read-only compatibility alias. Use `unsealSecret()` / `getCachedLocalSecret()`.
 */
export function unsealLocalSecret(stored: string | null | undefined): string {
  return unsealLegacyV1Secret(stored);
}
