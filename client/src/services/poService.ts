import {
  STORES,
  getActiveDbName,
  idbGetAll,
  idbGetById,
  idbPut,
  idbGetManyByIds,
  samePersistedValue,
  idbMutateStoresAtomic,
  idbDelete,
  withExclusiveStorageLock,
  notifyCrossTabStorageChange,
} from './storage/indexedDb';
import type {
  POBatchUploadItem,
  POParseResult,
  POProjectFolder,
  POReminderSettings,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  StoredPOFile,
} from '@/types/po';
import { PO_FOLDER_COLORS } from '@/types/po';
import type { CompanyProfile } from '@/types/workspace';
import {
  addDaysToISO,
  computePOStatus,
  formatISODateVi,
  getVietnamTodayISO,
  normalizeVietnameseDate,
  PO_ZERO_TOTAL_REVIEW_NOTE,
  reconcilePurchaseOrder,
  sha256HexFromBytes,
  stripPOPrefix,
} from './poDateUtils';
import { autoBackupManager } from './autoBackupManager';
import { carryPOReceipts } from './poRevision';

export interface POFolderMoveChange {
  previousFolderId: string | null;
  committed: PurchaseOrderRecord;
}
export interface POFolderMoveReceipt {
  records: PurchaseOrderRecord[];
  changes: POFolderMoveChange[];
}

const PO_WRITE_LOCK = 'buyo-po-write';

// A rapid A → B → A sequence must never recreate an older receipt, even
// when the underlying clock has millisecond precision or moves backwards.
function nextFolderWriteTime(previous: string): string {
  const parsed = Date.parse(previous);
  const now = Date.now();
  const next = Number.isFinite(parsed) && parsed < 8.64e15 ? Math.max(now, parsed + 1) : now;
  return new Date(next).toISOString();
}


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
  return orders.map(po => ({
    po,
    status: STATUS_PRIORITY[computePOStatus(po, todayISO)] ?? 9,
    updatedTime: new Date(po.updatedAt).getTime(),
  })).sort((a, b) => {
    if (a.status !== b.status) return a.status - b.status;
    if (a.po.deliveryDate && b.po.deliveryDate && a.po.deliveryDate !== b.po.deliveryDate) {
      return a.po.deliveryDate.localeCompare(b.po.deliveryDate);
    }
    return b.updatedTime - a.updatedTime;
  }).map(entry => entry.po);
}

async function ensureUniquePONumber(poNumber: string, excludeId?: string): Promise<void> {
  const key = stripPOPrefix(poNumber).toUpperCase();
  if (!key) throw new Error('Vui lòng nhập số PO hợp lệ.');
  const all = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
  if (all.some((record) => record.id !== excludeId && stripPOPrefix(record.poNumber).toUpperCase() === key)) {
    throw new Error('Số PO đã tồn tại. Hãy chỉnh sửa đơn hiện có.');
  }
}

/** A filename is only a hint. A missing identity or empty/invalid item table
 * cannot create a transactional record, even if OCR returned a JSON object. */
function validateParsedPO(parsed: POParseResult): void {
  const po = parsed.record;
  if (!stripPOPrefix(po.poNumber) || !po.items.length ||
      po.items.some(item => (!item.itemName.trim() && !item.internalCode.trim() && !item.barcode.trim()) ||
        !Number.isFinite(item.qtyOrdered) || item.qtyOrdered <= 0 ||
        !Number.isFinite(item.lineTotalBeforeVat) || item.lineTotalBeforeVat < 0) ||
      !Number.isFinite(po.grandTotal) || po.grandTotal < 0) {
    const scanHint = po.discrepancyNotes.find(note => note.includes('API Key'));
    throw new Error(scanHint ||
      'Không xác định được số PO hoặc dòng hàng hợp lệ trong chứng từ. Không ghi dữ liệu; hãy kiểm tra tệp gốc hoặc tạo PO thủ công.');
  }
  if (!parsed.poNumberFromContent) {
    po.needsReview = true;
    po.confidence = Math.min(po.confidence, 0.65);
    po.discrepancyNotes = [...po.discrepancyNotes, 'Số PO lấy từ tên tệp, chưa xác nhận được trong nội dung chứng từ.'];
  }
}

