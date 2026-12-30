import { useState, useCallback, useEffect, useRef } from 'react';
import { dataService } from '@/services/dataService';
import { LinkItem, AccountItem, StoreItem } from '@/types/workspace';
import toast from 'react-hot-toast';

export type WorkspaceTabType = 'links' | 'accounts' | 'stores';

export interface DeleteTarget {
  type: WorkspaceTabType;
  id: string;
  label: string;
}

function reorderList<T extends { id: string }>(
  list: T[],
  sourceId: string,
  targetId: string,
  position: 'top' | 'bottom'
): T[] | null {
  const sourceIndex = list.findIndex((item) => item.id === sourceId);
  const targetIndex = list.findIndex((item) => item.id === targetId);
  if (sourceIndex === -1 || targetIndex === -1) return null;

  const updated = [...list];
  const [moved] = updated.splice(sourceIndex, 1);
  const newTargetIndex = updated.findIndex((item) => item.id === targetId);
  const insertIndex = position === 'bottom' ? newTargetIndex + 1 : newTargetIndex;
  updated.splice(insertIndex, 0, moved);
  return updated;
}

interface WorkspaceDataSnapshot {
  links: LinkItem[];
  accounts: AccountItem[];
  stores: StoreItem[];
}

let cachedWorkspaceSnapshot: WorkspaceDataSnapshot | null = null;
let cachedWorkspaceSnapshotAt = 0;
let inflightWorkspacePrefetch: Promise<WorkspaceDataSnapshot> | null = null;
let cacheGeneration = 0;
const INITIAL_PREFETCH_FRESH_MS = 1000;

async function readWorkspaceSnapshot(): Promise<WorkspaceDataSnapshot> {
  const [links, accounts, stores] = await Promise.all([
    dataService.getLinks(),
    dataService.getAccounts(),
    dataService.getStores(),
  ]);
  return { links, accounts, stores };
}

/** Clear decrypted view data on lock; an older pending read cannot refill it. */
export function clearWorkspaceDataCache(): void {
  cacheGeneration += 1;
  cachedWorkspaceSnapshot = null;
  cachedWorkspaceSnapshotAt = 0;
  inflightWorkspacePrefetch = null;
}

/** Share startup IndexedDB reads and account decryptions with the initial UI. */
export function prefetchWorkspaceData(): Promise<WorkspaceDataSnapshot> {
  if (inflightWorkspacePrefetch) return inflightWorkspacePrefetch;
  if (cachedWorkspaceSnapshot !== null) return Promise.resolve(cachedWorkspaceSnapshot);
  const generation = cacheGeneration;
  const pending = readWorkspaceSnapshot().then((snapshot) => {
    if (generation === cacheGeneration) {
      cachedWorkspaceSnapshot = snapshot;
      cachedWorkspaceSnapshotAt = Date.now();
    }
    return snapshot;
  }).finally(() => {
    if (inflightWorkspacePrefetch === pending) inflightWorkspacePrefetch = null;
  });
  inflightWorkspacePrefetch = pending;
  return pending;
}

/** Reuse only a current startup snapshot; explicit refreshes always read fresh data. */
export function loadWorkspaceSnapshotForView(initial: boolean): Promise<WorkspaceDataSnapshot> {
  if (initial && (inflightWorkspacePrefetch || cachedWorkspaceSnapshot === null ||
      Date.now() - cachedWorkspaceSnapshotAt <= INITIAL_PREFETCH_FRESH_MS)) {
    return prefetchWorkspaceData();
  }
  return readWorkspaceSnapshot();
}

