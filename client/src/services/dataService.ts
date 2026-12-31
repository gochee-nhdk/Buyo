import { sealSecret, unsealSecret } from './localSecretVault';
import { parseImportedAccountPassword } from './accountCredentialSemantics';
import { sanitizeUrl } from '@/lib/sanitizeHtml';
import {
  idbCount,
  idbGetAll,
  idbGetById,
  idbPut,
  idbBulkPut,
  idbMutateStoresAtomic,
  samePersistedValue,
  idbDelete,
  idbClearAll,
  getActiveUserId,
  notifyCrossTabStorageChange,
  withExclusiveStorageLock,
  STORES,
} from './storage/indexedDb';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  ActivityLogItem,
  QuickNoteItem,
  WorkspaceSummary,
} from '@/types/workspace';
import { initialLinks, initialAccounts, initialStores } from '@/data/seedData';
import { autoBackupManager, registerWorkspaceSummaryProvider } from './autoBackupManager';
import { noteService } from './noteService';
import { attachmentService } from './attachmentService';
import { clearCompanyProfile } from './companyProfileService';
import { clearCustomNoteTemplates } from '@/components/notes/quick-note/noteTemplates';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { logRecoveredError } from '@/lib/logger';

const generateId = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

const SEEDED_KEY_PREFIX = 'fm_workspace_seeded';
const getSeededKey = (): string => {
  const uid = getActiveUserId();
  return uid ? `${SEEDED_KEY_PREFIX}_${uid}` : SEEDED_KEY_PREFIX;
};
const isCloudWorkspacePendingInit = (): boolean => {
  const uid = getActiveUserId();
  if (!uid || typeof localStorage === 'undefined') return false;
  return localStorage.getItem(`fm_workspace_initialized_${uid}`) !== 'true';
};

export const WORKSPACE_SEARCH_CHANGED_EVENT = 'buyo:workspace-search-changed';

/** Notify local-search cache and other tabs only after data commits. */
export function announceWorkspaceMutation(domains: string[]): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
    try { window.dispatchEvent(new CustomEvent(WORKSPACE_SEARCH_CHANGED_EVENT, { detail: { domains } })); }
    catch (err) { logRecoveredError('dataService', err); }
  }
  notifyCrossTabStorageChange(domains);
}

class DataService {
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        // Wait for cloud auto-restore check to complete before inserting sample seed data
        if (isCloudWorkspacePendingInit()) {
          return;
        }

        const seededKey = getSeededKey();
        const isSeeded = typeof localStorage !== 'undefined' ? localStorage.getItem(seededKey) : null;
        if (isSeeded === 'true') {
          this.initialized = true;
          return;
        }

        const [existingLinks, existingAccounts, existingStores] = await Promise.all([
          idbGetAll<LinkItem>(STORES.LINKS),
          idbGetAll<AccountItem>(STORES.ACCOUNTS),
          idbGetAll<StoreItem>(STORES.STORES),
        ]);

