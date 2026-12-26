import {
  STORES,
  idbGetAll,
  idbGetById,
  idbPut,
  idbDelete,
} from './storage/indexedDb';
import type {
  POBatchUploadItem,
  POProjectFolder,
  POReminderSettings,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  StoredPOFile,
} from '@/types/po';
import { PO_FOLDER_COLORS } from '@/types/po';
import type { CompanyProfile } from '@/types/workspace';
import {
  computePOStatus,
  formatISODateVi,
  getVietnamTodayISO,
  reconcilePurchaseOrder,
  sha256HexFromBytes,
  stripPOPrefix,
} from './poDateUtils';
import { autoBackupManager } from './autoBackupManager';

const PO_REMINDER_SETTINGS_KEY = 'fm_po_reminder_settings_v1';
const MAX_STORED_FILE_BYTES = 12 * 1024 * 1024; // 12 MB per original PDF/image

function generatePOId(prefix = 'po'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export const DEFAULT_PO_REMINDER_SETTINGS: POReminderSettings = {
  enabled: true,
  notifyDMinus1: false,
  notifyOnDeliveryDay: true,
  notifyOverdueDigest: true,
  notifyHour: 8,
  notifyMinute: 0,
  notifyDesktop: true,
  notifyEmail: false,
  recipientEmail: '',
};

export function getPOReminderSettings(): POReminderSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PO_REMINDER_SETTINGS };
    const raw = localStorage.getItem(PO_REMINDER_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_PO_REMINDER_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PO_REMINDER_SETTINGS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return { ...DEFAULT_PO_REMINDER_SETTINGS };
  }
}

export function savePOReminderSettings(next: Partial<POReminderSettings>): POReminderSettings {
  const merged: POReminderSettings = {
    ...getPOReminderSettings(),
    ...next,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PO_REMINDER_SETTINGS_KEY, JSON.stringify(merged));
    }
  } catch {
    // Ignore storage write errors in private browsing mode
  }
  autoBackupManager.scheduleSync();
  return merged;
}

const STATUS_PRIORITY: Record<string, number> = {
  overdue: 0,
  due_today: 1,
  partially_received: 2,
  scheduled: 3,
  received: 4,
  cancelled: 5,
};

/**
 * Deduplicates branchCode when branchAddress already begins with it
 * (e.g. "DC02" + "DC02, 552 Quốc Lộ 13..." -> "DC02, 552 Quốc Lộ 13...")
 * and ensures trailing country code "VN" never glues onto the preceding word
 * (e.g. "P. Hiệp BìnhVN" -> "P. Hiệp Bình, VN").
 */
export function formatBranchDisplay(branchCode?: string, branchAddress?: string): string {
  const normalizeSpacing = (raw: string): string =>
    raw
      .trim()
      .replace(/([\p{Ll}])VN(?=$|[\s,;.)])/gu, '$1, VN')
      .replace(/\s{2,}/g, ' ');

  const code = normalizeSpacing(branchCode || '');
  const addr = normalizeSpacing(branchAddress || '');
  if (!code) return addr;
  if (!addr) return code;
  const codeLower = code.toLowerCase();
  const addrLower = addr.toLowerCase();
  if (
    addrLower === codeLower ||
    addrLower.startsWith(`${codeLower},`) ||
    addrLower.startsWith(`${codeLower} `) ||
    addrLower.startsWith(`${codeLower}-`) ||
    addrLower.startsWith(`${codeLower}·`)
  ) {
    return addr;
  }
  return `${code} · ${addr}`;
}

export function sortPOFolders(folders: POProjectFolder[]): POProjectFolder[] {
  return [...folders].sort((a, b) => {
    const pinA = a.pinned ? 0 : 1;
    const pinB = b.pinned ? 0 : 1;
    if (pinA !== pinB) return pinA - pinB;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name, 'vi');
  });
}