function validateRevisedPO(parsed: POParseResult, previous: PurchaseOrderRecord): void {
  const po = parsed.record;
  // A low-confidence/truncated revision must never replace an existing valid
  // record and delete its original attachment. Import only verified revisions;
  // users can inspect the source and edit the existing record explicitly.
  const freeOnlyRevision = previous.grandTotal === 0 && po.grandTotal === 0 &&
    po.items.every(item => item.unitPriceBeforeVat === 0 && item.unitPriceAfterDiscount === 0 && item.lineTotalBeforeVat === 0) &&
    po.discrepancyNotes.length === 1 && po.discrepancyNotes[0] === PO_ZERO_TOTAL_REVIEW_NOTE;
  if (!parsed.poNumberFromContent || (po.needsReview && !freeOnlyRevision) ||
      !po.vendorName.trim() || !normalizeVietnameseDate(po.deliveryDate) ||
      (previous.documentDate && !normalizeVietnameseDate(po.documentDate))) {
    throw new Error('Bản PO mới thiếu dữ liệu hoặc cần kiểm tra. Đơn và tệp gốc hiện có được giữ nguyên; hãy kiểm tra chứng từ trước khi nhập lại.');
  }
}

class POService {
  async getAllPOs(): Promise<PurchaseOrderRecord[]> {
    const rawItems = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    // Normalize legacy display numbers on read without writing stale records.
    // The next explicit save writes the normalized number under the PO lock.
    return sortPurchaseOrders(rawItems.map(po => {
      const normalized = stripPOPrefix(po.poNumber);
      return normalized && normalized !== po.poNumber ? { ...po, poNumber: normalized } : po;
    }));
  }

