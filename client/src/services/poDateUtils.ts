import type {
  POComputedStatus,
  PurchaseOrderRecord,
} from '@/types/po';

const VIETNAM_TZ = 'Asia/Ho_Chi_Minh';
const RECONCILIATION_TOLERANCE_VND = 1.01;

// Cache immutable formatter instances, not dates; midnight and timezone
// semantics are unchanged while repeated PO and reminder checks allocate less.
let vietnamDateFormatter: Intl.DateTimeFormat | undefined;
let vietnamHourFormatter: Intl.DateTimeFormat | undefined;
let vietnamMinuteFormatter: Intl.DateTimeFormat | undefined;

/**
 * Returns today's calendar date in Vietnam timezone (YYYY-MM-DD).
 * Never uses UTC ISO slicing so 00:00-06:59 GMT+7 never shifts backward by 1 day.
 */
export function getVietnamTodayISO(now: Date = new Date()): string {
  try {
    const parts = (vietnamDateFormatter ??= new Intl.DateTimeFormat('en-CA', {
      timeZone: VIETNAM_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below if Intl timeZone is unavailable
  }
  const utcMs = now.getTime() + 7 * 60 * 60 * 1000;
  const vn = new Date(utcMs);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getVietnamCurrentHour(now: Date = new Date()): number {
  try {
    const parts = (vietnamHourFormatter ??= new Intl.DateTimeFormat('en-GB', {
      timeZone: VIETNAM_TZ,
      hour: '2-digit',
      hour12: false,
    })).formatToParts(now);
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    if (Number.isFinite(h)) return h % 24;
  } catch {
    // Fallback below
  }
  const utcMs = now.getTime() + 7 * 60 * 60 * 1000;
  return new Date(utcMs).getUTCHours();
}

export function getVietnamCurrentMinuteOfDay(now: Date = new Date()): number {
  try {
    const parts = (vietnamMinuteFormatter ??= new Intl.DateTimeFormat('en-GB', {
      timeZone: VIETNAM_TZ,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })).formatToParts(now);
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    const m = Number(parts.find((p) => p.type === 'minute')?.value);
    if (Number.isFinite(h) && Number.isFinite(m)) return (h % 24) * 60 + m;
  } catch {
    // Fallback below
  }
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

export function addDaysToISO(isoDate: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffDaysISO(fromISO: string, toISO: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromISO) || !/^\d{4}-\d{2}-\d{2}$/.test(toISO)) return null;
  const [y1, m1, d1] = fromISO.split('-').map(Number);
  const [y2, m2, d2] = toISO.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

export function formatISODateVi(isoDate: string | undefined | null): string {
  if (!isoDate) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function normalizeVietnameseDate(raw: string | undefined | null): string {
  if (!raw) return '';
  const clean = raw.trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(clean);
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(clean);
  const parts = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : null;
  if (!parts) return '';
  const [year, month, day] = parts.map(Number);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Normalizes and strips any leading "PO-" prefix (e.g. "PO-124442", "#PO-124442", "PO 124442", "po_124442" -> "124442").
 */
export function stripPOPrefix(poNumber: string | undefined | null): string {
  const clean = (poNumber || '').trim();
  if (!clean) return '';
  const stripped = clean
    .replace(/^#?\s*PO\s*[-_.:/\s]+/i, '')
    .replace(/^#?\s*PO(?=[0-9]{3,})/i, '')
    .trim();
  return stripped || clean;
}

export function parseMoneyNumber(raw: string | number | undefined | null, kind: 'money' | 'scalar' = 'money'): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (!raw) return 0;
  let str = String(raw).trim().replace(/[^\d.,-]/g, '');
  if (!str) return 0;
  // Standard SAP/VN PO format: 1,040,498.00, 1.040.498,00, or 36.900.000
  if (str.includes(',') && str.includes('.')) {
    const lastComma = str.lastIndexOf(',');
    const lastDot = str.lastIndexOf('.');
    if (lastDot > lastComma) {
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(/\./g, '').replace(',', '.');
    }
  } else if (str.includes(',')) {
    const parts = str.split(',');
    if (parts.length > 2 || parts[parts.length - 1].length === 3) {
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(',', '.');
    }
  } else if (str.includes('.')) {
    const parts = str.split('.');
    // Multiple dots (e.g. "36.900.000") are unambiguously VN thousands separators
    if (parts.length > 2 || (kind === 'money' && /^-?[1-9]\d{0,2}\.\d{3}$/.test(str))) {
      str = str.replace(/\./g, '');
    }
  }
  const num = Number(str);
  return Number.isFinite(num) ? num : 0;
}

export function computePOStatus(
  po: Pick<PurchaseOrderRecord, 'status' | 'deliveryDate'>,
  todayISO: string = getVietnamTodayISO()
): POComputedStatus {
  if (po.status === 'received' || po.status === 'cancelled' || po.status === 'partially_received') {
    return po.status;
  }
  if (!po.deliveryDate || normalizeVietnameseDate(po.deliveryDate) !== po.deliveryDate) {
    return 'scheduled';
  }
  if (po.deliveryDate === todayISO) return 'due_today';
  if (po.deliveryDate < todayISO) return 'overdue';
  return 'scheduled';
}

export async function sha256HexFromBytes(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback hash for non-WebCrypto test runtimes
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < u8.length; i++) {
    h1 = Math.imul(h1 ^ u8[i], 2654435761);
    h2 = Math.imul(h2 ^ u8[i], 1597334677);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Mathematical Reconciliation Gate (+/-1 VND tolerance for VAT rounding).
 * Flags missing critical fields or arithmetic mismatches without blocking import.
 */
export const PO_ZERO_TOTAL_REVIEW_NOTE = 'Tổng tiền hàng bằng 0 ₫ - cần kiểm tra lại chứng từ gốc (hàng khuyến mãi hoặc quét sót số tiền)';

export function reconcilePurchaseOrder(
  record: Omit<PurchaseOrderRecord, 'id' | 'createdAt' | 'updatedAt' | 'fileRefId'>
): { needsReview: boolean; discrepancyNotes: string[]; confidence: number } {
  const notes: string[] = [];
  let penalty = 0;

  if (!record.poNumber) {
    notes.push('Thiếu số chứng từ (PO)');
    penalty += 0.35;
  }
  if (!record.vendorName) {
    notes.push('Thiếu tên nhà cung cấp');
    penalty += 0.2;
  }
  if (!normalizeVietnameseDate(record.deliveryDate)) {
    notes.push('Thiếu ngày giao hàng');
    penalty += 0.3;
  }
  if (record.items.length === 0) {
    notes.push('Không trích xuất được dòng mặt hàng nào');
    penalty += 0.4;
  }

  if (record.items.length > 0) {
    const itemsSum = record.items.reduce((acc, it) => acc + (it.lineTotalBeforeVat || 0), 0);
    if (record.subtotalBeforeVat > 0 && Math.abs(itemsSum - record.subtotalBeforeVat) > RECONCILIATION_TOLERANCE_VND) {
      const diff = Math.round(itemsSum - record.subtotalBeforeVat);
      notes.push(`Tổng dòng hàng (${itemsSum.toLocaleString('vi-VN')}) lệch Tổng trước VAT (${record.subtotalBeforeVat.toLocaleString('vi-VN')}): ${diff > 0 ? '+' : ''}${diff.toLocaleString('vi-VN')} ₫`);
      penalty += 0.25;
    }
  }

  if (record.subtotalBeforeVat > 0 && record.subtotalAfterDiscount > 0) {
    const expectedAfterDiscount = record.subtotalBeforeVat - record.orderDiscountAmount;
    if (Math.abs(expectedAfterDiscount - record.subtotalAfterDiscount) > RECONCILIATION_TOLERANCE_VND) {
      notes.push('Tổng tiền sau chiết khấu chưa khớp phép trừ chiết khấu đơn hàng');
      penalty += 0.15;
    }
  }

  if (record.items.length > 0 && record.grandTotal <= 0) {
    notes.push(PO_ZERO_TOTAL_REVIEW_NOTE);
    penalty += 0.35;
  }

  if (record.grandTotal > 0 && record.subtotalAfterDiscount > 0) {
    const expectedGrand = record.subtotalAfterDiscount + record.vatTotal;
    if (Math.abs(expectedGrand - record.grandTotal) > RECONCILIATION_TOLERANCE_VND) {
      const diff = Math.round(expectedGrand - record.grandTotal);
      notes.push(`Tổng tiền hàng (${record.grandTotal.toLocaleString('vi-VN')}) lệch Tổng sau CK + VAT (${expectedGrand.toLocaleString('vi-VN')}): ${diff > 0 ? '+' : ''}${diff.toLocaleString('vi-VN')} ₫`);
      penalty += 0.25;
    }
  }

  const confidence = Math.max(0.05, Math.min(1, Number((1 - penalty).toFixed(2))));
  return {
    needsReview: notes.length > 0,
    discrepancyNotes: notes,
    confidence,
  };
}