export function sortPurchaseOrders(
  orders: PurchaseOrderRecord[],
  todayISO: string = getVietnamTodayISO()
): PurchaseOrderRecord[] {
  return [...orders].sort((a, b) => {
    const sa = STATUS_PRIORITY[computePOStatus(a, todayISO)] ?? 9;
    const sb = STATUS_PRIORITY[computePOStatus(b, todayISO)] ?? 9;
    if (sa !== sb) return sa - sb;
    // Within active groups, earliest deliveryDate first
    if (a.deliveryDate && b.deliveryDate && a.deliveryDate !== b.deliveryDate) {
      return a.deliveryDate.localeCompare(b.deliveryDate);
    }
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

class POService {
  async getAllPOs(): Promise<PurchaseOrderRecord[]> {
    const rawItems = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    // Auto-normalize any legacy PO numbers that still carry a "PO-" prefix so UI, search, export & dedup stay 100% consistent
    const migrations: Promise<void>[] = [];
    const items = rawItems.map((po) => {
      const normalized = stripPOPrefix(po.poNumber);
      if (normalized && normalized !== po.poNumber) {
        const fixed: PurchaseOrderRecord = { ...po, poNumber: normalized };
        migrations.push(
          idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, fixed)
            .then(() => undefined)
            .catch(() => undefined)
        );
        return fixed;
      }
      return po;
    });
    if (migrations.length > 0) {
      await Promise.all(migrations);
    }
    return sortPurchaseOrders(items);
  }

  async getPOById(id: string): Promise<PurchaseOrderRecord | undefined> {
    const found = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!found) return undefined;
    const normalized = stripPOPrefix(found.poNumber);
    if (normalized && normalized !== found.poNumber) {
      const fixed: PurchaseOrderRecord = { ...found, poNumber: normalized };
      await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, fixed).catch(() => {});
      return fixed;
    }
    return found;
  }

  async savePO(record: PurchaseOrderRecord): Promise<PurchaseOrderRecord> {
    const updated: PurchaseOrderRecord = {
      ...record,
      poNumber: stripPOPrefix(record.poNumber),
      updatedAt: new Date().toISOString(),
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  async updatePO(
    id: string,
    patch: Partial<Omit<PurchaseOrderRecord, 'id' | 'createdAt'>>
  ): Promise<PurchaseOrderRecord> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!existing) throw new Error('Đơn PO không tồn tại.');

    const deliveryChanged =
      typeof patch.deliveryDate === 'string' &&
      patch.deliveryDate.trim() !== '' &&
      patch.deliveryDate !== existing.deliveryDate;

    const nextPoNumber =
      typeof patch.poNumber === 'string'
        ? stripPOPrefix(patch.poNumber)
        : stripPOPrefix(existing.poNumber);

    const merged: PurchaseOrderRecord = {
      ...existing,
      ...patch,
      poNumber: nextPoNumber,
      // Reset delivery reminder markers automatically when delivery date is rescheduled
      ...(deliveryChanged ? { remindedAt: {} } : {}),
      updatedAt: new Date().toISOString(),
    };

    const recon = reconcilePurchaseOrder(merged);
    const preservedOcrNotes = (existing.discrepancyNotes || []).filter((note) =>
      /(?:scan|ocr|gemini|không có lớp text|api key)/i.test(note)
    );
    const mergedDiscrepancyNotes = Array.from(
      new Set([...preservedOcrNotes, ...recon.discrepancyNotes])
    );
    merged.needsReview = recon.needsReview || preservedOcrNotes.length > 0;
    merged.discrepancyNotes = mergedDiscrepancyNotes;
    merged.confidence = Math.max(merged.confidence, recon.confidence);

    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, merged);
    autoBackupManager.scheduleSync();
    return merged;
  }

  async createManualPO(input: {
    poNumber: string;
    folderId?: string | null;
    vendorName: string;
    vendorCode?: string;
    branchCode?: string;
    branchAddress?: string;
    documentDate?: string;
    deliveryDate: string;
    grandTotal: number;
    items: PurchaseOrderItem[];
    trackingNote?: string;
  }): Promise<PurchaseOrderRecord> {
    const nowIso = new Date().toISOString();
    const cleanedItems = input.items.map((it, idx) => ({
      ...it,
      lineNo: idx + 1,
      qtyReceived: it.qtyReceived ?? null,
    }));
    const computedSubtotal = cleanedItems.reduce((sum, it) => sum + (it.lineTotalBeforeVat || 0), 0);
    const grandTotal = input.grandTotal > 0 ? input.grandTotal : computedSubtotal;
    const record: PurchaseOrderRecord = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `po-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      poNumber: stripPOPrefix(input.poNumber),
      folderId: input.folderId ?? null,
      vendorCode: (input.vendorCode || '').trim(),
      vendorName: input.vendorName.trim(),
      branchCode: (input.branchCode || '').trim() || undefined,
      branchAddress: (input.branchAddress || '').trim() || undefined,
      documentDate: input.documentDate || nowIso.slice(0, 10),
      deliveryDate: input.deliveryDate,
      status: 'scheduled',
      items: cleanedItems,
      subtotalBeforeVat: computedSubtotal || grandTotal,
      orderDiscountPct: 0,
      orderDiscountAmount: 0,
      subtotalAfterDiscount: computedSubtotal || grandTotal,
      vatTotal: Math.max(0, grandTotal - (computedSubtotal || grandTotal)),
      grandTotal,
      buyerName: '',
      trackingNote: (input.trackingNote || '').trim(),
      sourceFileName: 'Tạo thủ công',
      sourceHash: `manual-${Date.now()}`,
      extractionMethod: 'manual',
      confidence: 1,
      needsReview: false,
      discrepancyNotes: [],
      remindedAt: {},
      receivedAt: null,
      unreceivedCheckedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, record);
    autoBackupManager.scheduleSync();
    return record;
  }

  // ---------------------------------------------------------------------------
  // PO PROJECT FOLDERS CRUD (SAFE DELETE: NEVER DELETES PO RECORDS)
  // ---------------------------------------------------------------------------
  async getAllFolders(): Promise<POProjectFolder[]> {
    const raw = await idbGetAll<POProjectFolder>(STORES.PO_FOLDERS);
    return sortPOFolders(raw);
  }

  async createFolder(input: {
    name: string;
    color?: string;
    description?: string;
    pinned?: boolean;
  }): Promise<POProjectFolder> {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error('Tên thư mục dự án không được để trống.');
    const existing = await this.getAllFolders();
    const maxSort = existing.reduce((max, f) => Math.max(max, f.sortOrder || 0), 0);
    const nowIso = new Date().toISOString();
    const folder: POProjectFolder = {
      id: generatePOId('pofolder'),
      name: cleanName,
      color: input.color?.trim() || PO_FOLDER_COLORS[existing.length % PO_FOLDER_COLORS.length],
      description: input.description?.trim() || undefined,
      pinned: Boolean(input.pinned),
      sortOrder: maxSort + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await idbPut<POProjectFolder>(STORES.PO_FOLDERS, folder);
    autoBackupManager.scheduleSync();
    return folder;
  }

  async updateFolder(
    id: string,
    patch: Partial<Omit<POProjectFolder, 'id' | 'createdAt'>>
  ): Promise<POProjectFolder> {
    const existing = await idbGetById<POProjectFolder>(STORES.PO_FOLDERS, id);
    if (!existing) throw new Error('Thư mục dự án không tồn tại.');
    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!nextName) throw new Error('Tên thư mục dự án không được để trống.');
    const updated: POProjectFolder = {
      ...existing,
      ...patch,
      id: existing.id,
      name: nextName,
      description:
        patch.description !== undefined ? patch.description.trim() || undefined : existing.description,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    await idbPut<POProjectFolder>(STORES.PO_FOLDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  /** Safe delete: unassigns all POs in this folder (folderId = null) and never deletes POs. */
  async deleteFolder(id: string): Promise<void> {
    const allOrders = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    const affected = allOrders.filter((po) => po.folderId === id);
    const nowIso = new Date().toISOString();
    if (affected.length > 0) {
      await Promise.all(
        affected.map((po) =>
          idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, {
            ...po,
            folderId: null,
            updatedAt: nowIso,
          })
        )
      );
    }
    await idbDelete(STORES.PO_FOLDERS, id);
    autoBackupManager.scheduleSync();
  }

  async assignPOToFolder(poId: string, folderId: string | null): Promise<PurchaseOrderRecord> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, poId);
    if (!existing) throw new Error('Đơn PO không tồn tại.');
    const updated: PurchaseOrderRecord = {
      ...existing,
      folderId: folderId || null,
      updatedAt: new Date().toISOString(),
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  async batchAssignPOsToFolder(
    poIds: string[],
    folderId: string | null
  ): Promise<PurchaseOrderRecord[]> {
    if (!poIds.length) return [];
    const nowIso = new Date().toISOString();
    const updatedList: PurchaseOrderRecord[] = [];
    for (const poId of poIds) {
      const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, poId);
      if (!existing) continue;
      const updated: PurchaseOrderRecord = {
        ...existing,
        folderId: folderId || null,
        updatedAt: nowIso,
      };
      await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
      updatedList.push(updated);
    }
    if (updatedList.length > 0) {
      autoBackupManager.scheduleSync();
    }
    return updatedList;
  }

  async markReceived(id: string, trackingNote?: string): Promise<PurchaseOrderRecord> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!existing) throw new Error('Đơn PO không tồn tại.');

    const completedItems: PurchaseOrderItem[] = existing.items.map((it) => ({
      ...it,
      qtyReceived: it.qtyOrdered,
    }));

    const updated: PurchaseOrderRecord = {
      ...existing,
      items: completedItems,
      status: 'received',
      receivedAt: new Date().toISOString(),
      unreceivedCheckedAt: null,
      ...(trackingNote !== undefined ? { trackingNote } : {}),
      updatedAt: new Date().toISOString(),
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  async markPartialReceived(
    id: string,
    receivedByLine: Record<number, number>,
    trackingNote?: string
  ): Promise<PurchaseOrderRecord> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!existing) throw new Error('Đơn PO không tồn tại.');

    const updatedItems = existing.items.map((it) => {
      const val = receivedByLine[it.lineNo];
      return {
        ...it,
        qtyReceived: typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : it.qtyReceived,
      };
    });

    const allFull =
      updatedItems.length > 0 &&
      updatedItems.every((it) => (it.qtyReceived ?? 0) >= it.qtyOrdered);

    const updated: PurchaseOrderRecord = {
      ...existing,
      items: updatedItems,
      status: allFull ? 'received' : 'partially_received',
      receivedAt: allFull ? new Date().toISOString() : existing.receivedAt ?? null,
      ...(allFull ? { unreceivedCheckedAt: null } : {}),
      ...(trackingNote !== undefined ? { trackingNote } : {}),
      updatedAt: new Date().toISOString(),
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  async markUnreceivedChecked(id: string, checked: boolean): Promise<PurchaseOrderRecord> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!existing) throw new Error('Đơn PO không tồn tại.');
    const updated: PurchaseOrderRecord = {
      ...existing,
      unreceivedCheckedAt: checked ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  async rescheduleDelivery(
    id: string,
    newDeliveryDate: string,
    trackingNote?: string
  ): Promise<PurchaseOrderRecord> {
    return this.updatePO(id, {
      deliveryDate: newDeliveryDate,
      status: 'scheduled',
      receivedAt: null,
      unreceivedCheckedAt: null,
      ...(trackingNote !== undefined ? { trackingNote } : {}),
    });
  }

  async markCancelled(id: string, trackingNote?: string): Promise<PurchaseOrderRecord> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!existing) throw new Error('Đơn PO không tồn tại.');
    const updated: PurchaseOrderRecord = {
      ...existing,
      status: 'cancelled',
      unreceivedCheckedAt: null,
      ...(trackingNote !== undefined ? { trackingNote } : {}),
      updatedAt: new Date().toISOString(),
    };
    await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
    autoBackupManager.scheduleSync();
    return updated;
  }

  async deletePO(id: string): Promise<void> {
    const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    await idbDelete(STORES.PURCHASE_ORDERS, id);
    if (existing?.fileRefId) {
      await idbDelete(STORES.PO_FILES, existing.fileRefId).catch(() => {});
    }
    autoBackupManager.scheduleSync();
  }

  async deleteBatchPOs(ids: string[]): Promise<void> {
    await Promise.all(ids.map((id) => this.deletePO(id)));
  }

  async getPOFile(fileRefId: string): Promise<StoredPOFile | undefined> {
    return (await idbGetById<StoredPOFile>(STORES.PO_FILES, fileRefId)) ?? undefined;
  }

  private async saveOriginalFile(
    poId: string,
    file: File,
    hash: string
  ): Promise<string | undefined> {
    if (file.size > MAX_STORED_FILE_BYTES) return undefined;
    try {
      const fileRefId = generatePOId('pofile');
      const record: StoredPOFile = {
        id: fileRefId,
        poId,
        name: file.name,
        mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
        size: file.size,
        blob: file,
        hash,
        createdAt: new Date().toISOString(),
      };
      await idbPut<StoredPOFile>(STORES.PO_FILES, record);
      return fileRefId;
    } catch {
      return undefined;
    }
  }

  /**
   * High-speed concurrent batch ingestion pipeline (4 parallel workers).
   * Streams each parsed PO straight into IndexedDB + notifies caller immediately.
   */
  async importPOFiles(
    files: File[],
    callbacks?: {
      onItemUpdate?: (item: POBatchUploadItem) => void;
      onPOReady?: (po: PurchaseOrderRecord, action: 'created' | 'updated') => void;
      defaultFolderId?: string | null;
    }
  ): Promise<{
    created: number;
    updated: number;
    duplicates: number;
    errors: number;
  }> {
    const existingAll = await this.getAllPOs();
    const byHash = new Map<string, PurchaseOrderRecord>();
    const byPoNumber = new Map<string, PurchaseOrderRecord>();
    for (const po of existingAll) {
      if (po.sourceHash) byHash.set(po.sourceHash, po);
      const cleanKey = stripPOPrefix(po.poNumber).toUpperCase();
      if (cleanKey) byPoNumber.set(cleanKey, po);
    }

    let created = 0;
    let updated = 0;
    let duplicates = 0;
    let errors = 0;

    const queue: Array<{ file: File; uploadItem: POBatchUploadItem }> = files.map((file) => ({
      file,
      uploadItem: {
        id: generatePOId('up'),
        fileName: file.name,
        fileSize: file.size,
        status: 'queued',
      },
    }));

    for (const entry of queue) {
      callbacks?.onItemUpdate?.({ ...entry.uploadItem });
    }

    const CONCURRENCY = 8;
    let cursor = 0;
    // Serialize only the fast dedupe+IndexedDB commit step so parallel workers
    // never race when two files in the same batch share a hash or PO number.
    let commitChain: Promise<void> = Promise.resolve();

    const enqueueCommit = (task: () => Promise<void>): Promise<void> => {
      const next = commitChain.then(task, task);
      commitChain = next.catch(() => {});
      return next;
    };

    const worker = async () => {
      while (cursor < queue.length) {
        const idx = cursor++;
        const { file, uploadItem } = queue[idx];
        try {
          uploadItem.status = 'parsing';
          callbacks?.onItemUpdate?.({ ...uploadItem });

          // Fast pre-parse SHA-256 short-circuit: skips exact duplicates in <1ms without spawning PDF.js or AI
          const startedAt = Date.now();
          const buffer = await file.arrayBuffer();
          const sourceHash = await sha256HexFromBytes(buffer);
          const preDup = byHash.get(sourceHash);
          if (preDup) {
            await enqueueCommit(async () => {
              duplicates++;
              uploadItem.status = 'duplicate';
              uploadItem.poNumber = preDup.poNumber;
              uploadItem.vendorName = preDup.vendorName;
              uploadItem.elapsedMs = Math.max(1, Date.now() - startedAt);
              uploadItem.method = preDup.extractionMethod;
              callbacks?.onItemUpdate?.({ ...uploadItem });
            });
            continue;
          }

          const { parsePOFile } = await import('./poParser');
          const parsed = await parsePOFile(
            file,
            (stage) => {
              uploadItem.status = stage;
              callbacks?.onItemUpdate?.({ ...uploadItem });
            },
            { buffer, sourceHash }
          );

          await enqueueCommit(async () => {
            const hash = parsed.record.sourceHash;
            parsed.record.poNumber = stripPOPrefix(parsed.record.poNumber);
            const poKey = parsed.record.poNumber.toUpperCase();

            // Exact byte-identical file already imported -> skip cleanly
            const exactDup = byHash.get(hash);
            if (exactDup) {
              duplicates++;
              uploadItem.status = 'duplicate';
              uploadItem.poNumber = exactDup.poNumber;
              uploadItem.vendorName = exactDup.vendorName;
              uploadItem.elapsedMs = parsed.elapsedMs;
              uploadItem.method = parsed.record.extractionMethod;
              callbacks?.onItemUpdate?.({ ...uploadItem });
              return;
            }

            const now = new Date().toISOString();
            const samePo = poKey ? byPoNumber.get(poKey) : undefined;

            if (samePo) {
              // Re-uploaded revised PO with same PO number -> preserve tracking status if already received
              const previousFileRefId = samePo.fileRefId;
              const newFileRefId = await this.saveOriginalFile(samePo.id, file, hash);
              const fileRefId = newFileRefId ?? previousFileRefId;
              const nextRecord: PurchaseOrderRecord = {
                ...samePo,
                ...parsed.record,
                id: samePo.id,
                folderId: samePo.folderId ?? callbacks?.defaultFolderId ?? null,
                status:
                  samePo.status === 'received' || samePo.status === 'cancelled'
                    ? samePo.status
                    : parsed.record.status,
                receivedAt: samePo.receivedAt ?? null,
                trackingNote: samePo.trackingNote,
                remindedAt: samePo.deliveryDate !== parsed.record.deliveryDate ? {} : samePo.remindedAt,
                fileRefId,
                createdAt: samePo.createdAt,
                updatedAt: now,
              };
              await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, nextRecord);
              // Clean up replaced original PO file blob after the new record is durably persisted
              if (newFileRefId && previousFileRefId && previousFileRefId !== newFileRefId) {
                await idbDelete(STORES.PO_FILES, previousFileRefId).catch(() => {});
              }
              byHash.set(hash, nextRecord);
              byPoNumber.set(poKey, nextRecord);
              updated++;
              uploadItem.status = 'done';
              uploadItem.poNumber = nextRecord.poNumber;
              uploadItem.vendorName = nextRecord.vendorName;
              uploadItem.elapsedMs = parsed.elapsedMs;
              uploadItem.method = nextRecord.extractionMethod;
              callbacks?.onItemUpdate?.({ ...uploadItem });
              callbacks?.onPOReady?.(nextRecord, 'updated');
            } else {
              const newId = generatePOId('po');
              const fileRefId = await this.saveOriginalFile(newId, file, hash);
              const newRecord: PurchaseOrderRecord = {
                ...parsed.record,
                id: newId,
                folderId: callbacks?.defaultFolderId ?? null,
                fileRefId,
                createdAt: now,
                updatedAt: now,
              };
              await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, newRecord);
              byHash.set(hash, newRecord);
              if (poKey) byPoNumber.set(poKey, newRecord);
              created++;
              uploadItem.status = 'done';
              uploadItem.poNumber = newRecord.poNumber;
              uploadItem.vendorName = newRecord.vendorName;
              uploadItem.elapsedMs = parsed.elapsedMs;
              uploadItem.method = newRecord.extractionMethod;
              callbacks?.onItemUpdate?.({ ...uploadItem });
              callbacks?.onPOReady?.(newRecord, 'created');
            }
          });
        } catch (err: any) {
          errors++;
          uploadItem.status = 'error';
          uploadItem.error = err?.message || 'Không thể đọc file này';
          callbacks?.onItemUpdate?.({ ...uploadItem });
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker());
    await Promise.all(workers);

    if (created > 0 || updated > 0) {
      autoBackupManager.scheduleSync();
    }

    return { created, updated, duplicates, errors };
  }

  async buildPOExportWorkbookBytes(
    orders: PurchaseOrderRecord[],
    options: {
      logoPng?: Uint8Array | null;
      companyProfile?: CompanyProfile | null;
      folders?: POProjectFolder[];
    } = {}
  ): Promise<Uint8Array> {
    const {
      APPLE_HEADER_ROW_INDEX,
      buildAppleWorkbookBytes,
      buildAppleWorksheet,
      shieldFormula,
    } = await import('./excelService');
    const folders = options.folders ?? (await this.getAllFolders().catch(() => []));
    const folderNameById = new Map<string, string>(folders.map((f) => [f.id, f.name]));
    const resolveFolderName = (po: PurchaseOrderRecord): string =>
      po.folderId ? folderNameById.get(po.folderId) || '-' : '-';
    const todayISO = getVietnamTodayISO();
    const statusLabel = (po: PurchaseOrderRecord): string => {
      switch (computePOStatus(po, todayISO)) {
        case 'due_today': return 'Đến hạn hôm nay';
        case 'overdue': return 'Quá hạn';
        case 'scheduled': return 'Chờ giao';
        case 'partially_received': return 'Về một phần';
        case 'received': return 'Đã nhận đủ';
        case 'cancelled': return 'Đã huỷ';
      }
    };

    const timestampText = `Xuất lúc ${new Date().toLocaleString('vi-VN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })}`;

    const totalValue = orders.reduce((sum, po) => sum + (po.grandTotal || 0), 0);

    const summaryColumns = [
      'STT',
      'Số chứng từ (PO)',
      'Dự án / Thư mục',
      'Mã NCC',
      'Tên NCC',
      'Ngày chứng từ',
      'Ngày giao hàng',
      'Chi nhánh / Kho',
      'Số dòng SKU',
      'Tổng tiền hàng (VND)',
      'Trạng thái',
      'Ghi chú',
    ];

    const summaryRows = orders.map((po, idx) => ({
      STT: idx + 1,
      'Số chứng từ (PO)': shieldFormula(po.poNumber || '-'),
      'Dự án / Thư mục': shieldFormula(resolveFolderName(po)),
      'Mã NCC': shieldFormula(po.vendorCode || '-'),
      'Tên NCC': shieldFormula(po.vendorName || '-'),
      'Ngày chứng từ': formatISODateVi(po.documentDate),
      'Ngày giao hàng': formatISODateVi(po.deliveryDate),
      'Chi nhánh / Kho': shieldFormula(po.branchCode || po.branchAddress || '-'),
      'Số dòng SKU': po.items.length,
      'Tổng tiền hàng (VND)': Math.round(po.grandTotal || 0),
      'Trạng thái': statusLabel(po),
      'Ghi chú': shieldFormula(po.trackingNote || po.note || ''),
    }));

    const detailColumns = [
      'STT',
      'Số PO',
      'Dự án / Thư mục',
      'Mã NCC',
      'Tên NCC',
      'Ngày giao hàng',
      'Mã hàng',
      'Barcode/PLU',
      'Tên mặt hàng',
      'SL đặt',
      'SL thực nhận',
      'ĐVT',
      'Thành tiền trước VAT',
      'Tổng tiền hàng PO',
      'Trạng thái',
    ];

    const detailRows: Array<Record<string, any>> = [];
    let detailIdx = 1;
    for (const po of orders) {
      const folderLabel = shieldFormula(resolveFolderName(po));
      if (po.items.length === 0) {
        detailRows.push({
          STT: detailIdx++,
          'Số PO': shieldFormula(po.poNumber || '-'),
          'Dự án / Thư mục': folderLabel,
          'Mã NCC': shieldFormula(po.vendorCode || '-'),
          'Tên NCC': shieldFormula(po.vendorName || '-'),
          'Ngày giao hàng': formatISODateVi(po.deliveryDate),
          'Mã hàng': '',
          'Barcode/PLU': '',
          'Tên mặt hàng': '',
          'SL đặt': 0,
          'SL thực nhận': '',
          'ĐVT': '',
          'Thành tiền trước VAT': 0,
          'Tổng tiền hàng PO': Math.round(po.grandTotal || 0),
          'Trạng thái': statusLabel(po),
        });
      } else {
        for (const it of po.items) {
          detailRows.push({
            STT: detailIdx++,
            'Số PO': shieldFormula(po.poNumber || '-'),
            'Dự án / Thư mục': folderLabel,
            'Mã NCC': shieldFormula(po.vendorCode || '-'),
            'Tên NCC': shieldFormula(po.vendorName || '-'),
            'Ngày giao hàng': formatISODateVi(po.deliveryDate),
            'Mã hàng': shieldFormula(it.internalCode || ''),
            'Barcode/PLU': shieldFormula(it.barcode || ''),
            'Tên mặt hàng': shieldFormula(it.itemName || ''),
            'SL đặt': it.qtyOrdered,
            'SL thực nhận': it.qtyReceived ?? '',
            'ĐVT': shieldFormula(it.uom || ''),
            'Thành tiền trước VAT': Math.round(it.lineTotalBeforeVat || 0),
            'Tổng tiền hàng PO': Math.round(po.grandTotal || 0),
            'Trạng thái': statusLabel(po),
          });
        }
      }
    }

    const { default: XLSX } = await import('xlsx-js-style');
    const wb = XLSX.utils.book_new();
    const wsSummary = buildAppleWorksheet({
      rows: summaryRows,
      columns: summaryColumns,
      subtitle: 'Báo cáo Tổng hợp Đơn mua hàng (PO) • Buyo',
      badgeText: `${orders.length} đơn PO • ${Math.round(totalValue).toLocaleString('vi-VN')} ₫`,
      timestampText,
      ...(options.companyProfile !== undefined ? { companyProfile: options.companyProfile } : {}),
      colRules: {
        STT: { min: 12, max: 12 },
        'Số chứng từ (PO)': { min: 18, max: 22 },
        'Dự án / Thư mục': { min: 18, max: 28 },
        'Mã NCC': { min: 13, max: 16 },
        'Tên NCC': { min: 32, max: 48 },
        'Ngày chứng từ': { min: 15, max: 18 },
        'Ngày giao hàng': { min: 15, max: 18 },
        'Chi nhánh / Kho': { min: 16, max: 28 },
        'Số dòng SKU': { min: 14, max: 16 },
        'Tổng tiền hàng (VND)': { min: 22, max: 26 },
        'Trạng thái': { min: 17, max: 20 },
        'Ghi chú': { min: 22, max: 44 },
      },
    });

    const wsDetail = buildAppleWorksheet({
      rows: detailRows,
      columns: detailColumns,
      subtitle: 'Chi tiết Danh sách Mặt hàng theo PO • Buyo',
      badgeText: `${detailRows.length} dòng hàng • ${orders.length} đơn PO`,
      timestampText,
      ...(options.companyProfile !== undefined ? { companyProfile: options.companyProfile } : {}),
      colRules: {
        STT: { min: 12, max: 12 },
        'Số PO': { min: 16, max: 20 },
        'Dự án / Thư mục': { min: 18, max: 28 },
        'Mã NCC': { min: 13, max: 16 },
        'Tên NCC': { min: 28, max: 44 },
        'Ngày giao hàng': { min: 15, max: 18 },
        'Mã hàng': { min: 14, max: 18 },
        'Barcode/PLU': { min: 18, max: 22 },
        'Tên mặt hàng': { min: 32, max: 48 },
        'SL đặt': { min: 11, max: 14 },
        'SL thực nhận': { min: 14, max: 16 },
        'ĐVT': { min: 10, max: 14 },
        'Thành tiền trước VAT': { min: 21, max: 25 },
        'Tổng tiền hàng PO': { min: 21, max: 25 },
        'Trạng thái': { min: 17, max: 20 },
      },
    });

    XLSX.utils.book_append_sheet(wb, wsSummary, 'TỔNG HỢP PO');
    XLSX.utils.book_append_sheet(wb, wsDetail, 'CHI TIẾT MẶT HÀNG');

    return buildAppleWorkbookBytes(
      wb,
      [
        {
          freezeRow: APPLE_HEADER_ROW_INDEX + 1,
          tabColorRgb: '0071E3',
          hideGridLines: true,
          landscape: true,
          embedLogo: true,
        },
        {
          freezeRow: APPLE_HEADER_ROW_INDEX + 1,
          tabColorRgb: '5856D6',
          hideGridLines: true,
          landscape: true,
          embedLogo: true,
        },
      ],
      {
        title: 'Buyo - Báo cáo Quản lý PO',
        ...(options.logoPng !== undefined ? { logoPng: options.logoPng } : {}),
        ...(options.companyProfile !== undefined ? { companyProfile: options.companyProfile } : {}),
      }
    );
  }

  async exportPOsToExcel(orders: PurchaseOrderRecord[]): Promise<void> {
    const [bytes, { triggerXlsxDownload }] = await Promise.all([
      this.buildPOExportWorkbookBytes(orders),
      import('./xlsxAppleEnhancer'),
    ]);
    const dateStamp = getVietnamTodayISO();
    await triggerXlsxDownload(bytes, `Buyo_QuanLy_PO_${dateStamp}.xlsx`);
  }
}

export const poService = new POService();