  async getPOById(id: string): Promise<PurchaseOrderRecord | undefined> {
    const found = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, id);
    if (!found) return undefined;
    const normalized = stripPOPrefix(found.poNumber);
    return normalized && normalized !== found.poNumber ? { ...found, poNumber: normalized } : found;
  }

  async savePO(record: PurchaseOrderRecord): Promise<PurchaseOrderRecord> {
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      await ensureUniquePONumber(record.poNumber, record.id);
      const updated: PurchaseOrderRecord = {
        ...record,
        poNumber: stripPOPrefix(record.poNumber),
        updatedAt: new Date().toISOString(),
      };
      await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, updated);
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
      return updated;
    });
  }

  async updatePO(
    id: string,
    patch: Partial<Omit<PurchaseOrderRecord, 'id' | 'createdAt'>>
  ): Promise<PurchaseOrderRecord> {
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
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

      if (patch.poNumber !== undefined && nextPoNumber.toUpperCase() !== stripPOPrefix(existing.poNumber).toUpperCase()) {
        await ensureUniquePONumber(nextPoNumber, id);
      }
      const normalizedPatch = { ...patch };
      for (const key of ['deliveryDate', 'documentDate'] as const) {
        if (patch[key] !== undefined) {
          const day = normalizeVietnameseDate(patch[key]);
          if (!day) throw new Error('Ngày PO không hợp lệ.');
          normalizedPatch[key] = day;
        }
      }
      const merged: PurchaseOrderRecord = {
        ...existing,
        ...normalizedPatch,
        poNumber: nextPoNumber,
        // Reset delivery reminder markers automatically when delivery date is rescheduled
        ...(deliveryChanged ? { remindedAt: {} } : {}),
        updatedAt: new Date().toISOString(),
      };

      if (patch.items) {
        if (patch.items.some((item) => !Number.isFinite(item.qtyOrdered) || item.qtyOrdered <= 0 ||
          !Number.isFinite(item.unitPriceBeforeVat) || item.unitPriceBeforeVat < 0)) {
          throw new Error('Số lượng/đơn giá PO không hợp lệ.');
        }
        if (existing.status === 'received' || existing.status === 'partially_received' ||
          existing.items.some((item) => (item.qtyReceived ?? 0) > 0)) {
          Object.assign(merged, carryPOReceipts(existing, merged.items));
        }
      }
      if (patch.grandTotal !== undefined && (!Number.isFinite(patch.grandTotal) || patch.grandTotal < 0)) {
        throw new Error('Giá trị PO không hợp lệ.');
      }
      const recon = reconcilePurchaseOrder(merged);
      const preservedOcrNotes = (existing.discrepancyNotes || []).filter((note) =>
        /(?:scan|ocr|gemini|không có lớp text|api key)/i.test(note)
      );
      const mergedDiscrepancyNotes = Array.from(
        new Set([...preservedOcrNotes, ...recon.discrepancyNotes])
      );
      merged.needsReview = recon.needsReview || preservedOcrNotes.length > 0;
      merged.discrepancyNotes = mergedDiscrepancyNotes;
      merged.confidence = existing.extractionMethod === 'manual' ? recon.confidence : Math.min(merged.confidence, recon.confidence);

      await idbMutateStoresAtomic({[STORES.PURCHASE_ORDERS]:{puts:[merged],checks:[{id,test:current=>samePersistedValue(existing,current)}]}});
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
      return merged;
    });
  }

  /** Claim only still-eligible reminders against the current persisted PO state.
   * A digest commits all markers together or none; concurrent edits/restores
   * cannot attach a stale reminder to a different delivery date. */
  async claimPOReminders(
    candidates: readonly PurchaseOrderRecord[],
    kind: 'd0' | 'dMinus1' | 'overdue',
    todayISO: string,
    expectedDbName: string,
    canClaim: () => boolean,
  ): Promise<PurchaseOrderRecord[]> {
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      const allowed = () => getActiveDbName() === expectedDbName && getVietnamTodayISO() === todayISO && canClaim();
      if (!allowed()) return [];
      // A previous digest's persisted markers survive the short-lived log and
      // process restart. Check the whole workspace, not only new candidates.
      const current = kind === 'overdue'
        ? await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS)
        : await idbGetManyByIds<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, candidates.map(po => po.id));
      if (!allowed()) return [];
      if (kind === 'overdue' && current.some(po => po?.remindedAt?.lastOverdueDate === todayISO)) return [];
      const expected = new Map(candidates.map(po => [po.id, po.deliveryDate]));
      const eligible = current.filter((po): po is PurchaseOrderRecord => {
        if (!po || (kind !== 'overdue' && expected.get(po.id) !== po.deliveryDate) || !po.deliveryDate ||
          (po.status !== 'scheduled' && po.status !== 'partially_received')) return false;
        if (kind === 'd0') return computePOStatus(po, todayISO) === 'due_today' && !po.remindedAt?.d0;
        if (kind === 'dMinus1') return po.deliveryDate === addDaysToISO(todayISO, 1) && !po.remindedAt?.dMinus1;
        return computePOStatus(po, todayISO) === 'overdue';
      });
      if (!eligible.length || !allowed()) return [];
      const nowISO = new Date().toISOString();
      const claimed = eligible.map(po => ({ ...po,
        remindedAt: { ...po.remindedAt, ...(kind === 'overdue' ? {lastOverdueDate: todayISO} : {[kind]: nowISO}) },
        updatedAt: nowISO,
      }));
      await idbMutateStoresAtomic({ [STORES.PURCHASE_ORDERS]: {
        puts: claimed,
        checks: eligible.map(po => ({ id: po.id, test: value => allowed() && samePersistedValue(po, value) })),
      } });
      if (getActiveDbName() === expectedDbName) {
        notifyCrossTabStorageChange(['po']);
        autoBackupManager.scheduleSync();
      }
      return kind === 'overdue' ? sortPurchaseOrders(claimed) : claimed;
    });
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
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      await ensureUniquePONumber(input.poNumber);
      if (!input.vendorName.trim()) throw new Error('Vui lòng nhập tên nhà cung cấp.');
      const deliveryDate = normalizeVietnameseDate(input.deliveryDate);
      const documentDate = normalizeVietnameseDate(input.documentDate || getVietnamTodayISO());
      if (!deliveryDate || !documentDate) throw new Error('Ngày PO không hợp lệ.');
      if (input.items.some((item) => !Number.isFinite(item.qtyOrdered) || item.qtyOrdered <= 0 ||
        !Number.isFinite(item.unitPriceBeforeVat) || item.unitPriceBeforeVat < 0)) {
        throw new Error('Số lượng/đơn giá PO không hợp lệ.');
      }
      if (!Number.isFinite(input.grandTotal) || input.grandTotal < 0) throw new Error('Giá trị PO không hợp lệ.');
      const nowIso = new Date().toISOString();
      const id = generatePOId('po');
      const cleanedItems = input.items.map((it, idx) => ({
        ...it,
        lineNo: idx + 1,
        qtyReceived: it.qtyReceived ?? null,
      }));
      const computedSubtotal = cleanedItems.reduce((sum, it) => sum + (it.lineTotalBeforeVat || 0), 0);
      const grandTotal = input.grandTotal;
      const record: PurchaseOrderRecord = {
        id,
        poNumber: stripPOPrefix(input.poNumber),
        folderId: input.folderId ?? null,
        vendorCode: (input.vendorCode || '').trim(),
        vendorName: input.vendorName.trim(),
        branchCode: (input.branchCode || '').trim() || undefined,
        branchAddress: (input.branchAddress || '').trim() || undefined,
        documentDate,
        deliveryDate,
        status: 'scheduled',
        items: cleanedItems,
        subtotalBeforeVat: cleanedItems.length ? computedSubtotal : grandTotal,
        orderDiscountPct: 0,
        orderDiscountAmount: 0,
        subtotalAfterDiscount: cleanedItems.length ? computedSubtotal : grandTotal,
        vatTotal: Math.max(0, grandTotal - (cleanedItems.length ? computedSubtotal : grandTotal)),
        grandTotal,
        buyerName: '',
        trackingNote: (input.trackingNote || '').trim(),
        sourceFileName: 'Tạo thủ công',
        sourceHash: `manual-${id}`,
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
      const review = reconcilePurchaseOrder(record);
      record.needsReview = review.needsReview;
      record.discrepancyNotes = review.discrepancyNotes;
      record.confidence = review.confidence;
      if (cleanedItems.length && Math.abs(computedSubtotal - grandTotal) > 1.01) {
        record.needsReview = true;
        record.discrepancyNotes.push('Tổng giá trị nhập tay chưa khớp tổng mặt hàng; kiểm tra thuế/chiết khấu.');
        record.confidence = Math.min(record.confidence, 0.75);
      }
      await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, record);
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
      return record;
    });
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
    notifyCrossTabStorageChange(['po']);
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
    notifyCrossTabStorageChange(['po']);
    autoBackupManager.scheduleSync();
    return updated;
  }

  /** Safe delete: unassigns all POs in this folder (folderId = null) and never deletes POs. */
  async deleteFolder(id: string): Promise<void> {
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      const allOrders = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
      const nowIso = new Date().toISOString();
      const originals = allOrders.filter(po=>po.folderId===id);
      const affected = originals.map(po=>({...po,folderId:null,updatedAt:nowIso}));
      await idbMutateStoresAtomic({
        [STORES.PURCHASE_ORDERS]: { puts: affected, checks: originals.map(po=>({id:po.id,test:current=>samePersistedValue(po,current)})) },
        [STORES.PO_FOLDERS]: { deletes: [id] },
      });
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
    });
  }

  async assignPOToFolder(poId: string, folderId: string | null): Promise<PurchaseOrderRecord> {
    const [updated] = await this.batchAssignPOsToFolder([poId], folderId);
    if (!updated) throw new Error('Đơn PO không tồn tại.');
    return updated;
  }

  async batchAssignPOsToFolder(
    poIds: string[],
    folderId: string | null
  ): Promise<PurchaseOrderRecord[]> {
    return (await this.movePOsToFolderWithReceipt(poIds, folderId)).records;
  }

  /** The undo receipt is built from the actual committed records, never stale UI state. */
  async movePOsToFolderWithReceipt(
    poIds: string[], folderId: string | null
  ): Promise<POFolderMoveReceipt> {
    const ids = [...new Set(poIds)];
    if (!ids.length) return { records: [], changes: [] };
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      const destination = folderId || null;
      if (destination && !await idbGetById<POProjectFolder>(STORES.PO_FOLDERS, destination)) {
        throw new Error('Thư mục dự án không còn tồn tại.');
      }
      const found = await idbGetManyByIds<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, ids);
      if (found.some(po => !po)) throw new Error('Một hoặc nhiều đơn PO không còn tồn tại.');
      const records = found as PurchaseOrderRecord[];
      const changes: POFolderMoveChange[] = [];
      const updated = records.map(po => {
        const previousFolderId = po.folderId || null;
        if (previousFolderId === destination) return po;
        const committed = { ...po, folderId: destination, updatedAt: nextFolderWriteTime(po.updatedAt) };
        changes.push({ previousFolderId, committed });
        return committed;
      });
      if (changes.length) {
        const previous = new Map(records.map(po => [po.id, po]));
        await idbMutateStoresAtomic({
          [STORES.PURCHASE_ORDERS]: {
            puts: changes.map(change => change.committed),
            checks: changes.map(({committed}) => ({id:committed.id,test:(current:unknown)=>samePersistedValue(previous.get(committed.id),current)})),
          },
          ...(destination ? {[STORES.PO_FOLDERS]:{checks:[{id:destination,test:(current:unknown)=>Boolean(current && (current as POProjectFolder).id===destination)}]}} : {}),
        });
        notifyCrossTabStorageChange(['po']);
        autoBackupManager.scheduleSync();
      }
      return {records:updated,changes};
    });
  }

  /** Undo a complete prior move or nothing: reject edits, later moves and missing folders. */
  async undoPOFolderMove(changes: readonly POFolderMoveChange[]): Promise<PurchaseOrderRecord[]> {
    if (!changes.length) return [];
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      const ids = new Set(changes.map(change => change.committed.id));
      if(ids.size !== changes.length) throw new Error('Dữ liệu hoàn tác không hợp lệ.');
      const folderIds = [...new Set(changes.flatMap(change => change.previousFolderId ? [change.previousFolderId] : []))];
      const restored = changes.map(({committed,previousFolderId})=>({...committed,folderId:previousFolderId,updatedAt:nextFolderWriteTime(committed.updatedAt)}));
      await idbMutateStoresAtomic({
        [STORES.PURCHASE_ORDERS]: {
          puts: restored,
          checks: changes.map(({committed})=>({id:committed.id,test:(current:unknown)=>samePersistedValue(committed,current)})),
        },
        ...(folderIds.length ? {[STORES.PO_FOLDERS]:{checks:folderIds.map(id=>({id,test:(current:unknown)=>Boolean(current && (current as POProjectFolder).id===id)}))}} : {}),
      });
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
      return restored;
    });
  }

  private async mutatePOStatus(
    id: string, transform: (existing: PurchaseOrderRecord) => PurchaseOrderRecord
  ): Promise<PurchaseOrderRecord> {
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      const existing = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS,id);
      if (!existing) throw new Error('Đơn PO không tồn tại.');
      const updated = transform(existing);
      await idbMutateStoresAtomic({
        [STORES.PURCHASE_ORDERS]: {
          puts: [updated],
          checks: [{id,test:current=>samePersistedValue(existing,current)}],
        },
      });
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
      return updated;
    });
  }

  async markReceived(id: string, trackingNote?: string): Promise<PurchaseOrderRecord> {
    return this.mutatePOStatus(id, existing => {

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
      return updated;
    });
  }

  async markPartialReceived(
    id: string,
    receivedByLine: Record<number, number>,
    trackingNote?: string
  ): Promise<PurchaseOrderRecord> {
    return this.mutatePOStatus(id, existing => {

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
      return updated;
    });
  }

  async markUnreceivedChecked(id: string, checked: boolean): Promise<PurchaseOrderRecord> {
    return this.mutatePOStatus(id, existing => {
      const updated: PurchaseOrderRecord = {
        ...existing,
        unreceivedCheckedAt: checked ? new Date().toISOString() : null,
        updatedAt: new Date().toISOString(),
      };
      return updated;
    });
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
    return this.mutatePOStatus(id, existing => {
      const updated: PurchaseOrderRecord = {
        ...existing,
        status: 'cancelled',
        unreceivedCheckedAt: null,
        ...(trackingNote !== undefined ? { trackingNote } : {}),
        updatedAt: new Date().toISOString(),
      };
      return updated;
    });
  }

  async deletePO(id: string): Promise<void> {
    return this.deleteBatchPOs([id]);
  }

  async deleteBatchPOs(ids: string[]): Promise<void> {
    if (!ids.length) return;
    return withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
      const selectedIds = new Set(ids);
      const all = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
      const retainedFiles = new Set(all.filter((po) => !selectedIds.has(po.id)).map((po) => po.fileRefId));
      const removedFiles = Array.from(new Set(all
        .filter((po) => selectedIds.has(po.id) && po.fileRefId && !retainedFiles.has(po.fileRefId))
        .map((po) => po.fileRefId!)));
      await idbMutateStoresAtomic({
        [STORES.PURCHASE_ORDERS]: { deletes: [...selectedIds] },
        [STORES.PO_FILES]: { deletes: removedFiles },
      });
      notifyCrossTabStorageChange(['po']);
      autoBackupManager.scheduleSync();
    });
  }

  async getPOFile(fileRefId: string): Promise<StoredPOFile | undefined> {
    return (await idbGetById<StoredPOFile>(STORES.PO_FILES, fileRefId)) ?? undefined;
  }

  private buildOriginalFile(poId: string, file: File, hash: string): StoredPOFile {
    if (file.size > MAX_STORED_FILE_BYTES) {
      throw new Error('Tệp PO vượt quá giới hạn lưu bản gốc 12 MB. Dữ liệu chưa được nhập.');
    }
    return {
      id: generatePOId('pofile'),
      poId,
      name: file.name,
      mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
      size: file.size,
      blob: file,
      hash,
      createdAt: new Date().toISOString(),
    };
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
    for (const po of existingAll) {
      if (po.sourceHash) byHash.set(po.sourceHash, po);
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
          if (file.size > MAX_STORED_FILE_BYTES) {
            throw new Error('Tệp PO vượt quá giới hạn lưu bản gốc 12 MB. Dữ liệu chưa được nhập.');
          }
          uploadItem.status = 'parsing';
          callbacks?.onItemUpdate?.({ ...uploadItem });

          // Fast pre-parse SHA-256 short-circuit: skips exact duplicates in <1ms without spawning PDF.js or AI
          const startedAt = Date.now();
          const buffer = await file.arrayBuffer();
          const sourceHash = await sha256HexFromBytes(buffer);
          const previousDuplicate = byHash.get(sourceHash);
          const preDup = previousDuplicate ? await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, previousDuplicate.id) : undefined;
          if (preDup?.sourceHash === sourceHash) {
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

          validateParsedPO(parsed);
          await enqueueCommit(() => withExclusiveStorageLock(PO_WRITE_LOCK, async () => {
            const currentOrders = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
            const hash = parsed.record.sourceHash;
            parsed.record.poNumber = stripPOPrefix(parsed.record.poNumber);
            const poKey = parsed.record.poNumber.toUpperCase();

            // Exact byte-identical file already imported -> skip cleanly
            const exactDup = currentOrders.find((po) => po.sourceHash === hash);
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
            const sameNumbers = poKey ? currentOrders.filter((po) => stripPOPrefix(po.poNumber).toUpperCase() === poKey) : [];
            if (sameNumbers.length > 1) throw new Error('Có nhiều đơn cùng số PO. Vui lòng xử lý trùng lặp trước khi nhập bản mới.');
            const samePo = sameNumbers[0];
            const defaultFolder = callbacks?.defaultFolderId;
            if (defaultFolder && !await idbGetById<POProjectFolder>(STORES.PO_FOLDERS, defaultFolder)) {
              throw new Error('Thư mục dự án không còn tồn tại. Chọn lại rồi nhập PO.');
            }

            if (samePo) {
              validateRevisedPO(parsed, samePo);
              // Re-uploaded revised PO with same PO number -> preserve tracking status if already received
              const receipts = carryPOReceipts(samePo, parsed.record.items);
              const previousFileRefId = samePo.fileRefId;
              const newFile = this.buildOriginalFile(samePo.id, file, hash);
              const fileRefId = newFile.id;
              const nextRecord: PurchaseOrderRecord = {
                ...samePo,
                ...parsed.record,
                id: samePo.id,
                folderId: samePo.folderId ?? callbacks?.defaultFolderId ?? null,
                ...receipts,
                unreceivedCheckedAt: receipts.status === 'received' ? null : (samePo.deliveryDate !== parsed.record.deliveryDate ? null : samePo.unreceivedCheckedAt),
                trackingNote: samePo.trackingNote,
                remindedAt: samePo.deliveryDate !== parsed.record.deliveryDate ? {} : samePo.remindedAt,
                fileRefId,
                createdAt: samePo.createdAt,
                updatedAt: now,
              };
              const mayDeleteOldFile = previousFileRefId && !currentOrders.some((po) =>
                po.id !== samePo.id && po.fileRefId === previousFileRefId
              );
              await idbMutateStoresAtomic({
                [STORES.PURCHASE_ORDERS]: { puts: [nextRecord] },
                [STORES.PO_FILES]: { puts: [newFile], deletes: mayDeleteOldFile && previousFileRefId ? [previousFileRefId] : [] },
              });
              if (samePo.sourceHash !== hash) byHash.delete(samePo.sourceHash);
              byHash.set(hash, nextRecord);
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
              const newFile = this.buildOriginalFile(newId, file, hash);
              const fileRefId = newFile.id;
              const newRecord: PurchaseOrderRecord = {
                ...parsed.record,
                id: newId,
                folderId: callbacks?.defaultFolderId ?? null,
                fileRefId,
                createdAt: now,
                updatedAt: now,
              };
              await idbMutateStoresAtomic({
                [STORES.PURCHASE_ORDERS]: { puts: [newRecord] },
                [STORES.PO_FILES]: { puts: [newFile] },
              });
              byHash.set(hash, newRecord);
              created++;
              uploadItem.status = 'done';
              uploadItem.poNumber = newRecord.poNumber;
              uploadItem.vendorName = newRecord.vendorName;
              uploadItem.elapsedMs = parsed.elapsedMs;
              uploadItem.method = newRecord.extractionMethod;
              callbacks?.onItemUpdate?.({ ...uploadItem });
              callbacks?.onPOReady?.(newRecord, 'created');
            }
          }));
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
      notifyCrossTabStorageChange(['po']);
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
