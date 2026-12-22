import type {
  POComputedStatus,
  POParseResult,
  POParseTextToken,
  PurchaseOrderItem,
  PurchaseOrderRecord,
} from '@/types/po';
import {
  buildGeminiGenerationConfig,
  FALLBACK_STABLE_FLASH_MODELS,
  getGeminiGenerateContentEndpoints,
} from './geminiModelRegistry';
import { getGeminiKeysPool } from './writingToolsService';

const VIETNAM_TZ = 'Asia/Ho_Chi_Minh';
const RECONCILIATION_TOLERANCE_VND = 1.01;
const Y_ROW_TOLERANCE = 4.5;

/**
 * Returns today's calendar date in Vietnam timezone (YYYY-MM-DD).
 * Never uses UTC ISO slicing so 00:00-06:59 GMT+7 never shifts backward by 1 day.
 */
export function getVietnamTodayISO(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: VIETNAM_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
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
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: VIETNAM_TZ,
      hour: '2-digit',
      hour12: false,
    }).formatToParts(now);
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
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: VIETNAM_TZ,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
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
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(clean);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return '';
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

export function parseMoneyNumber(raw: string | number | undefined | null): number {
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
    if (parts.length > 2) {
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
  if (!po.deliveryDate || !/^\d{4}-\d{2}-\d{2}$/.test(po.deliveryDate)) {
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

interface GroupedRow {
  page: number;
  y: number;
  tokens: POParseTextToken[];
  text: string;
}

/**
 * Reconstruct logical lines from PDF coordinate tokens by clustering Y within tolerance
 * and sorting left-to-right by X. Solves stream-order scrambling in SAP/Crystal Reports PDFs.
 */
export function groupTokensIntoRows(tokens: POParseTextToken[]): GroupedRow[] {
  const byPage = new Map<number, POParseTextToken[]>();
  for (const tok of tokens) {
    const clean = tok.text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const list = byPage.get(tok.page) ?? [];
    list.push({ ...tok, text: clean });
    byPage.set(tok.page, list);
  }

  const allRows: GroupedRow[] = [];
  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);

  for (const page of sortedPages) {
    const pageTokens = byPage.get(page)!;
    // PDF coordinate system: higher Y is higher on the page
    pageTokens.sort((a, b) => {
      if (Math.abs(b.y - a.y) > Y_ROW_TOLERANCE) return b.y - a.y;
      return a.x - b.x;
    });

    const pageRows: Array<{ y: number; tokens: POParseTextToken[] }> = [];
    for (const tok of pageTokens) {
      let target = pageRows.find((r) => Math.abs(r.y - tok.y) <= Y_ROW_TOLERANCE);
      if (!target) {
        target = { y: tok.y, tokens: [] };
        pageRows.push(target);
      }
      target.tokens.push(tok);
    }

    // Re-sort rows top-to-bottom and tokens left-to-right
    pageRows.sort((a, b) => b.y - a.y);
    for (const r of pageRows) {
      r.tokens.sort((a, b) => a.x - b.x);
      allRows.push({
        page,
        y: r.y,
        tokens: r.tokens,
        text: r.tokens.map((t) => t.text).join(' '),
      });
    }
  }

  return allRows;
}

const ITEM_LINE_RE =
  /^(\d{1,3})\s+([A-Z0-9][A-Z0-9._-]{2,24})\s+(\d{5,18}|[A-Z0-9-]{4,18})?\s*(.+?)\s+(\d[\d,.]*)\s+([^\d\s][^\d]{0,18}?)\s+(\d[\d,.]*)\s+(\d[\d,.]*)\s+(\d[\d,.]*)\s+(\d[\d,.]*)\s+(\d[\d,.]*)(?:\s+(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}))?$/i;

// Compact vendor PO row fallback: omits discount columns (qty, uom, unitPrice, optional vatPct, lineTotal)
const ITEM_LINE_COMPACT_RE =
  /^(\d{1,3})\s+([A-Z0-9][A-Z0-9._-]{2,24})\s+(\d{5,18})?\s*(.+?)\s+(\d[\d,.]*)\s+([^\d\s][^\d]{0,18}?)\s+(\d[\d,.]*)(?:\s+(\d{1,2}(?:[.,]\d{1,2})?)%?)?\s+(\d[\d,.]*)(?:\s+(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}))?$/i;