        // Only seed on the VERY FIRST EVER installation if user hasn't explicitly cleared
        if (!isSeeded && existingLinks.length === 0 && existingAccounts.length === 0 && existingStores.length === 0) {
          await Promise.all([
            initialLinks.length > 0 ? idbBulkPut(STORES.LINKS, initialLinks) : Promise.resolve(),
            initialAccounts.length > 0 ? idbBulkPut(STORES.ACCOUNTS, initialAccounts) : Promise.resolve(),
            initialStores.length > 0 ? idbBulkPut(STORES.STORES, initialStores) : Promise.resolve(),
          ]);
        }
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(seededKey, 'true');
        }

        this.initialized = true;
      } catch (err) {
        console.error('Failed to initialize local workspace storage:', err);
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  /**
   * Recheck persisted duplicate keys during commit; prepare/seal every row
   * before an atomic write so a failed paste is safe to retry.
   */
  async importQuickPasteRows(
    tab: 'accounts' | 'links' | 'stores',
    rows: readonly string[][],
    skipDuplicates: boolean
  ): Promise<{ created: number; skipped: number }> {
    await this.ensureInitialized();
    return withExclusiveStorageLock('buyo_workspace_mutation', async () => {
      const storeName = tab === 'accounts' ? STORES.ACCOUNTS : tab === 'links' ? STORES.LINKS : STORES.STORES;
      const existing = await idbGetAll<AccountItem | LinkItem | StoreItem>(storeName);
      const keyFor = (row: AccountItem | LinkItem | StoreItem): string =>
        'software' in row
          ? JSON.stringify([row.software.trim().toLowerCase(), row.username.trim().toLowerCase()])
          : 'hangMuc' in row
          ? JSON.stringify([row.hangMuc.trim().toLowerCase(), (row.link || '').trim().toLowerCase()])
          : row.storeCode.trim().toUpperCase();
      const seen = new Set(existing.map(keyFor));
      const incoming: Array<AccountItem | LinkItem | StoreItem> = [];
      let skipped = 0;
      const now = new Date().toISOString();
      for (const cols of rows) {
        const first = (cols[0] || '').trim();
        const second = (cols[1] || '').trim();
        if (!first || !second) throw new Error('Dòng dữ liệu dán nhanh không hợp lệ.');
        const base = { id: generateId(), createdAt: now, updatedAt: now };
        const item: AccountItem | LinkItem | StoreItem = tab === 'accounts'
          ? { ...base, software: first, username: second, link: sanitizeUrl(cols[3] || ''), note: (cols[4] || '').trim() }
          : tab === 'links'
          ? { ...base, hangMuc: first, link: sanitizeUrl(second), category: (cols[2] || '').trim() || 'Chung', note: (cols[3] || '').trim(), favorite: false }
          : { ...base, storeCode: first.toUpperCase(), address: second, googleMaps: sanitizeUrl(cols[2] || ''), type: (cols[3] || '').trim() || 'Standard' };
        const key = keyFor(item);
        if (skipDuplicates && seen.has(key)) { skipped++; continue; }
        if ('software' in item) {
          const password = parseImportedAccountPassword(cols[2]);
          item.password = password ? await sealSecret(password) : '';
        }
        seen.add(key);
        incoming.push(item);
      }
      if (incoming.length > 0) {
        await idbMutateStoresAtomic({ [storeName]: { puts: incoming } });
        void this.logActivity('import', 'ALL', 'quick-paste', `Đã dán nhanh ${incoming.length} dòng.`);
      }
      return { created: incoming.length, skipped };
    });
  }

  // ==================== ACTIVITY LOG ====================
  // Note: NEVER pass password into details or log records!
  private activityWritesSincePrune = 0;

  private async pruneOldActivities(maxEntries = 400): Promise<void> {
    try {
      const items = await idbGetAll<ActivityLogItem>(STORES.ACTIVITIES);
      if (items.length <= maxEntries) return;
      const sorted = items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      const stale = sorted.slice(maxEntries);
      await Promise.all(stale.map((item) => idbDelete(STORES.ACTIVITIES, item.id).catch(() => {})));
    } catch (err) { logRecoveredError('dataService', err); }
  }

  async logActivity(
    action: ActivityLogItem['action'],
    dataset: ActivityLogItem['dataset'],
    recordId: string,
    details: string
  ): Promise<void> {
    if (action !== 'export') {
      const domain = dataset === 'LINK' ? 'links' : dataset === 'ACCOUNT' ? 'accounts' : dataset === 'STORE' ? 'stores' : 'all';
      announceWorkspaceMutation([domain]);
    }
    try {
      const activity: ActivityLogItem = {
        id: generateId(),
        timestamp: new Date().toISOString(),
        action,
        dataset,
        recordId,
        details,
      };
      await idbPut(STORES.ACTIVITIES, activity);
      this.activityWritesSincePrune += 1;
      if (this.activityWritesSincePrune === 1 || this.activityWritesSincePrune >= 25) {
        this.activityWritesSincePrune = 2;
        void this.pruneOldActivities();
      }
      // Auto-sync workspace to server dual-storage
      autoBackupManager.scheduleSync();
    } catch (err) {
      console.warn('Failed to log workspace activity:', err);
    }
  }

  async getActivities(limit = 30): Promise<ActivityLogItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<ActivityLogItem>(STORES.ACTIVITIES);
    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  // ==================== LINKS ====================
  async getLinks(): Promise<LinkItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<LinkItem>(STORES.LINKS);
    return items.sort((a, b) => {
      if (a.favorite && !b.favorite) return -1;
      if (!a.favorite && b.favorite) return 1;
      return (a.stt ?? 999999) - (b.stt ?? 999999);
    });
  }

  async createLink(data: Omit<LinkItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<LinkItem> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const newLink: LinkItem = {
      ...data,
      id: generateId(),
      favorite: !!data.favorite,
      createdAt: now,
      updatedAt: now,
    };
    await idbPut(STORES.LINKS, newLink);
    void this.logActivity('create', 'LINK', newLink.id, `Đã thêm liên kết: ${newLink.hangMuc}`);
    return newLink;
  }

  async updateLink(id: string, data: Partial<Omit<LinkItem, 'id' | 'createdAt'>>): Promise<LinkItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<LinkItem>(STORES.LINKS, id);
    if (!existing) throw new Error('Liên kết không tồn tại');

    const updated: LinkItem = {
      ...existing,
      ...data,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(STORES.LINKS, updated);
    void this.logActivity('update', 'LINK', updated.id, `Đã cập nhật liên kết: ${updated.hangMuc}`);
    return updated;
  }

  async toggleFavoriteLink(id: string): Promise<LinkItem> {
    const existing = await idbGetById<LinkItem>(STORES.LINKS, id);
    if (!existing) throw new Error('Liên kết không tồn tại');
    return this.updateLink(id, { favorite: !existing.favorite });
  }

  async deleteLink(id: string): Promise<void> {
    await this.deleteWorkspaceItems('links',[id]);
  }

  async reorderLinks(items: LinkItem[]): Promise<void> {
    await this.ensureInitialized();
    const updated = items.map((item, index) => ({
      ...item,
      stt: index + 1,
      updatedAt: new Date().toISOString(),
    }));
    await idbBulkPut(STORES.LINKS, updated);
    announceWorkspaceMutation(['links']);
    autoBackupManager.scheduleSync();
  }

  // ==================== ACCOUNTS ====================
  async getAccounts(): Promise<AccountItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const decrypted = await Promise.all(
      items.map(async (item) => {
        let plainPassword = '';
        if (item.password) {
          try {
            plainPassword = await unsealSecret(item.password);
          } catch {
            plainPassword = '';
          }
        }
        return {
          ...item,
          password: plainPassword,
        };
      })
    );
    return decrypted.sort((a, b) => (a.stt ?? 999999) - (b.stt ?? 999999));
  }

  async reorderAccounts(items: AccountItem[]): Promise<void> {
    await this.ensureInitialized();
    const existingRecords = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingById = new Map(existingRecords.map((acc) => [acc.id, acc]));
    const now = new Date().toISOString();
    const updated = await Promise.all(
      items.map(async (item, index) => {
        const existing = existingById.get(item.id);
        // Preserve existing sealed ciphertext whenever UI state has empty password (e.g., locked vault / transient unseal failure)
        const sealedPassword = item.password
          ? await sealSecret(item.password)
          : (existing?.password ?? '');
        return {
          ...existing,
          ...item,
          password: sealedPassword,
          stt: index + 1,
          updatedAt: now,
        };
      })
    );
    await idbBulkPut(STORES.ACCOUNTS, updated);
    announceWorkspaceMutation(['accounts']);
    autoBackupManager.scheduleSync();
  }

  async createAccount(data: Omit<AccountItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<AccountItem> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const plainPassword = data.password ?? '';
    const storedAccount: AccountItem = {
      ...data,
      password: plainPassword ? await sealSecret(plainPassword) : '',
      id: generateId(),
      createdAt: now,
      updatedAt: now,
    };
    await idbPut(STORES.ACCOUNTS, storedAccount);
    // Security: DO NOT log password in activity details!
    void this.logActivity('create', 'ACCOUNT', storedAccount.id, `Đã thêm tài khoản: ${storedAccount.software} (${storedAccount.username})`);
    return { ...storedAccount, password: plainPassword };
  }

  async updateAccount(id: string, data: Partial<Omit<AccountItem, 'id' | 'createdAt'>>): Promise<AccountItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<AccountItem>(STORES.ACCOUNTS, id);
    if (!existing) throw new Error('Tài khoản không tồn tại');

    const passwordProvided = data.password !== undefined;
    const nextStoredPassword = passwordProvided
      ? (data.password ? await sealSecret(data.password) : '')
      : (existing.password ?? '');
    const nextPlainPassword = passwordProvided
      ? (data.password ?? '')
      : (existing.password ? await unsealSecret(existing.password).catch(() => '') : '');
    const updated: AccountItem = {
      ...existing,
      ...data,
      password: nextStoredPassword,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(STORES.ACCOUNTS, updated);
    // Security: DO NOT log password in activity details!
    void this.logActivity('update', 'ACCOUNT', updated.id, `Đã cập nhật tài khoản: ${updated.software} (${updated.username})`);
    return { ...updated, password: nextPlainPassword };
  }

  async toggleFavoriteAccount(id: string): Promise<AccountItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<AccountItem>(STORES.ACCOUNTS, id);
    if (!existing) throw new Error('Tài khoản không tồn tại');
    return this.updateAccount(id, { favorite: !existing.favorite });
  }

  async deleteAccount(id: string): Promise<void> {
    await this.deleteWorkspaceItems('accounts',[id]);
  }

  // ==================== STORES ====================
  async getStores(): Promise<StoreItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<StoreItem>(STORES.STORES);
    return items.sort((a, b) => {
      if (a.stt != null && b.stt != null) return a.stt - b.stt;
      if (a.stt != null) return -1;
      if (b.stt != null) return 1;
      return a.storeCode.localeCompare(b.storeCode);
    });
  }

  async reorderStores(items: StoreItem[]): Promise<void> {
    await this.ensureInitialized();
    const updated = items.map((item, index) => ({
      ...item,
      stt: index + 1,
      updatedAt: new Date().toISOString(),
    }));
    await idbBulkPut(STORES.STORES, updated);
    announceWorkspaceMutation(['stores']);
    autoBackupManager.scheduleSync();
  }

  async createStore(data: Omit<StoreItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<StoreItem> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const newStore: StoreItem = {
      ...data,
      id: generateId(),
      createdAt: now,
      updatedAt: now,
    };
    await idbPut(STORES.STORES, newStore);
    void this.logActivity('create', 'STORE', newStore.id, `Đã thêm cửa hàng: ${newStore.storeCode}`);
    return newStore;
  }

  async updateStore(id: string, data: Partial<Omit<StoreItem, 'id' | 'createdAt'>>): Promise<StoreItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<StoreItem>(STORES.STORES, id);
    if (!existing) throw new Error('Cửa hàng không tồn tại');

    const updated: StoreItem = {
      ...existing,
      ...data,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(STORES.STORES, updated);
    void this.logActivity('update', 'STORE', updated.id, `Đã cập nhật cửa hàng: ${updated.storeCode}`);
    return updated;
  }

  async toggleFavoriteStore(id: string): Promise<StoreItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<StoreItem>(STORES.STORES, id);
    if (!existing) throw new Error('Cửa hàng không tồn tại');
    return this.updateStore(id, { favorite: !existing.favorite });
  }

  async deleteStore(id: string): Promise<void> {
    await this.deleteWorkspaceItems('stores',[id]);
  }

  /** All selected records commit in one guarded transaction, including
   * absent IDs, so a concurrent edit/restore cannot be silently deleted. */
  async deleteWorkspaceItems(type:'links'|'accounts'|'stores',ids:readonly string[]):Promise<number> {
    await this.ensureInitialized();
    const selected=[...new Set(ids)].filter(Boolean);
    if(!selected.length)return 0;
    return withExclusiveStorageLock('buyo_workspace_mutation',async()=>{
      const name=type==='links'?STORES.LINKS:type==='accounts'?STORES.ACCOUNTS:STORES.STORES;
      const dataset=type==='links'?'LINK':type==='accounts'?'ACCOUNT':'STORE';
      const rows=await Promise.all(selected.map(id=>idbGetById<LinkItem|AccountItem|StoreItem>(name,id)));
      await idbMutateStoresAtomic({[name]:{
        deletes:selected,
        checks:selected.map((id,i)=>({id,test:(current:unknown)=>samePersistedValue(rows[i],current)})),
      }});
      const deleted=rows.filter(Boolean).length;
      if(deleted){
        const row=rows[0];
        const label=selected.length===1&&row
          ? ('hangMuc' in row?row.hangMuc:'software' in row?`${row.software} (${row.username})`:row.storeCode)
          : `${deleted} mục đã chọn`;
        void this.logActivity('delete',dataset,selected.length===1?selected[0]:`batch:${generateId()}`,`Đã xóa: ${label}`);
        autoBackupManager.scheduleSync();
      }
      return deleted;
    });
  }

  // ==================== WORKSPACE SUMMARY ====================
  /**
   * Fast count-only summary using `idbCount` (ZERO AES password decryption!).
   * Used by `autoBackupManager` so background snapshot checks never touch the secret vault.
   */
  async getWorkspaceCountsFast(): Promise<{
    totalLinks: number;
    totalAccounts: number;
    totalStores: number;
    totalNotes: number;
    totalTodos: number;
    totalPOs: number;
  }> {
    await this.ensureInitialized();
    const [totalLinks, totalAccounts, totalStores, totalPOs, rawNotes] = await Promise.all([
      idbCount(STORES.LINKS).catch(() => 0),
      idbCount(STORES.ACCOUNTS).catch(() => 0),
      idbCount(STORES.STORES).catch(() => 0),
      idbCount(STORES.PURCHASE_ORDERS).catch(() => 0),
      idbGetAll<QuickNoteItem>(STORES.NOTES).catch(() => [] as QuickNoteItem[]),
    ]);
    let totalNotes = 0;
    let totalTodos = 0;
    for (const n of rawNotes) {
      const rawChecklist = n.checklistContent || (n.noteType === 'checklist' ? n.content : '') || '';
      if (rawChecklist) {
        for (const rawLine of rawChecklist.split('\n')) {
          const t = rawLine.trim();
          if (
            (t.startsWith('- [ ]') || t.startsWith('- [x]') || t.startsWith('- [X]') ||
             t.startsWith('* [ ]') || t.startsWith('* [x]') || t.startsWith('* [X]')) &&
            t.slice(5).trim().length > 0
          ) {
            totalTodos += 1;
          }
        }
      }
      if (n.noteType !== 'checklist') {
        totalNotes += 1;
      }
    }
    return {
      totalLinks,
      totalAccounts,
      totalStores,
      totalNotes,
      totalTodos,
      totalPOs,
    };
  }

  async getWorkspaceSummary(): Promise<WorkspaceSummary> {
    await this.ensureInitialized();
    const [links, totalAccounts, stores, activities, rawNotes] = await Promise.all([
      this.getLinks(),
      idbCount(STORES.ACCOUNTS).catch(() => 0),
      this.getStores(),
      this.getActivities(10),
      idbGetAll<QuickNoteItem>(STORES.NOTES).catch(() => [] as QuickNoteItem[]),
    ]);

    let totalNotes = 0;
    let totalTodos = 0;
    for (const n of rawNotes) {
      const rawChecklist = n.checklistContent || (n.noteType === 'checklist' ? n.content : '') || '';
      if (rawChecklist) {
        for (const rawLine of rawChecklist.split('\n')) {
          const t = rawLine.trim();
          if (
            (t.startsWith('- [ ]') || t.startsWith('- [x]') || t.startsWith('- [X]') ||
             t.startsWith('* [ ]') || t.startsWith('* [x]') || t.startsWith('* [X]')) &&
            t.slice(5).trim().length > 0
          ) {
            totalTodos += 1;
          }
        }
      }
      if (n.noteType !== 'checklist') {
        totalNotes += 1;
      }
    }

    return {
      totalLinks: links.length,
      totalAccounts,
      totalStores: stores.length,
      totalNotes,
      totalTodos,
      favoriteLinks: links.filter((l) => l.favorite),
      recentStores: stores.slice(0, 5),
      recentActivities: activities,
    };
  }

  // ==================== SYSTEM ACTIONS ====================
  async clearAllData(): Promise<void> {
    await withExclusiveStorageLock('buyo_workspace_mutation', async () => {
      // Cancel any pending debounced auto-backup so clearing never writes an empty snapshot right after wipe
      autoBackupManager.cancelPendingSync();

      // Close secondary liveTextService DB handle BEFORE deleteDatabase so deletion is never blocked (`onblocked`)
      try {
        const { closeLiveTextCacheDb } = await import('./liveTextService');
        await closeLiveTextCacheDb();
      } catch (err) { logRecoveredError('dataService', err); }

      // Revoke cached attachment blob URLs before clearing IDB stores
      try {
        attachmentService.revokeAllObjectUrls();
      } catch (err) { logRecoveredError('dataService', err); }

      // Atomically wipe all 8 primary workspace stores in a single transaction
      await idbClearAll();

      // Law 91/2025/QH15 Right to Erasure: purge secondary IndexedDB stores (OCR cache, auto-snapshots, folder handle)
      if (typeof indexedDB !== 'undefined') {
        const purgeSecondaryDb = (name: string) =>
          new Promise<void>((resolve) => {
            try {
              const req = indexedDB.deleteDatabase(name);
              req.onsuccess = () => resolve();
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            } catch {
              resolve();
            }
          });
        await Promise.all([
          purgeSecondaryDb('buyo_live_text_cache'),
          purgeSecondaryDb('BUYO_AUTO_SNAPSHOTS_DB'),
          purgeSecondaryDb('BUYO_LOCAL_BACKUP_HANDLE_DB'),
          purgeSecondaryDb('fm_live_text_cache'),
          purgeSecondaryDb('FM_AUTO_SNAPSHOTS_DB'),
          purgeSecondaryDb('FM_LOCAL_BACKUP_HANDLE_DB'),
        ]);
      }

      // Clear local caches, company profile & custom templates without scheduling an empty auto-sync
      noteService.clearCache();
      clearCompanyProfile({ triggerSync: false });
      clearCustomNoteTemplates({ triggerSync: false });

      // Mark as seeded so returning to workspace remains 100% clean (does NOT re-seed sample data)
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(getSeededKey(), 'true');
      }
      this.initialized = true;

      try {
        await Promise.all([
          useNoteStore.getState().loadNotes(),
          usePOStore.getState().loadOrders({ silent: true, refresh: true }),
        ]);
      } catch (err) { logRecoveredError('dataService', err); }

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
      }
      notifyCrossTabStorageChange(['all']);
    });
  }

  /** Explicitly restores default sample data (Factory Reset) */
  async restoreSeedData(): Promise<void> {
    await withExclusiveStorageLock('buyo_workspace_mutation', async () => {
      autoBackupManager.cancelPendingSync();
      try {
        attachmentService.revokeAllObjectUrls();
      } catch (err) { logRecoveredError('dataService', err); }
      await idbClearAll();
      noteService.clearCache();
      if (initialLinks.length > 0) await idbBulkPut(STORES.LINKS, initialLinks);
      if (initialAccounts.length > 0) await idbBulkPut(STORES.ACCOUNTS, initialAccounts);
      if (initialStores.length > 0) await idbBulkPut(STORES.STORES, initialStores);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(getSeededKey(), 'true');
      }
      this.initialized = true;
      try {
        await Promise.all([
          useNoteStore.getState().loadNotes(),
          usePOStore.getState().loadOrders({ silent: true, refresh: true }),
        ]);
      } catch (err) { logRecoveredError('dataService', err); }
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
      }
      notifyCrossTabStorageChange(['all']);
      void this.logActivity('create', 'ALL', 'seed-restore', 'Đã khôi phục dữ liệu mẫu ban đầu');
    });
  }

  /** Synchronously invalidate initialized state without triggering seeding yet */
  invalidateInitialized(): void {
    this.initialized = false;
    this.initPromise = null;
  }

  /** Re-initialize database check */
  async resetInitialized(): Promise<void> {
    this.initialized = false;
    this.initPromise = null;
    await this.ensureInitialized();
  }
}

export const dataService = new DataService();

registerWorkspaceSummaryProvider(() => dataService.getWorkspaceCountsFast());
