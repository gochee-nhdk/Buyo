import { create } from 'zustand';
import type {
  POBatchUploadItem,
  POFolderFilterId,
  POProjectFolder,
  POReminderSettings,
  PurchaseOrderRecord,
} from '@/types/po';
import {
  getPOReminderSettings,
  poService,
  savePOReminderSettings,
  sortPOFolders,
  sortPurchaseOrders,
} from '@/services/poService';
import { computePOStatus, getVietnamTodayISO } from '@/services/poDateUtils';

interface POStoreState {
  orders: PurchaseOrderRecord[];
  folders: POProjectFolder[];
  activeFolderId: POFolderFilterId;
  loading: boolean;
  initialized: boolean;
  isUploading: boolean;
  uploadQueue: POBatchUploadItem[];
  reminderSettings: POReminderSettings;
  urgentCount: number; // due_today + overdue count for sidebar badge

  loadOrders: (options?: { silent?: boolean; refresh?: boolean }) => Promise<void>;
  loadFolders: () => Promise<void>;
  setActiveFolderId: (folderId: POFolderFilterId) => void;
  createFolder: (input: Parameters<typeof poService.createFolder>[0]) => Promise<POProjectFolder>;
  updateFolder: (
    id: string,
    patch: Partial<Omit<POProjectFolder, 'id' | 'createdAt'>>
  ) => Promise<POProjectFolder>;
  deleteFolder: (id: string) => Promise<void>;
  assignPOToFolder: (poId: string, folderId: string | null) => Promise<PurchaseOrderRecord>;
  batchAssignPOsToFolder: (poIds: string[], folderId: string | null) => Promise<void>;
  uploadFiles: (files: File[], targetFolderId?: string | null) => Promise<{
    created: number;
    updated: number;
    duplicates: number;
    errors: number;
  }>;
  clearUploadQueue: () => void;
  createManualPO: (input: Parameters<typeof poService.createManualPO>[0]) => Promise<PurchaseOrderRecord>;
  markReceived: (id: string, trackingNote?: string) => Promise<PurchaseOrderRecord>;
  toggleUnreceivedChecked: (id: string, checked?: boolean) => Promise<PurchaseOrderRecord>;
  markPartialReceived: (
    id: string,
    receivedByLine: Record<number, number>,
    trackingNote?: string
  ) => Promise<PurchaseOrderRecord>;
  rescheduleDelivery: (
    id: string,
    newDeliveryDate: string,
    trackingNote?: string
  ) => Promise<PurchaseOrderRecord>;
  markCancelled: (id: string, trackingNote?: string) => Promise<PurchaseOrderRecord>;
  updateOrder: (
    id: string,
    patch: Partial<Omit<PurchaseOrderRecord, 'id' | 'createdAt'>>
  ) => Promise<PurchaseOrderRecord>;
  deleteOrder: (id: string) => Promise<void>;
  deleteBatchOrders: (ids: string[]) => Promise<void>;
  updateReminderSettings: (patch: Partial<POReminderSettings>) => void;
}

function countUrgent(orders: PurchaseOrderRecord[]): number {
  const todayISO = getVietnamTodayISO();
  let count = 0;
  for (const po of orders) {
    const st = computePOStatus(po, todayISO);
    if (st === 'due_today' || st === 'overdue') count++;
  }
  return count;
}

function resolveScopedFolderId(activeFolderId: POFolderFilterId): string | null {
  if (!activeFolderId || activeFolderId === 'all' || activeFolderId === 'unassigned') {
    return null;
  }
  return activeFolderId;
}

// App bootstrap, PO page and global search can request the same read together.
// Explicit post-mutation refreshes queue one trailing authoritative read.
let ordersLoadPromise: Promise<void> | null = null;
let ordersRefreshRequested = false;