function parseItemRowText(rowText: string): PurchaseOrderItem | null {
  const clean = rowText.replace(/\s+/g, ' ').trim();
  const m = ITEM_LINE_RE.exec(clean);
  if (m) {
    const lineNo = Number(m[1]);
    const internalCode = (m[2] || '').trim();
    let barcode = (m[3] || '').trim();
    let itemName = (m[4] || '').trim();

    // If barcode looks like part of the item name (not mostly digits), fold it back into itemName
    if (barcode && !/^\d{6,18}$/.test(barcode)) {
      itemName = `${barcode} ${itemName}`.trim();
      barcode = '';
    }

    const qtyOrdered = parseMoneyNumber(m[5]);
    const uom = (m[6] || '').trim();
    const unitPriceBeforeVat = parseMoneyNumber(m[7]);
    const discountPct = parseMoneyNumber(m[8]);
    const unitPriceAfterDiscount = parseMoneyNumber(m[9]);
    const vatPct = parseMoneyNumber(m[10]);
    let lineTotalBeforeVat = parseMoneyNumber(m[11]);
    if (lineTotalBeforeVat === 0 && qtyOrdered > 0 && (unitPriceAfterDiscount > 0 || unitPriceBeforeVat > 0)) {
      lineTotalBeforeVat = Math.round(qtyOrdered * (unitPriceAfterDiscount || unitPriceBeforeVat));
    }
    const expiryDate = m[12] ? normalizeVietnameseDate(m[12]) || m[12] : undefined;

    if (!internalCode || !itemName || qtyOrdered <= 0) return null;

    return {
      lineNo,
      internalCode,
      barcode,
      itemName,
      qtyOrdered,
      qtyReceived: null,
      uom,
      unitPriceBeforeVat,
      discountPct,
      unitPriceAfterDiscount,
      vatPct,
      lineTotalBeforeVat,
      ...(expiryDate ? { expiryDate } : {}),
    };
  }

  const mc = ITEM_LINE_COMPACT_RE.exec(clean);
  if (!mc) return null;

  const lineNo = Number(mc[1]);
  const internalCode = (mc[2] || '').trim();
  const barcode = (mc[3] || '').trim();
  const itemName = (mc[4] || '').trim();
  const qtyOrdered = parseMoneyNumber(mc[5]);
  const uom = (mc[6] || '').trim();
  const unitPriceBeforeVat = parseMoneyNumber(mc[7]);
  const vatPct = mc[8] ? parseMoneyNumber(mc[8]) : 0;
  let lineTotalBeforeVat = parseMoneyNumber(mc[9]);
  if (lineTotalBeforeVat === 0 && qtyOrdered > 0 && unitPriceBeforeVat > 0) {
    lineTotalBeforeVat = Math.round(qtyOrdered * unitPriceBeforeVat);
  }
  const expiryDate = mc[10] ? normalizeVietnameseDate(mc[10]) || mc[10] : undefined;

  if (!internalCode || !itemName || qtyOrdered <= 0) return null;

  return {
    lineNo,
    internalCode,
    barcode,
    itemName,
    qtyOrdered,
    qtyReceived: null,
    uom,
    unitPriceBeforeVat,
    discountPct: 0,
    unitPriceAfterDiscount: unitPriceBeforeVat,
    vatPct,
    lineTotalBeforeVat,
    ...(expiryDate ? { expiryDate } : {}),
  };
}

