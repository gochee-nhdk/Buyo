# Database & Local Persistence Audit (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Engine:** Browser IndexedDB v10 (`BUYO_WORKSPACE_DB`) + 4 Auxiliary DBs + `localStorage`  
**Status:** `VERIFIED` (code audit + `dbMigration.test.ts` + `backupService.test.ts` + `vault.test.ts`)

## 1. Schema Inventory (`client/src/services/storage/indexedDb.ts` & `dbMigration.ts`)

- **Canonical Database Version:** `DB_VERSION = 10` (`indexedDb.ts:8`).
- **5 Canonical Databases:**
  1. `BUYO_WORKSPACE_DB` (v10) — 9 active object stores:
     - `links` (`keyPath: 'id'`, indexes: `hangMuc`, `category`, `favorite`)
     - `accounts` (`keyPath: 'id'`, indexes: `software`, `username`)
     - `stores` (`keyPath: 'id'`, index: `storeCode`)
     - `activities` (`keyPath: 'id'`, index: `timestamp`)
     - `notes` (`keyPath: 'id'`, indexes: `updatedAt`, `pinned`, `title`)
     - `attachments` (`keyPath: 'id'`, indexes: `createdAt`, `hash`)
     - `purchase_orders` (`keyPath: 'id'`, indexes: `poNumber`, `deliveryDate`, `status`, `vendorCode`, `sourceHash`)
     - `po_files` (`keyPath: 'id'`, indexes: `poId`, `hash`)
     - `po_folders` (`keyPath: 'id'`, indexes: `sortOrder`, `pinned`, `updatedAt`)
     - Deprecated stores `scanned_docs` and `scanned_pages` are cleanly deleted on upgrade (`dbMigration.ts:128-133`).
  2. `BUYO_AUTO_SNAPSHOTS_DB` (pre-restore disk-backed safety snapshots)
  3. `BUYO_VAULT_KEYS` (WebCrypto non-extractable vault keys)
  4. `BUYO_LOCAL_BACKUP_HANDLE_DB` (File System Access API directory handle)
  5. `buyo_live_text_cache` (OCR result cache)

## 2. Concurrency, Migration & Backup Integrity

- **Cross-Tab Synchronization (`VERIFIED`):** Uses `BroadcastChannel('buyo_storage_sync')` and Web Locks API (`withExclusiveStorageLock`, with in-process mutex fallback) to prevent torn writes across multiple open tabs.
- **Zero-Data-Loss Legacy Migration (`VERIFIED`):** `dbMigration.ts` copies all 5 legacy `FM_*` databases into `BUYO_*`, verifies 100% record-count and primary-key parity before flipping `buyo_db_migrated_v1`, rolls back partial target DBs on `QuotaExceededError`, and retains legacy `FM_*` read-only until explicit user cleanup. Verified by `dbMigration.test.ts` (286ms, PASS).
- **Atomic Backup & Restore v1.3 (`VERIFIED`):** `backupService.ts` performs a single multi-store readonly IDB snapshot on export, deduplicates binary attachments/PO files via raw-byte SHA-256, binds header + payload checksum (`headerChecksum`) with AES-GCM-256 AAD for encrypted secrets, creates a pre-restore safety snapshot before importing, and commits/rolls back atomically via `idbReplaceAllStoresAtomic`. Verified by `backupService.test.ts` (3,645ms, PASS).

## 3. Observations

- **Docstring Minor Note (`VERIFIED` - P4 cosmetic):** `backupService.ts:8` comment mentions "all 8 stores atomically" whereas `ALL_STORE_NAMES` now includes 9 stores (after adding `po_folders`). Runtime code dynamically iterates `ALL_STORE_NAMES` and `STORES.PO_FOLDERS`, so actual backup/restore behavior is 100% accurate.
