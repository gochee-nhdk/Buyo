import { STORES, idbGetById, idbGetManyByIds, idbGetByIndex, idbGetAll, idbPut, idbMutateStoresAtomic, samePersistedValue, getActiveDbName } from './storage/indexedDb';
import { LEGACY_FM_DB_NAMES, listExistingDatabaseNames, openExistingDbReadOnly } from './storage/dbMigration';
import { formatFileSize } from './noteImageService';
import { autoBackupManager } from './autoBackupManager';
import { saveOrDownloadFile } from '../lib/platform';
import { logRecoveredError } from '@/lib/logger';

export interface StoredAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  blob?: Blob;
  dataUrl?: string;
  hash?: string;
  createdAt: string;
}

export interface AttachmentFallbackHint {
  name?: string;
  sizeStr?: string;
}

// Bounded LRU object URL cache for zero-latency preview without unbounded memory growth
const MAX_OBJECT_URL_CACHE_SIZE = 36;
const objectUrlCache = new Map<string, string>();

function getCachedObjectUrl(id: string): string | undefined {
  const url = objectUrlCache.get(id);
  if (!url) return undefined;
  // Refresh LRU recency
  objectUrlCache.delete(id);
  objectUrlCache.set(id, url);
  return url;
}

function setCachedObjectUrl(id: string, url: string): void {
  if (!url) return;
  if (objectUrlCache.has(id)) {
    const prev = objectUrlCache.get(id);
    if (prev && prev !== url) {
      try {
        URL.revokeObjectURL(prev);
      } catch (err) { logRecoveredError('attachmentService', err); }
    }
    objectUrlCache.delete(id);
  }
  while (objectUrlCache.size >= MAX_OBJECT_URL_CACHE_SIZE) {
    const oldestKey = objectUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = objectUrlCache.get(oldestKey);
    objectUrlCache.delete(oldestKey);
    if (oldestUrl) {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch (err) { logRecoveredError('attachmentService', err); }
    }
  }
  objectUrlCache.set(id, url);
}

function normalizeFileName(name?: string): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function extractSizeToken(sizeStr?: string): string {
  const raw = (sizeStr || '').trim();
  if (!raw) return '';
  const parts = raw.split('•');
  return (parts[parts.length - 1] || raw).trim().toLowerCase();
}

function decodeDataUrlToBlob(dataUrl: string, fallbackType?: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const colonIdx = header.indexOf(':');
    const semiIdx = header.indexOf(';');
    const mime =
      colonIdx >= 0 && semiIdx > colonIdx
        ? header.slice(colonIdx + 1, semiIdx)
        : fallbackType || 'application/octet-stream';
    const bstr = atob(body);
    const u8arr = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) u8arr[i] = bstr.charCodeAt(i);
    return new Blob([u8arr], { type: mime });
  } catch {
    return null;
  }
}