function extractFallbackFromFileName(fileName: string): {
  poNumber?: string;
  vendorName?: string;
  note?: string;
} {
  const base = fileName.replace(/\.[^.]+$/, '').trim();
  // Pattern: "124986 - JUST VIỆT - ANTSOMI" or "PO-124986 - NCC"
  const parts = base.split(/\s*-\s*/).map((p) => p.trim()).filter(Boolean);
  const out: { poNumber?: string; vendorName?: string; note?: string } = {};
  if (parts.length > 0) {
    const numMatch = /^(?:#?PO[-_.:/\s]*)?(\d{4,10})$/i.exec(parts[0]);
    if (numMatch) {
      out.poNumber = stripPOPrefix(numMatch[1]);
    }
  }
  if (parts.length >= 2) {
    out.vendorName = parts[1];
  }
  if (parts.length >= 3) {
    out.note = parts.slice(2).join(' - ');
  }
  return out;
}

/**
 * Mathematical Reconciliation Gate (±1 VND tolerance for VAT rounding).
 * Flags missing critical fields or arithmetic mismatches without blocking import.
 */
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
  if (!record.deliveryDate) {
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
    notes.push('Tổng tiền hàng bằng 0 ₫ - cần kiểm tra lại chứng từ gốc (hàng khuyến mãi hoặc quét sót số tiền)');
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

/**
 * Pure coordinate-based PO parser (Tier 1, zero-LLM).
 * Runs in < 10ms on standard ERP/SAP PDF exports.
 */
export function parsePOTextItems(
  tokens: POParseTextToken[],
  fileName: string,
  sourceHash: string,
  pageCount = 1,
  startedAt = Date.now()
): POParseResult {
  const rows = groupTokensIntoRows(tokens);
  const fullText = rows.map((r) => r.text).join('\n');

  let poNumber = '';
  let documentDate = '';
  let deliveryDate = '';
  let vendorCode = '';
  let vendorName = '';
  let vendorPhone = '';
  let branchCode = '';
  let branchAddress = '';
  let note = '';
  let buyerName = '';

  let subtotalBeforeVat = 0;
  let orderDiscountPct = 0;
  let orderDiscountAmount = 0;
  let subtotalAfterDiscount = 0;
  let vatTotal = 0;
  let grandTotal = 0;

  const items: PurchaseOrderItem[] = [];
  let inItemsSection = false;
  let inFooterSignature = false;

  for (let i = 0; i < rows.length; i++) {
    const line = rows[i].text;

    // Header metadata extraction (handles glued tokens like "Mã NCC:V0002011Tên NCC:HỘ KINH DOANH..." and multi-ERP labels)
    if (!vendorCode) {
      const mCode = /(?:Mã\s*(?:NCC|nhà\s*cung\s*cấp)|Vendor\s*Code|Supplier\s*Code)\s*:\s*([A-Z0-9._-]+?)(?=\s*(?:Tên\s*NCC|Nhà\s*cung\s*cấp)|\s|$)/i.exec(line);
      if (mCode) {
        vendorCode = mCode[1].trim();
      }
    }
    if (!vendorName) {
      const mName = /(?:Tên\s*NCC|Nhà\s*cung\s*cấp|Vendor\s*Name|Supplier)\s*:\s*(.+?)(?=\s*(?:Mã\s*NCC|Số\s*ĐT|Số\s*hiệu|Ngày\s*|$))/i.exec(line);
      if (mName) {
        vendorName = mName[1].trim();
      }
    }
    if (!vendorPhone) {
      const mPhone = /(?:Số\s*ĐT\s*NCC|Điện\s*thoại\s*NCC|SĐT\s*NCC)\s*:\s*([0-9+().\s-]{6,25})/i.exec(line);
      if (mPhone) vendorPhone = mPhone[1].trim();
    }
    if (!poNumber) {
      const mPo = /(?:Số\s*(?:hiệu\s*)?chứng\s*từ|Số\s*(?:đơn\s*(?:đặt\s*)?hàng|PO)|Mã\s*đơn\s*hàng|PO\s*(?:No\.?|Number|#))\s*[:#]?\s*([A-Z0-9/_-]+)/i.exec(line);
      if (mPo) poNumber = stripPOPrefix(mPo[1]);
    }
    if (!documentDate) {
      const mDocDate = /(?:Ngày\s*(?:chứng\s*từ|đặt\s*hàng|lập)|PO\s*Date|Order\s*Date)\s*:\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4})/i.exec(line);
      if (mDocDate) documentDate = normalizeVietnameseDate(mDocDate[1]);
    }
    if (!deliveryDate) {
      const mDelDate = /(?:Ngày\s*(?:giao\s*hàng|giao\s*dự\s*kiến|nhận\s*hàng)|Delivery\s*Date|Expected\s*Delivery)\s*:\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4})/i.exec(line);
      if (mDelDate) deliveryDate = normalizeVietnameseDate(mDelDate[1]);
    }
    if (!note) {
      const mNote = /^Ghi\s*chú\s*:\s*(.+)$/i.exec(line);
      if (mNote) note = mNote[1].trim();
    }
    if (!branchAddress) {
      const mBranch = /Chi\s*nhánh\s*yêu\s*cầu\s*:\s*(.+)$/i.exec(line);
      if (mBranch) {
        branchAddress = mBranch[1].trim();
        const codeMatch = /^([A-Z]{2,4}\d{1,3})\b/i.exec(branchAddress);
        if (codeMatch) branchCode = codeMatch[1].toUpperCase();
      }
    }

    // Detect table header start
    if (/(?:Internal\s*Code|Barcode\/PLU|Mặt\s*hàng)/i.test(line)) {
      inItemsSection = true;
      continue;
    }

    // Helper for totals where Crystal Reports shifts bold right-aligned amounts by > 4.5pt onto an adjacent row
    const readTotalAmount = (rowIdx: number): number | null => {
      const sameRow = rows[rowIdx].text.match(/([\d.,]+)\s*(?:VND|VNĐ|₫|đ)?\s*$/i);
      if (sameRow && /\d/.test(sameRow[1])) return parseMoneyNumber(sameRow[1]);
      for (const offset of [1, -1]) {
        const adj = rows[rowIdx + offset];
        if (!adj || adj.page !== rows[rowIdx].page) continue;
        if (Math.abs(adj.y - rows[rowIdx].y) > 14) continue;
        const pureNum = /^([\d.,]+)\s*(?:VND|VNĐ|₫|đ)?$/i.exec(adj.text.trim());
        if (pureNum && /\d/.test(pureNum[1])) return parseMoneyNumber(pureNum[1]);
      }
      return null;
    };

    // Detect totals block
    if (/TỔNG\s*CỘNG\s*TRƯỚC\s*THUẾ\s*VAT/i.test(line)) {
      inItemsSection = false;
      const val = readTotalAmount(i);
      if (val !== null) subtotalBeforeVat = val;
      continue;
    }
    if (/CHIẾT\s*KHẤU\s*ĐƠN\s*HÀNG/i.test(line)) {
      inItemsSection = false;
      const pctMatch = /CHIẾT\s*KHẤU\s*ĐƠN\s*HÀNG\s*([\d.,]+)\s*\(%\)/i.exec(line);
      if (pctMatch) orderDiscountPct = parseMoneyNumber(pctMatch[1]);
      const amtMatch = line.match(/([\d,]+\.\d{2}|[\d.]+,\d{2})\s*(?:VND|VNĐ|₫|đ)?\s*$/i);
      if (amtMatch) orderDiscountAmount = parseMoneyNumber(amtMatch[1]);
      continue;
    }
    if (/TỔNG\s*TIỀN\s*SAU\s*CHIẾT\s*KHẤU/i.test(line)) {
      inItemsSection = false;
      const val = readTotalAmount(i);
      if (val !== null) subtotalAfterDiscount = val;
      continue;
    }
    if (/TỔNG\s*TIỀN\s*THUẾ\s*VAT/i.test(line)) {
      inItemsSection = false;
      const val = readTotalAmount(i);
      if (val !== null) vatTotal = val;
      continue;
    }
    if (/TỔNG\s*TIỀN\s*HÀNG/i.test(line)) {
      inItemsSection = false;
      const val = readTotalAmount(i);
      if (val !== null) grandTotal = val;
      continue;
    }

    if (/Người\s*đặt\s*hàng/i.test(line)) {
      inFooterSignature = true;
      continue;
    }
    if (inFooterSignature && !buyerName && line.length >= 3 && line.length <= 60 && !/\d/.test(line)) {
      buyerName = line.trim();
      inFooterSignature = false;
      continue;
    }

    // Parse item lines (supports wrapped multi-line item names)
    if (inItemsSection) {
      const parsed = parseItemRowText(line);
      if (parsed) {
        items.push(parsed);
      } else if (items.length > 0 && !/^\d+\s+[A-Z0-9]/i.test(line) && !/^\(VND\)|^\(%\)|^khấu/i.test(line)) {
        // Continuation line for previous item's wrapped name
        const isPureNumbers = /^[\d.,%\s]+$/.test(line);
        if (!isPureNumbers && line.length <= 120) {
          items[items.length - 1].itemName = `${items[items.length - 1].itemName} ${line}`.replace(/\s+/g, ' ').trim();
        }
      }
    }
  }

  // Fallback to filename ONLY for fields genuinely missing inside PDF
  const fnFallback = extractFallbackFromFileName(fileName);
  if (!poNumber && fnFallback.poNumber) poNumber = fnFallback.poNumber;
  if (!vendorName && fnFallback.vendorName) vendorName = fnFallback.vendorName;
  if (!note && fnFallback.note) note = fnFallback.note;

  // Derive subtotal/VAT/grandTotal if any footer total was missed or shifted on a non-standard template
  if (subtotalBeforeVat === 0 && items.length > 0) {
    subtotalBeforeVat = items.reduce((s, it) => s + it.lineTotalBeforeVat, 0);
  }
  if (subtotalAfterDiscount === 0 && subtotalBeforeVat > 0) {
    subtotalAfterDiscount = Math.max(0, subtotalBeforeVat - orderDiscountAmount);
  }
  if (vatTotal === 0 && grandTotal === 0 && items.length > 0) {
    const computedVat = items.reduce(
      (s, it) => s + Math.round((it.lineTotalBeforeVat || 0) * ((it.vatPct || 0) / 100)),
      0
    );
    if (computedVat > 0) vatTotal = computedVat;
  }
  if (grandTotal === 0 && subtotalAfterDiscount > 0) {
    grandTotal = subtotalAfterDiscount + vatTotal;
  }

  const normalizedPoNumber = stripPOPrefix(poNumber);
  const baseRecord: Omit<PurchaseOrderRecord, 'id' | 'createdAt' | 'updatedAt' | 'fileRefId'> = {
    poNumber: normalizedPoNumber,
    documentDate,
    deliveryDate,
    vendorCode,
    vendorName,
    ...(vendorPhone ? { vendorPhone } : {}),
    ...(branchCode ? { branchCode } : {}),
    ...(branchAddress ? { branchAddress } : {}),
    ...(note ? { note } : {}),
    ...(buyerName ? { buyerName } : {}),
    items,
    subtotalBeforeVat,
    orderDiscountPct,
    orderDiscountAmount,
    subtotalAfterDiscount,
    vatTotal,
    grandTotal,
    status: 'scheduled',
    needsReview: false,
    discrepancyNotes: [],
    extractionMethod: 'pdf-vector',
    confidence: 1,
    sourceFileName: fileName,
    sourceHash,
    fileMimeType: 'application/pdf',
  };

  const recon = reconcilePurchaseOrder(baseRecord);
  baseRecord.needsReview = recon.needsReview;
  baseRecord.discrepancyNotes = recon.discrepancyNotes;
  baseRecord.confidence = recon.confidence;

  return {
    record: baseRecord,
    rawTextLength: fullText.length,
    pageCount,
    elapsedMs: Math.max(1, Date.now() - startedAt),
  };
}