export function useWorkspaceData() {
  const [links, setLinks] = useState<LinkItem[]>(() => cachedWorkspaceSnapshot?.links ?? []);
  const [accounts, setAccounts] = useState<AccountItem[]>(() => cachedWorkspaceSnapshot?.accounts ?? []);
  const [stores, setStores] = useState<StoreItem[]>(() => cachedWorkspaceSnapshot?.stores ?? []);
  const [loading, setLoading] = useState(() => cachedWorkspaceSnapshot === null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const hasLoadedDataRef = useRef(cachedWorkspaceSnapshot !== null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async (options?: { silent?: boolean; initial?: boolean }) => {
    const reqId = ++requestIdRef.current;
    const hasStaleData = hasLoadedDataRef.current || cachedWorkspaceSnapshot !== null;
    try {
      // Stale-While-Revalidate: never trigger loading/empty flash during background refresh
      if (!options?.silent && !hasStaleData) {
        setLoading(true);
      }
      setLoadError(null);
      const generation = cacheGeneration;
      const snapshot = await loadWorkspaceSnapshotForView(Boolean(options?.initial));
      if (!isMountedRef.current || reqId !== requestIdRef.current || generation !== cacheGeneration) return;
      const { links: l, accounts: a, stores: s } = snapshot;
      cachedWorkspaceSnapshot = snapshot;
      cachedWorkspaceSnapshotAt = Date.now();
      hasLoadedDataRef.current = true;
      // Atomic swap only after fresh data resolves
      setLinks(l);
      setAccounts(a);
      setStores(s);
    } catch (err: any) {
      if (!isMountedRef.current || reqId !== requestIdRef.current) return;
      const msg = err?.message || 'Không thể nạp dữ liệu từ bộ nhớ';
      console.error('Lỗi khi tải dữ liệu workspace:', err);
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (isMountedRef.current && reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadData({ silent: cachedWorkspaceSnapshot !== null, initial: true });
  }, [loadData]);

  useEffect(() => {
    if (!loading && hasLoadedDataRef.current) {
      cachedWorkspaceSnapshot = { links, accounts, stores };
    }
  }, [loading, links, accounts, stores]);

  const upsertLink = useCallback((saved: LinkItem) => {
    setLinks((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved];
    });
  }, []);

  const upsertAccount = useCallback((saved: AccountItem) => {
    setAccounts((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved];
    });
  }, []);

  const upsertStore = useCallback((saved: StoreItem) => {
    setStores((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved];
    });
  }, []);

  const handleReorder = useCallback(
    async (
      type: WorkspaceTabType,
      sourceId: string,
      targetId: string,
      position: 'top' | 'bottom'
    ) => {
      if (!sourceId || !targetId || sourceId === targetId) return;

      if (type === 'accounts') {
        const updated = reorderList(accounts, sourceId, targetId, position);
        if (!updated) return;
        const reindexed = updated.map((item, index) => ({ ...item, stt: index + 1 }));
        setAccounts(reindexed);
        try {
          await dataService.reorderAccounts(reindexed);
        } catch {
          toast.error('Không thể lưu thứ tự');
          loadData({ silent: true });
        }
      } else if (type === 'links') {
        const updated = reorderList(links, sourceId, targetId, position);
        if (!updated) return;
        const reindexed = updated.map((item, index) => ({ ...item, stt: index + 1 }));
        setLinks(reindexed);
        try {
          await dataService.reorderLinks(reindexed);
        } catch {
          toast.error('Không thể lưu thứ tự');
          loadData({ silent: true });
        }
      } else if (type === 'stores') {
        const updated = reorderList(stores, sourceId, targetId, position);
        if (!updated) return;
        const reindexed = updated.map((item, index) => ({ ...item, stt: index + 1 }));
        setStores(reindexed);
        try {
          await dataService.reorderStores(reindexed);
        } catch {
          toast.error('Không thể lưu thứ tự');
          loadData({ silent: true });
        }
      }
    },
    [accounts, links, stores, loadData]
  );

  const handleToggleFavorite = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    let nextFavorite = true;
    setLinks((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        nextFavorite = !l.favorite;
        return { ...l, favorite: nextFavorite };
      })
    );
    try {
      const updated = await dataService.toggleFavoriteLink(id);
      if (updated && isMountedRef.current) {
        setLinks((prev) => prev.map((l) => (l.id === id ? updated : l)));
      }
    } catch {
      if (isMountedRef.current) {
        setLinks((prev) => prev.map((l) => (l.id === id ? { ...l, favorite: !nextFavorite } : l)));
      }
      toast.error('Lỗi khi cập nhật trạng thái', { id: 'favorite-status' });
    }
  }, []);

  const handleToggleFavoriteAccount = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    let nextFavorite = true;
    setAccounts((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        nextFavorite = !a.favorite;
        return { ...a, favorite: nextFavorite };
      })
    );
    try {
      const updated = await dataService.toggleFavoriteAccount(id);
      if (updated && isMountedRef.current) {
        setAccounts((prev) => prev.map((a) => (a.id === id ? updated : a)));
      }
    } catch {
      if (isMountedRef.current) {
        setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, favorite: !nextFavorite } : a)));
      }
      toast.error('Lỗi khi cập nhật trạng thái ghim', { id: 'favorite-status' });
    }
  }, []);

  const handleToggleFavoriteStore = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    let nextFavorite = true;
    setStores((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        nextFavorite = !s.favorite;
        return { ...s, favorite: nextFavorite };
      })
    );
    try {
      const updated = await dataService.toggleFavoriteStore(id);
      if (updated && isMountedRef.current) {
        setStores((prev) => prev.map((s) => (s.id === id ? updated : s)));
      }
    } catch {
      if (isMountedRef.current) {
        setStores((prev) => prev.map((s) => (s.id === id ? { ...s, favorite: !nextFavorite } : s)));
      }
      toast.error('Lỗi khi cập nhật trạng thái ghim', { id: 'favorite-status' });
    }
  }, []);

  const deleteSingleItem = useCallback(
    async (target: DeleteTarget) => {
      if (target.type === 'links') {
        setLinks((prev) => prev.filter((item) => item.id !== target.id));
      } else if (target.type === 'accounts') {
        setAccounts((prev) => prev.filter((item) => item.id !== target.id));
      } else {
        setStores((prev) => prev.filter((item) => item.id !== target.id));
      }

      try {
        if (target.type === 'links') {
          await dataService.deleteLink(target.id);
        } else if (target.type === 'accounts') {
          await dataService.deleteAccount(target.id);
        } else {
          await dataService.deleteStore(target.id);
        }
        toast.success(`Đã xóa "${target.label}"`, { id: 'delete-status' });
      } catch (err) {
        await loadData({ silent: true });
        throw err;
      }
    },
    [loadData]
  );

  const deleteBatchItems = useCallback(
    async (type: WorkspaceTabType, ids: string[]) => {
      const idSet = new Set(ids);
      if (type === 'links') {
        setLinks((prev) => prev.filter((item) => !idSet.has(item.id)));
      } else if (type === 'accounts') {
        setAccounts((prev) => prev.filter((item) => !idSet.has(item.id)));
      } else {
        setStores((prev) => prev.filter((item) => !idSet.has(item.id)));
      }

      const tasks =
        type === 'links'
          ? ids.map((id) => dataService.deleteLink(id))
          : type === 'accounts'
            ? ids.map((id) => dataService.deleteAccount(id))
            : ids.map((id) => dataService.deleteStore(id));
      const results = await Promise.allSettled(tasks);
      const failed = results.filter((r) => r.status === 'rejected').length;
      const succeeded = ids.length - failed;
      if (failed === 0) {
        toast.success(`Đã xóa ${succeeded} mục đã chọn!`);
      } else if (succeeded > 0) {
        toast.error(`Đã xóa ${succeeded}/${ids.length} mục; ${failed} mục gặp lỗi.`);
        await loadData({ silent: true });
      } else {
        toast.error('Không thể xóa các mục đã chọn. Vui lòng thử lại.');
        await loadData({ silent: true });
      }
    },
    [loadData]
  );

  return {
    links,
    accounts,
    stores,
    loading,
    loadError,
    loadData,
    upsertLink,
    upsertAccount,
    upsertStore,
    handleReorder,
    handleToggleFavorite,
    handleToggleFavoriteAccount,
    handleToggleFavoriteStore,
    deleteSingleItem,
    deleteBatchItems,
  };
}