async function isBlobReadable(blob: Blob): Promise<boolean> {
  try {
    const probe = blob.size > 0 ? blob.slice(0, Math.min(16, blob.size)) : blob;
    await probe.arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

async function resolveReadableBlobFromRecord(
  record: StoredAttachment,
  selfHealInActiveDb: boolean
): Promise<Blob | null> {
  if (record.blob) {
    const readable = await isBlobReadable(record.blob);
    if (readable) {
      return record.blob;
    }
  }

  if (record.dataUrl) {
    const decoded = decodeDataUrlToBlob(record.dataUrl, record.type);
    if (decoded) {
      if (selfHealInActiveDb) {
        try {
          await idbPut<StoredAttachment>(STORES.ATTACHMENTS, {
            ...record,
            blob: decoded,
            size: record.size || decoded.size,
            type: record.type || decoded.type || 'application/octet-stream',
          });
        } catch (err) { logRecoveredError('attachmentService', err); }
      }
      return decoded;
    }
  }

  return null;
}

function findUniqueByHint(records: StoredAttachment[], hint?: AttachmentFallbackHint): StoredAttachment | null {
  const normTarget = normalizeFileName(hint?.name);
  if (!normTarget) return null;
  const targetSizeToken = extractSizeToken(hint?.sizeStr);

  const nameMatches = records.filter((rec) => normalizeFileName(rec.name) === normTarget);
  if (nameMatches.length === 0) return null;

  if (targetSizeToken) {
    const exactMatches = nameMatches.filter(
      (rec) => formatFileSize(rec.size).trim().toLowerCase() === targetSizeToken
    );
    if (exactMatches.length === 1) return exactMatches[0];
    if (exactMatches.length > 1) return null;
  }

  return nameMatches.length === 1 ? nameMatches[0] : null;
}

async function readLegacyWorkspaceAttachment(
  id: string,
  hint?: AttachmentFallbackHint
): Promise<StoredAttachment | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const knownNames = await listExistingDatabaseNames(indexedDB);
    const legacyDb = await openExistingDbReadOnly(indexedDB, LEGACY_FM_DB_NAMES.WORKSPACE, knownNames);
    if (!legacyDb) return null;

    try {
      if (!legacyDb.objectStoreNames.contains(STORES.ATTACHMENTS)) return null;
      const exactRecord = await new Promise<StoredAttachment | undefined>((resolve) => {
        try {
          const tx = legacyDb.transaction(STORES.ATTACHMENTS, 'readonly');
          const req = tx.objectStore(STORES.ATTACHMENTS).get(id);
          req.onsuccess = () => resolve(req.result as StoredAttachment | undefined);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      });
      if (exactRecord) return exactRecord;

      if (!hint?.name) return null;
      const allLegacy = await new Promise<StoredAttachment[]>((resolve) => {
        try {
          const tx = legacyDb.transaction(STORES.ATTACHMENTS, 'readonly');
          const req = tx.objectStore(STORES.ATTACHMENTS).getAll();
          req.onsuccess = () => resolve((req.result as StoredAttachment[]) || []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
      return findUniqueByHint(allLegacy, hint);
    } finally {
      try {
        legacyDb.close();
      } catch (err) { logRecoveredError('attachmentService', err); }
    }
  } catch {
    return null;
  }
}

async function computeBufferSha256(buffer: ArrayBuffer, size: number, type: string): Promise<string> {
  try {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // Fallback pseudo-hash for non-crypto test environments
    return `hash_${size}_${type || 'bin'}`;
  }
}

/**
 * Computes SHA-256 checksum for a Blob or File using Web Crypto API.
 */
export async function computeBlobSha256(blob: Blob): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    return computeBufferSha256(buffer, blob.size, blob.type);
  } catch {
    return `hash_${blob.size}_${blob.type || 'bin'}`;
  }
}

export const attachmentService = {
  /** Prepare bytes without publishing an orphan. The owning note commits
   * this record in the same indexedDB transaction as the new file card.
   * Existing content-addressed files retain deduplication (including legacy IDs).
   */
  async prepareNoteAttachment(file: File | Blob, name: string): Promise<{ record: StoredAttachment; sizeStr: string }> {
    const type = file.type || 'application/octet-stream';
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength !== file.size) throw new Error('Không thể đọc trọn vẹn dữ liệu tệp.');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), b => b.toString(16).padStart(2, '0')).join('');
    const duplicate = await idbGetByIndex<StoredAttachment>(STORES.ATTACHMENTS, 'hash', hash);
    const same = duplicate?.size === file.size && !duplicate.id.startsWith('att_img_') ? duplicate : undefined;
    const record: StoredAttachment = {
      id: same?.id ?? 'att_doc_sha256_' + hash,
      name: same?.name ?? name, type: same?.type ?? type,
      size: file.size, blob: new Blob([buffer], { type: same?.type ?? type }),
      hash, createdAt: same?.createdAt ?? new Date().toISOString(),
    };
    return { record, sizeStr: formatFileSize(record.size) };
  },

  /**
   * Save a heavy file or blob directly into IndexedDB as an immutable, detached in-memory Blob
   * (never persisting disk-backed File handles that can throw NotReadableError on Chromium/Windows).
   * BUG-012: Calculates SHA-256 hash to deduplicate files (e.g. FM_FOR WORK.xlsx uploaded multiple times).
   * Returns a lightweight ID and formatted size string to embed in HTML.
   */
  async saveAttachment(file: File | Blob, name: string): Promise<{ id: string; size: number; sizeStr: string; url: string }> {
    const mimeType = file.type || 'application/octet-stream';
    const rawBuffer = await file.arrayBuffer();
    const detachedBlob = new Blob([rawBuffer], { type: mimeType });
    if (detachedBlob.size !== file.size) {
      throw new Error(`Không thể đọc trọn vẹn dữ liệu tệp "${name}" (${detachedBlob.size}/${file.size} bytes).`);
    }

    const hash = await computeBufferSha256(rawBuffer, detachedBlob.size, mimeType);

    // BUG-012: O(1) index lookup by SHA-256 hash instead of loading all blobs into RAM
    try {
      const duplicate = await idbGetByIndex<StoredAttachment>(STORES.ATTACHMENTS, 'hash', hash);

      if (duplicate) {
        // Self-heal legacy disk-backed duplicate if unreadable
        const readableDuplicate = await resolveReadableBlobFromRecord(duplicate, true);
        const healthyBlob = readableDuplicate || detachedBlob;
        if (!readableDuplicate) {
          try {
            await idbPut<StoredAttachment>(STORES.ATTACHMENTS, {
              ...duplicate,
              blob: detachedBlob,
              size: detachedBlob.size,
              type: mimeType,
            });
          } catch (err) { logRecoveredError('attachmentService', err); }
        }

        let bUrl = getCachedObjectUrl(duplicate.id);
        if (!bUrl) {
          try {
            bUrl = URL.createObjectURL(healthyBlob);
            setCachedObjectUrl(duplicate.id, bUrl);
          } catch (err) { logRecoveredError('attachmentService', err); }
        }

        return {
          id: duplicate.id,
          size: duplicate.size || detachedBlob.size,
          sizeStr: formatFileSize(duplicate.size || detachedBlob.size),
          url: bUrl || '',
        };
      }
    } catch (err) { logRecoveredError('attachmentService', err); }

    const id = 'att_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
    const record: StoredAttachment = {
      id,
      name,
      type: mimeType,
      size: detachedBlob.size,
      blob: detachedBlob,
      hash,
      createdAt: new Date().toISOString(),
    };

    await idbPut<StoredAttachment>(STORES.ATTACHMENTS, record);

    // Trigger reactive auto-backup whenever new attachment is committed
    autoBackupManager.scheduleSync(2500);

    // Cache the object URL in memory from the detached Blob
    let bUrl = '';
    try {
      bUrl = URL.createObjectURL(detachedBlob);
      setCachedObjectUrl(id, bUrl);
    } catch (err) { logRecoveredError('attachmentService', err); }

    return {
      id,
      size: detachedBlob.size,
      sizeStr: formatFileSize(detachedBlob.size),
      url: bUrl,
    };
  },

  /**
   * Retrieves an attachment's raw Blob directly from IndexedDB, with 3-tier self-healing:
   * (1) Exact ID lookup in active DB (self-healing unreadable legacy File handles from dataUrl),
   * (2) Unique name + sizeStr match in active DB,
   * (3) Read-only fallback to legacy FM_WORKSPACE_DB (copying recovered bytes as detached Blob into active DB).
   */
  async getAttachmentBlob(
    id: string,
    fallbackHint?: AttachmentFallbackHint
  ): Promise<{ blob: Blob; name: string; size: number; type: string; sizeStr: string; recoveredId?: string } | null> {
    try {
      // Tier 1: Exact ID lookup in active DB
      const record = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, id);
      if (record) {
        const blob = await resolveReadableBlobFromRecord(record, true);
        if (blob) {
          return {
            blob,
            name: record.name,
            size: record.size || blob.size,
            type: record.type || blob.type || 'application/octet-stream',
            sizeStr: formatFileSize(record.size || blob.size),
          };
        }
      }

      // Tier 2: Unique name (+ sizeStr) match in active STORES.ATTACHMENTS
      if (fallbackHint?.name) {
        try {
          const allRecords = await idbGetAll<StoredAttachment>(STORES.ATTACHMENTS);
          const matched = findUniqueByHint(allRecords, fallbackHint);
          if (matched) {
            const blob = await resolveReadableBlobFromRecord(matched, true);
            if (blob) {
              return {
                blob,
                name: matched.name,
                size: matched.size || blob.size,
                type: matched.type || blob.type || 'application/octet-stream',
                sizeStr: formatFileSize(matched.size || blob.size),
                recoveredId: matched.id,
              };
            }
          }
        } catch (err) { logRecoveredError('attachmentService', err); }
      }

      // Tier 3: Read-only recovery from legacy FM_WORKSPACE_DB without resurrecting deleted DBs
      const legacyRecord = await readLegacyWorkspaceAttachment(id, fallbackHint);
      if (legacyRecord) {
        const legacyBlob = await resolveReadableBlobFromRecord(legacyRecord, false);
        if (legacyBlob) {
          try {
            const buf = await legacyBlob.arrayBuffer();
            const detachedBlob = new Blob([buf], {
              type: legacyRecord.type || legacyBlob.type || 'application/octet-stream',
            });
            const migratedId = legacyRecord.id || id;
            const migratedRecord: StoredAttachment = {
              id: migratedId,
              name: legacyRecord.name || fallbackHint?.name || 'Tệp đính kèm',
              type: detachedBlob.type,
              size: detachedBlob.size,
              blob: detachedBlob,
              hash: legacyRecord.hash,
              createdAt: legacyRecord.createdAt || new Date().toISOString(),
            };
            await idbPut<StoredAttachment>(STORES.ATTACHMENTS, migratedRecord);
            return {
              blob: detachedBlob,
              name: migratedRecord.name,
              size: migratedRecord.size,
              type: migratedRecord.type,
              sizeStr: formatFileSize(migratedRecord.size),
              ...(migratedId !== id ? { recoveredId: migratedId } : {}),
            };
          } catch (err) { logRecoveredError('attachmentService', err); }
        }
      }

      return null;
    } catch (err) {
      console.error('Lỗi khi truy xuất Blob từ IndexedDB:', err);
      return null;
    }
  },

  /**
   * Retrieves an attachment by ID from IndexedDB, reusing cached Blob URLs to prevent memory leaks.
   */
  async getAttachment(
    id: string,
    fallbackHint?: AttachmentFallbackHint
  ): Promise<{ blob: Blob; url: string; name: string; size: number; sizeStr?: string; recoveredId?: string } | null> {
    try {
      const res = await this.getAttachmentBlob(id, fallbackHint);
      if (!res) return null;

      const cacheKey = res.recoveredId || id;
      let cachedUrl = getCachedObjectUrl(cacheKey);
      if (!cachedUrl) {
        cachedUrl = URL.createObjectURL(res.blob);
        setCachedObjectUrl(cacheKey, cachedUrl);
      }
      return {
        blob: res.blob,
        url: cachedUrl,
        name: res.name,
        size: res.size,
        sizeStr: res.sizeStr,
        ...(res.recoveredId ? { recoveredId: res.recoveredId } : {}),
      };
    } catch (err) {
      console.error('Lỗi khi truy xuất tệp từ IndexedDB:', err);
      return null;
    }
  },

  /**
   * Directly triggers download for an attachment using an isolated temporary blob URL
   * so the shared `objectUrlCache` entry is NEVER prematurely revoked (fixes Use-After-Revoke).
   * Returns `true` if the file was found and downloaded, `false` if missing from storage.
   */
  async downloadAttachment(
    id: string,
    fallbackName?: string,
    fallbackHint?: AttachmentFallbackHint,
    onRecoveredId?: (recoveredId: string) => void
  ): Promise<boolean> {
    const att = await this.getAttachmentBlob(id, fallbackHint);
    if (!att) return false;
    if (att.recoveredId) {
      onRecoveredId?.(att.recoveredId);
    }
    await saveOrDownloadFile({
      blob: att.blob,
      filename: fallbackName || att.name || 'tep_tin',
      mimeType: att.blob.type || 'application/octet-stream',
    });
    return true;
  },

  /**
   * Revoke and clear all cached object URLs (used during full local wipe / teardown).
   */
  revokeAllObjectUrls(): void {
    for (const url of objectUrlCache.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch (err) { logRecoveredError('attachmentService', err); }
    }
    objectUrlCache.clear();
  },

  /**
   * Expose cache size for diagnostics & regression tests.
   */
  getCachedUrlForTesting(id: string): string | undefined {
    return objectUrlCache.get(id);
  },

  /**
   * Delete only the candidate orphans from an authoritative note scan, then
   * release their object URLs. One guarded batch regardless of file count.
   */
  async deleteAttachmentsAfterReferenceScan(ids: readonly string[], referenceSnapshot: unknown[], dbName: string): Promise<string[]> {
    if (!ids.length || getActiveDbName() !== dbName) return [];
    let deleted: string[];
    // Another tab may attach the same deduplicated bytes or restore a note
    // between the scan and deletion. Guard both stores in one transaction.
    try {
      const uniqueIds = [...new Set(ids)];
      const current = await idbGetManyByIds<StoredAttachment>(STORES.ATTACHMENTS, uniqueIds);
      if (getActiveDbName() !== dbName) return [];
      const records = current.filter((value): value is StoredAttachment => value !== null);
      if (!records.length) return [];
      deleted = records.map(value => value.id);
      await idbMutateStoresAtomic({
        [STORES.NOTES]: { snapshot: referenceSnapshot },
        [STORES.ATTACHMENTS]: { deletes: deleted, checks: records.map(record => ({
          id: record.id, test: value => samePersistedValue(record, value),
        })) },
      });
    } catch {
      // A changed graph is not proof of an orphan. Retain bytes for safety.
      return [];
    }
    for (const id of deleted) {
      const cachedUrl = objectUrlCache.get(id);
      if (!cachedUrl) continue;
      try {
        URL.revokeObjectURL(cachedUrl);
      } catch (err) { logRecoveredError('attachmentService', err); }
      objectUrlCache.delete(id);
    }
    autoBackupManager.scheduleSync(2500);
    return deleted;
  },
};