let pdfjsLoadedPromise: Promise<typeof import('pdfjs-dist')> | null = null;
let sharedPdfWorker: InstanceType<typeof import('pdfjs-dist').PDFWorker> | null = null;
let activePdfTasks = 0;
let workerIdleTimer: ReturnType<typeof setTimeout> | null = null;
const PDF_WORKER_IDLE_MS = 20_000;

async function getPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsLoadedPromise) {
    pdfjsLoadedPromise = (async () => {
      const pdfjs = await import('pdfjs-dist');
      if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
        const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
      }
      return pdfjs;
    })();
  }
  return pdfjsLoadedPromise;
}

function schedulePdfWorkerCleanup(): void {
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = null;
  }
  if (activePdfTasks > 0 || !sharedPdfWorker) return;
  workerIdleTimer = setTimeout(() => {
    workerIdleTimer = null;
    if (activePdfTasks === 0 && sharedPdfWorker) {
      try {
        sharedPdfWorker.destroy();
      } catch {
        // Ignore worker teardown error
      }
      sharedPdfWorker = null;
    }
  }, PDF_WORKER_IDLE_MS);
}

export async function extractPdfCoordinateTokens(
  buffer: ArrayBuffer
): Promise<{ tokens: POParseTextToken[]; pageCount: number }> {
  const pdfjs = await getPdfJs();
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = null;
  }
  activePdfTasks++;

  // Clone bytes so pdfjs transferring the buffer to its Web Worker never detaches caller's copy
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(new Uint8Array(buffer));

  if (typeof window !== 'undefined' && !sharedPdfWorker && typeof pdfjs.PDFWorker === 'function') {
    sharedPdfWorker = new pdfjs.PDFWorker();
  }

  const loadingTask = pdfjs.getDocument({
    data: copy,
    useSystemFonts: true,
    ...(sharedPdfWorker ? { worker: sharedPdfWorker } : {}),
  });

  try {
    const doc = await loadingTask.promise;
    const pageIndices = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const pageTokenLists = await Promise.all(
      pageIndices.map(async (pageNum) => {
        const page = await doc.getPage(pageNum);
        try {
          const textContent = await page.getTextContent();
          const pageTokens: POParseTextToken[] = [];
          for (const rawItem of textContent.items) {
            if (!('str' in rawItem) || !rawItem.str || !rawItem.str.trim()) continue;
            const tx = rawItem.transform;
            pageTokens.push({
              text: rawItem.str,
              x: Number(tx[4]) || 0,
              y: Number(tx[5]) || 0,
              page: pageNum,
            });
          }
          return pageTokens;
        } finally {
          page.cleanup();
        }
      })
    );
    const tokens = pageTokenLists.flat();
    return { tokens, pageCount: doc.numPages };
  } finally {
    await loadingTask.destroy().catch(() => {});
    activePdfTasks = Math.max(0, activePdfTasks - 1);
    schedulePdfWorkerCleanup();
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

const GEMINI_PO_PROMPT = `Trích xuất chính xác 100% toàn bộ thông tin Đơn mua hàng (PO) từ tài liệu này thành JSON thuần (không markdown).
Quy tắc bắt buộc:
- poNumber: CHỈ lấy phần số PO, bỏ hoàn toàn tiền tố "PO-" hoặc "PO " (ví dụ chứng từ ghi "PO-124986" thì trả về "124986").
- Đọc đầy đủ mọi dòng mặt hàng (không bỏ sót dòng nào), giữ nguyên chính xác mã NCC, mã hàng (internalCode), barcode/PLU, tên hàng, số lượng, ĐVT, đơn giá, chiết khấu, VAT và tổng tiền hàng từ chứng từ gốc.
- Ngày định dạng YYYY-MM-DD. Số tiền và số lượng là kiểu number (không dấu phẩy phân cách nghìn).`;

const GEMINI_PO_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    poNumber: { type: 'STRING' },
    documentDate: { type: 'STRING' },
    deliveryDate: { type: 'STRING' },
    vendorCode: { type: 'STRING' },
    vendorName: { type: 'STRING' },
    vendorPhone: { type: 'STRING' },
    branchCode: { type: 'STRING' },
    branchAddress: { type: 'STRING' },
    note: { type: 'STRING' },
    buyerName: { type: 'STRING' },
    subtotalBeforeVat: { type: 'NUMBER' },
    orderDiscountPct: { type: 'NUMBER' },
    orderDiscountAmount: { type: 'NUMBER' },
    subtotalAfterDiscount: { type: 'NUMBER' },
    vatTotal: { type: 'NUMBER' },
    grandTotal: { type: 'NUMBER' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          lineNo: { type: 'NUMBER' },
          internalCode: { type: 'STRING' },
          barcode: { type: 'STRING' },
          itemName: { type: 'STRING' },
          qtyOrdered: { type: 'NUMBER' },
          uom: { type: 'STRING' },
          unitPriceBeforeVat: { type: 'NUMBER' },
          discountPct: { type: 'NUMBER' },
          unitPriceAfterDiscount: { type: 'NUMBER' },
          vatPct: { type: 'NUMBER' },
          lineTotalBeforeVat: { type: 'NUMBER' },
          expiryDate: { type: 'STRING' },
        },
        required: ['itemName', 'qtyOrdered', 'lineTotalBeforeVat'],
      },
    },
  },
  required: ['poNumber', 'vendorName', 'deliveryDate', 'grandTotal', 'items'],
} as const;

