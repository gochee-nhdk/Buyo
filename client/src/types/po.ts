export type POTrackingStatus =
  | 'scheduled'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export type POComputedStatus =
  | 'due_today'
  | 'overdue'
  | 'scheduled'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export type POExtractionMethod = 'pdf-vector' | 'gemini-vision' | 'manual';

export interface PurchaseOrderItem {
  lineNo: number;
  internalCode: string;
  barcode: string;
  itemName: string;
  qtyOrdered: number;
  qtyReceived: number | null;
  uom: string;
  unitPriceBeforeVat: number;
  discountPct: number;
  unitPriceAfterDiscount: number;
  vatPct: number;
  lineTotalBeforeVat: number;
  expiryDate?: string;
}

export interface PORemindedMarkers {
  dMinus1?: string;        // ISO timestamp when D-1 reminder fired
  d0?: string;             // ISO timestamp when D-0 reminder fired
  lastOverdueDate?: string; // YYYY-MM-DD of last overdue digest
}

export interface POProjectFolder {
  id: string;
  name: string;
  color: string;
  description?: string;
  pinned?: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type POFolderFilterId = 'all' | 'unassigned' | string;

export const PO_FOLDER_COLORS = [
  '#0071e3', // Apple Blue
  '#5856d6', // Indigo
  '#af52de', // Purple
  '#ff2d55', // Pink
  '#ff3b30', // Red
  '#ff9500', // Orange
  '#34c759', // Green
  '#00c7be', // Teal
] as const;

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  folderId?: string | null;  // Optional PO Project Folder ID (null/undefined = unassigned)
  documentDate: string;      // YYYY-MM-DD (local date, never UTC timestamp)
  deliveryDate: string;      // YYYY-MM-DD (local date, never UTC timestamp)
  vendorCode: string;
  vendorName: string;
  vendorPhone?: string;
  branchCode?: string;
  branchAddress?: string;
  note?: string;
  buyerName?: string;
  items: PurchaseOrderItem[];
  subtotalBeforeVat: number;
  orderDiscountPct: number;
  orderDiscountAmount: number;
  subtotalAfterDiscount: number;
  vatTotal: number;
  grandTotal: number;
  status: POTrackingStatus;
  needsReview: boolean;
  discrepancyNotes: string[];
  extractionMethod: POExtractionMethod;
  confidence: number;        // 0..1
  sourceFileName: string;
  sourceHash: string;        // SHA-256 hex of raw file bytes
  fileRefId?: string;        // Reference ID in STORES.PO_FILES
  fileMimeType?: string;
  remindedAt?: PORemindedMarkers;
  receivedAt?: string | null;
  unreceivedCheckedAt?: string | null;
  trackingNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredPOFile {
  id: string;
  poId: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  hash: string;
  createdAt: string;
}

export interface POParseTextToken {
  text: string;
  x: number;
  y: number;
  page: number;
}

export interface POParseResult {
  record: Omit<PurchaseOrderRecord, 'id' | 'createdAt' | 'updatedAt' | 'fileRefId'>;
  /** True only when the PO number was extracted from the document, not its filename. */
  poNumberFromContent: boolean;
  rawTextLength: number;
  pageCount: number;
  elapsedMs: number;
}

export interface POReminderSettings {
  enabled: boolean;
  notifyDMinus1: boolean;
  notifyOnDeliveryDay: boolean;
  notifyOverdueDigest: boolean;
  notifyHour: number;       // 0..23 local Vietnam hour (default 8)
  notifyMinute?: number;    // 0..55 in 5-minute steps (default 0)
  notifyDesktop: boolean;
  notifyEmail: boolean;
  recipientEmail: string;
}

export interface POBatchUploadItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: 'queued' | 'parsing' | 'ai_fallback' | 'done' | 'duplicate' | 'error';
  poNumber?: string;
  vendorName?: string;
  elapsedMs?: number;
  error?: string;
  method?: POExtractionMethod;
}