export const usePOStore = create<POStoreState>((set, get) => ({
  orders: [],
  folders: [],
  activeFolderId: 'all',
  loading: false,
  initialized: false,
  isUploading: false,
  uploadQueue: [],
  reminderSettings: getPOReminderSettings(),
  urgentCount: 0,

  loadOrders: (options) => {
    if (!options?.silent && !get().initialized) set({ loading: true });
    if (ordersLoadPromise) {
      if (options?.refresh) ordersRefreshRequested = true;
      return ordersLoadPromise;
    }
    ordersLoadPromise = (async () => {
      do {
        ordersRefreshRequested = false;
        const baselineOrders = get().orders;
        const baselineFolders = get().folders;
        try {
          const [orders, folders] = await Promise.all([
            poService.getAllPOs(),
            poService.getAllFolders().catch(() => null),
          ]);
          // Don't publish a stale read over a mutation/streamed upload or an
          // explicitly requested refresh that arrived while it was in flight.
          if (ordersRefreshRequested || get().orders !== baselineOrders || get().folders !== baselineFolders) {
            ordersRefreshRequested = true;
            continue;
          }
          set((state) => ({
            orders,
            folders: folders ?? state.folders,
            activeFolderId: !folders || state.activeFolderId === 'all' || state.activeFolderId === 'unassigned' ||
              folders.some(f => f.id === state.activeFolderId) ? state.activeFolderId : 'all',
            loading: false,
            initialized: true,
            urgentCount: countUrgent(orders),
          }));
        } catch (err) {
          console.warn('Failed to load purchase orders:', err);
          if (!ordersRefreshRequested) set({ loading: false, initialized: true });
        }
      } while (ordersRefreshRequested);
    })().finally(() => {
      ordersLoadPromise = null;
      if (ordersRefreshRequested) return get().loadOrders({ silent: true, refresh: true });
    });
    return ordersLoadPromise;
  },

  loadFolders: async () => {
    try {
      const folders = await poService.getAllFolders();
      set((state) => {
        const folderExists =
          state.activeFolderId === 'all' ||
          state.activeFolderId === 'unassigned' ||
          folders.some((f) => f.id === state.activeFolderId);
        return {
          folders,
          activeFolderId: folderExists ? state.activeFolderId : 'all',
        };
      });
    } catch (err) {
      console.warn('Failed to load PO folders:', err);
    }
  },

  setActiveFolderId: (folderId) => set({ activeFolderId: folderId }),

  createFolder: async (input) => {
    const created = await poService.createFolder(input);
    set((state) => ({ folders: sortPOFolders([...state.folders, created]) }));
    return created;
  },

  updateFolder: async (id, patch) => {
    const updated = await poService.updateFolder(id, patch);
    set((state) => ({
      folders: sortPOFolders(state.folders.map((f) => (f.id === id ? updated : f))),
    }));
    return updated;
  },

  deleteFolder: async (id) => {
    await poService.deleteFolder(id);
    set((state) => ({
      folders: state.folders.filter((f) => f.id !== id),
      activeFolderId: state.activeFolderId === id ? 'all' : state.activeFolderId,
      orders: state.orders.map((po) => (po.folderId === id ? { ...po, folderId: null } : po)),
    }));
  },

  assignPOToFolder: async (poId, folderId) => {
    const updated = await poService.assignPOToFolder(poId, folderId);
    set((state) => ({
      orders: state.orders.map((po) => (po.id === poId ? updated : po)),
    }));
    return updated;
  },

  batchAssignPOsToFolder: async (poIds, folderId) => {
    if (!poIds.length) return;
    const updatedList = await poService.batchAssignPOsToFolder(poIds, folderId);
    const byId = new Map(updatedList.map((po) => [po.id, po]));
    set((state) => ({
      orders: state.orders.map((po) => byId.get(po.id) ?? po),
    }));
  },

  uploadFiles: async (files, targetFolderId) => {
    if (!files.length) {
      return { created: 0, updated: 0, duplicates: 0, errors: 0 };
    }
    const resolvedFolderId =
      targetFolderId !== undefined ? targetFolderId : resolveScopedFolderId(get().activeFolderId);
    set({ isUploading: true });
    try {
      const summary = await poService.importPOFiles(files, {
        defaultFolderId: resolvedFolderId,
        onItemUpdate: (item) => {
          set((state) => {
            const idx = state.uploadQueue.findIndex((x) => x.id === item.id);
            if (idx === -1) {
              return { uploadQueue: [...state.uploadQueue, item] };
            }
            const next = [...state.uploadQueue];
            next[idx] = item;
            return { uploadQueue: next };
          });
        },
        onPOReady: (po) => {
          // Stream each parsed PO straight into the live list immediately
          set((state) => {
            const existsIdx = state.orders.findIndex((o) => o.id === po.id);
            const nextRaw =
              existsIdx >= 0
                ? state.orders.map((o) => (o.id === po.id ? po : o))
                : [po, ...state.orders];
            const sorted = sortPurchaseOrders(nextRaw);
            return {
              orders: sorted,
              urgentCount: countUrgent(sorted),
            };
          });
        },
      });
      // Authoritative sync with IndexedDB after batch finishes
      try {
        const synced = await poService.getAllPOs();
        set({ orders: synced, urgentCount: countUrgent(synced), initialized: true });
      } catch {
        // Keep streamed state if read-back fails
      }
      return summary;
    } finally {
      set({ isUploading: false });
    }
  },

  clearUploadQueue: () => set({ uploadQueue: [] }),

  createManualPO: async (input) => {
    const effectiveFolderId =
      input.folderId !== undefined ? input.folderId : resolveScopedFolderId(get().activeFolderId);
    const created = await poService.createManualPO({
      ...input,
      folderId: effectiveFolderId,
    });
    set((state) => {
      const sorted = sortPurchaseOrders([created, ...state.orders]);
      return { orders: sorted, urgentCount: countUrgent(sorted), initialized: true };
    });
    return created;
  },

  markReceived: async (id, trackingNote) => {
    const prevOrders = get().orders;
    const prevUrgent = get().urgentCount;
    const current = prevOrders.find((o) => o.id === id);
    if (current) {
      const nowIso = new Date().toISOString();
      const optimistic: PurchaseOrderRecord = {
        ...current,
        items: current.items.map((it) => ({ ...it, qtyReceived: it.qtyOrdered })),
        status: 'received',
        receivedAt: nowIso,
        unreceivedCheckedAt: null,
        ...(trackingNote !== undefined ? { trackingNote } : {}),
        updatedAt: nowIso,
      };
      const sorted = sortPurchaseOrders(prevOrders.map((o) => (o.id === id ? optimistic : o)));
      set({ orders: sorted, urgentCount: countUrgent(sorted) });
    }
    try {
      const updated = await poService.markReceived(id, trackingNote);
      set((state) => {
        const sorted = sortPurchaseOrders(state.orders.map((o) => (o.id === id ? updated : o)));
        return { orders: sorted, urgentCount: countUrgent(sorted) };
      });
      return updated;
    } catch (err) {
      if (current) {
        set({ orders: prevOrders, urgentCount: prevUrgent });
      }
      throw err;
    }
  },

  toggleUnreceivedChecked: async (id, checked) => {
    const prevOrders = get().orders;
    const current = prevOrders.find((o) => o.id === id);
    const nextChecked = checked !== undefined ? checked : !current?.unreceivedCheckedAt;
    if (current) {
      const nowIso = new Date().toISOString();
      const optimistic: PurchaseOrderRecord = {
        ...current,
        unreceivedCheckedAt: nextChecked ? nowIso : null,
        updatedAt: nowIso,
      };
      set((state) => ({
        orders: state.orders.map((o) => (o.id === id ? optimistic : o)),
      }));
    }
    try {
      const updated = await poService.markUnreceivedChecked(id, nextChecked);
      set((state) => ({
        orders: state.orders.map((o) => (o.id === id ? updated : o)),
      }));
      return updated;
    } catch (err) {
      if (current) {
        set({ orders: prevOrders });
      }
      throw err;
    }
  },

  markPartialReceived: async (id, receivedByLine, trackingNote) => {
    const updated = await poService.markPartialReceived(id, receivedByLine, trackingNote);
    set((state) => {
      const sorted = sortPurchaseOrders(state.orders.map((o) => (o.id === id ? updated : o)));
      return { orders: sorted, urgentCount: countUrgent(sorted) };
    });
    return updated;
  },

  rescheduleDelivery: async (id, newDeliveryDate, trackingNote) => {
    const updated = await poService.rescheduleDelivery(id, newDeliveryDate, trackingNote);
    set((state) => {
      const sorted = sortPurchaseOrders(state.orders.map((o) => (o.id === id ? updated : o)));
      return { orders: sorted, urgentCount: countUrgent(sorted) };
    });
    return updated;
  },

  markCancelled: async (id, trackingNote) => {
    const updated = await poService.markCancelled(id, trackingNote);
    set((state) => {
      const sorted = sortPurchaseOrders(state.orders.map((o) => (o.id === id ? updated : o)));
      return { orders: sorted, urgentCount: countUrgent(sorted) };
    });
    return updated;
  },

  updateOrder: async (id, patch) => {
    const updated = await poService.updatePO(id, patch);
    set((state) => {
      const sorted = sortPurchaseOrders(state.orders.map((o) => (o.id === id ? updated : o)));
      return { orders: sorted, urgentCount: countUrgent(sorted) };
    });
    return updated;
  },

  deleteOrder: async (id) => {
    const target = get().orders.find((o) => o.id === id);
    await poService.deletePO(id);
    set((state) => {
      const next = state.orders.filter((o) => o.id !== id);
      const deletedPoKey = target?.poNumber?.trim().toUpperCase();
      const nextQueue = deletedPoKey
        ? state.uploadQueue.filter((q) => (q.poNumber || '').trim().toUpperCase() !== deletedPoKey)
        : state.uploadQueue;
      return { orders: next, urgentCount: countUrgent(next), uploadQueue: nextQueue };
    });
  },

  deleteBatchOrders: async (ids) => {
    const idSet = new Set(ids);
    const deletedPoKeys = new Set(
      get()
        .orders.filter((o) => idSet.has(o.id))
        .map((o) => (o.poNumber || '').trim().toUpperCase())
        .filter(Boolean)
    );
    await poService.deleteBatchPOs(ids);
    set((state) => {
      const next = state.orders.filter((o) => !idSet.has(o.id));
      const nextQueue =
        deletedPoKeys.size > 0
          ? state.uploadQueue.filter((q) => !deletedPoKeys.has((q.poNumber || '').trim().toUpperCase()))
          : state.uploadQueue;
      return { orders: next, urgentCount: countUrgent(next), uploadQueue: nextQueue };
    });
  },

  updateReminderSettings: (patch) => {
    const updated = savePOReminderSettings(patch);
    set({ reminderSettings: updated });
  },
}));