/**
 * Optimizes oversized camera/screenshot PO images (keeping >= 2200px crisp readability)
 * before base64 upload to Gemini Vision, cutting upload + inference latency by 3-5x.
 */
async function optimizePOImageForGemini(
  buffer: ArrayBuffer,
  mimeType: string
): Promise<{ buffer: ArrayBuffer; mimeType: string }> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !mimeType.startsWith('image/')) {
    return { buffer, mimeType };
  }
  if (buffer.byteLength <= 750 * 1024) {
    return { buffer, mimeType };
  }
  try {
    const blob = new Blob([buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const maxEdge = 2200;
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const targetW = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      const targetH = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) return { buffer, mimeType };
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const webpBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/webp', 0.92)
        );
        if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size < buffer.byteLength) {
          return { buffer: await webpBlob.arrayBuffer(), mimeType: 'image/webp' };
        }
        const jpegBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.92)
        );
        if (jpegBlob && jpegBlob.size < buffer.byteLength) {
          return { buffer: await jpegBlob.arrayBuffer(), mimeType: 'image/jpeg' };
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Fallback to original buffer cleanly
  }
  return { buffer, mimeType };
}

/**
 * Tier 3 Fallback: Gemini Vision / Multimodal PDF extraction for scanned PDFs or images.
 * Uses user's existing Google Gemini key pool (fm_gemini_api_keys_pool) & stable Flash models.
 */
export async function extractPOWithGemini(
  buffer: ArrayBuffer,
  mimeType: string,
  fileName: string,
  sourceHash: string,
  startedAt = Date.now()
): Promise<POParseResult> {
  const pool = getGeminiKeysPool().filter((k) => k.isActive && k.key && k.key.trim());
  if (pool.length === 0) {
    throw new Error(
      'File ảnh/PDF scan cần Google Gemini API Key để quét. Hãy thêm key tại Cài đặt -> Trí tuệ nhân tạo.'
    );
  }

  const optimized = await optimizePOImageForGemini(buffer, mimeType);
  const base64Data = arrayBufferToBase64(optimized.buffer);
  const models = FALLBACK_STABLE_FLASH_MODELS;
  let lastError = 'Không thể quét tài liệu bằng Gemini.';

  for (const keyItem of pool.slice(0, 4)) {
    const apiKey = keyItem.key.trim();
    const endpoints = getGeminiGenerateContentEndpoints(apiKey);
    const candidateModels = keyItem.model ? [keyItem.model, ...models.filter((m) => m !== keyItem.model)] : models;

    for (const model of candidateModels.slice(0, 2)) {
      const buildRequestBody = (tier: 'full' | 'no-media-res' | 'minimal') => ({
        contents: [
          {
            role: 'user',
            parts: [
              { text: GEMINI_PO_PROMPT },
              { inlineData: { mimeType: optimized.mimeType, data: base64Data } },
            ],
          },
        ],
        generationConfig:
          tier === 'full'
            ? {
                ...buildGeminiGenerationConfig(model, {
                  temperature: 0.0,
                  maxOutputTokens: 8192,
                  responseMimeType: 'application/json',
                  thinkingLevel: 'minimal',
                }),
                responseSchema: GEMINI_PO_RESPONSE_SCHEMA,
                mediaResolution: 'MEDIA_RESOLUTION_HIGH',
              }
            : tier === 'no-media-res'
            ? {
                ...buildGeminiGenerationConfig(model, {
                  temperature: 0.0,
                  maxOutputTokens: 8192,
                  responseMimeType: 'application/json',
                  thinkingLevel: 'minimal',
                }),
                responseSchema: GEMINI_PO_RESPONSE_SCHEMA,
              }
            : {
                temperature: 0.0,
                maxOutputTokens: 8192,
                responseMimeType: 'application/json',
              },
      });

      for (const buildUrl of endpoints) {
        const sendPORequest = async (tier: 'full' | 'no-media-res' | 'minimal') => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 25000);
          try {
            return await fetch(buildUrl(model), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
              },
              body: JSON.stringify(buildRequestBody(tier)),
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timeoutId);
          }
        };
        try {
          let res = await sendPORequest('full');
          if (res.status === 400) {
            res = await sendPORequest('no-media-res');
          }
          if (res.status === 400) {
            res = await sendPORequest('minimal');
          }
          if (res.status === 429) {
            await new Promise((r) => setTimeout(r, 700));
            res = await sendPORequest('no-media-res');
          }

          if (!res.ok) {
            lastError = `Gemini HTTP ${res.status}`;
            if (res.status === 429 || res.status === 401 || res.status === 403) break;
            continue;
          }

          const json = await res.json();
          const textPart =
            json?.candidates?.[0]?.content?.parts
              ?.filter((p: any) => typeof p?.text === 'string' && !p?.thought)
              ?.map((p: any) => p.text)
              ?.join('') || '';
          const cleaned = textPart.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
          const parsed = JSON.parse(cleaned);

          const items: PurchaseOrderItem[] = Array.isArray(parsed.items)
            ? parsed.items.map((it: any, idx: number) => ({
                lineNo: Number(it.lineNo) || idx + 1,
                internalCode: String(it.internalCode || '').trim(),
                barcode: String(it.barcode || '').trim(),
                itemName: String(it.itemName || '').trim(),
                qtyOrdered: parseMoneyNumber(it.qtyOrdered),
                qtyReceived: null,
                uom: String(it.uom || '').trim(),
                unitPriceBeforeVat: parseMoneyNumber(it.unitPriceBeforeVat),
                discountPct: parseMoneyNumber(it.discountPct),
                unitPriceAfterDiscount: parseMoneyNumber(it.unitPriceAfterDiscount),
                vatPct: parseMoneyNumber(it.vatPct),
                lineTotalBeforeVat: parseMoneyNumber(it.lineTotalBeforeVat),
                ...(it.expiryDate ? { expiryDate: String(it.expiryDate).trim() } : {}),
              }))
            : [];

          const fnFallback = extractFallbackFromFileName(fileName);
          const baseRecord: Omit<PurchaseOrderRecord, 'id' | 'createdAt' | 'updatedAt' | 'fileRefId'> = {
            poNumber: stripPOPrefix(String(parsed.poNumber || fnFallback.poNumber || '')),
            documentDate: normalizeVietnameseDate(parsed.documentDate),
            deliveryDate: normalizeVietnameseDate(parsed.deliveryDate),
            vendorCode: String(parsed.vendorCode || '').trim(),
            vendorName: String(parsed.vendorName || fnFallback.vendorName || '').trim(),
            ...(parsed.vendorPhone ? { vendorPhone: String(parsed.vendorPhone).trim() } : {}),
            ...(parsed.branchCode ? { branchCode: String(parsed.branchCode).trim() } : {}),
            ...(parsed.branchAddress ? { branchAddress: String(parsed.branchAddress).trim() } : {}),
            ...(parsed.note || fnFallback.note ? { note: String(parsed.note || fnFallback.note).trim() } : {}),
            ...(parsed.buyerName ? { buyerName: String(parsed.buyerName).trim() } : {}),
            items,
            subtotalBeforeVat: parseMoneyNumber(parsed.subtotalBeforeVat),
            orderDiscountPct: parseMoneyNumber(parsed.orderDiscountPct),
            orderDiscountAmount: parseMoneyNumber(parsed.orderDiscountAmount),
            subtotalAfterDiscount: parseMoneyNumber(parsed.subtotalAfterDiscount),
            vatTotal: parseMoneyNumber(parsed.vatTotal),
            grandTotal: parseMoneyNumber(parsed.grandTotal),
            status: 'scheduled',
            needsReview: false,
            discrepancyNotes: [],
            extractionMethod: 'gemini-vision',
            confidence: 0.92,
            sourceFileName: fileName,
            sourceHash,
            fileMimeType: mimeType,
          };

          const recon = reconcilePurchaseOrder(baseRecord);
          baseRecord.needsReview = recon.needsReview;
          baseRecord.discrepancyNotes = recon.discrepancyNotes;
          baseRecord.confidence = Math.min(0.95, recon.confidence);

          return {
            record: baseRecord,
            rawTextLength: cleaned.length,
            pageCount: 1,
            elapsedMs: Math.max(1, Date.now() - startedAt),
          };
        } catch (err: any) {
          lastError = err?.name === 'AbortError' ? 'Quá thời gian phản hồi Gemini' : err?.message || lastError;
        }
      }
    }
  }

  throw new Error(lastError);
}

/**
 * Unified 3-Tier Hybrid PO File Parser:
 * 1. PDF vector -> pdfjs-dist Y/X coordinate parser (zero-LLM, ~10-30ms)
 * 2. Reconciliation Gate -> verifies ±1 VND math and critical fields
 * 3. Scanned PDF (no text) or Image (JPG/PNG/WEBP) -> automatic Gemini Vision fallback
 */
export async function parsePOFile(
  file: File,
  onStageChange?: (stage: 'parsing' | 'ai_fallback') => void,
  precomputed?: { buffer: ArrayBuffer; sourceHash: string }
): Promise<POParseResult> {
  const startedAt = Date.now();
  const buffer = precomputed?.buffer ?? (await file.arrayBuffer());
  const sourceHash = precomputed?.sourceHash ?? (await sha256HexFromBytes(buffer));
  const mimeType = (file.type || '').toLowerCase();
  const isPdf = mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isImage =
    mimeType.startsWith('image/') || /\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(file.name);

  if (!isPdf && !isImage) {
    throw new Error('Chỉ hỗ trợ file PDF hoặc ảnh chụp đơn hàng (JPG, PNG, WEBP).');
  }

  if (isPdf) {
    onStageChange?.('parsing');
    const { tokens, pageCount } = await extractPdfCoordinateTokens(buffer);
    const vectorResult = parsePOTextItems(tokens, file.name, sourceHash, pageCount, startedAt);

    const hasCriticalGap =
      vectorResult.record.items.length === 0 ||
      vectorResult.record.grandTotal <= 0 ||
      !vectorResult.record.deliveryDate;

    // If PDF has real text and extracted complete core PO data, return immediately without touching AI
    if (vectorResult.rawTextLength >= 60 && vectorResult.record.poNumber && !hasCriticalGap) {
      return vectorResult;
    }

    // Scanned PDF or incomplete Tier-1 parse (e.g. missed grandTotal/items) -> try Gemini Vision recovery if key exists
    const hasGeminiKey = getGeminiKeysPool().some((k) => k.isActive && k.key?.trim());
    if (hasGeminiKey) {
      try {
        onStageChange?.('ai_fallback');
        const aiResult = await extractPOWithGemini(buffer, 'application/pdf', file.name, sourceHash, startedAt);
        if (
          aiResult.record.grandTotal > vectorResult.record.grandTotal ||
          aiResult.record.items.length > vectorResult.record.items.length ||
          vectorResult.rawTextLength < 60
        ) {
          return aiResult;
        }
      } catch {
        // Keep Tier-1 vector result if Gemini Vision is unavailable
        if (vectorResult.rawTextLength >= 60) return vectorResult;
      }
    }

    if (vectorResult.rawTextLength >= 60 && (vectorResult.record.poNumber || vectorResult.record.items.length > 0)) {
      return vectorResult;
    }

    vectorResult.record.needsReview = true;
    vectorResult.record.discrepancyNotes = [
      ...vectorResult.record.discrepancyNotes,
      'PDF dạng ảnh scan không có lớp text. Hãy thêm Google Gemini API Key trong Cài đặt để quét tự động.',
    ];
    return vectorResult;
  }

  // Image file -> Gemini Vision
  onStageChange?.('ai_fallback');
  const resolvedMime = mimeType || 'image/jpeg';
  return extractPOWithGemini(buffer, resolvedMime, file.name, sourceHash, startedAt);
}
