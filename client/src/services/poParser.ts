import type {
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
import { getGeminiKeysPool } from './geminiKeyPool';
import {
  checkWebGpuCapability,
  generateLocalText,
  getAiEngineMode,
  getCachedLocalModels,
  getCachedLocalModelsSnapshot,
  isLocalModelLoaded,
  resolveEffectiveAiEngine,
} from './localLlmService';
import {
  addDaysToISO,
  computePOStatus,
  diffDaysISO,
  formatISODateVi,
  getVietnamCurrentHour,
  getVietnamCurrentMinuteOfDay,
  getVietnamTodayISO,
  normalizeVietnameseDate,
  parseMoneyNumber,
  reconcilePurchaseOrder,
  sha256HexFromBytes,
  stripPOPrefix,
} from './poDateUtils';

export {
  addDaysToISO,
  computePOStatus,
  diffDaysISO,
  formatISODateVi,
  getVietnamCurrentHour,
  getVietnamCurrentMinuteOfDay,
  getVietnamTodayISO,
  normalizeVietnameseDate,
  parseMoneyNumber,
  reconcilePurchaseOrder,
  sha256HexFromBytes,
  stripPOPrefix,
};

const Y_ROW_TOLERANCE = 4.5;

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
  if (mc) {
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

    if (internalCode && itemName && qtyOrdered > 0) {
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
  }

  // General fallback for standard/Helvetica PDFs (STT, optional SKU, Name, optional UOM, Qty, UnitPrice, LineTotal)
  const simpleRe = /^(?:(\d{1,3})\s+)?(?:([A-Z]{1,6}[-_.]?\d{2,10}|\d{5,14})\s+)?([^\d][^\n]{1,120}?)\s+(?:([A-Za-zÀ-ỹ]{1,12})\s+)?(\d+(?:[.,]\d+)?)\s+(\d[\d.,]*)\s+(\d[\d.,]*)(?:\s*(?:VND|VNĐ|₫|đ))?$/i;
  const ms = simpleRe.exec(clean);
  if (!ms) return null;
  const lineNo = ms[1] ? Number(ms[1]) : 0;
  const internalCode = (ms[2] || '').trim();
  const itemName = (ms[3] || '').trim();
  const uom = (ms[4] || 'Cái').trim();
  const qtyOrdered = parseMoneyNumber(ms[5]);
  const unitPriceBeforeVat = parseMoneyNumber(ms[6]);
  let lineTotalBeforeVat = parseMoneyNumber(ms[7]);
  if (lineTotalBeforeVat === 0 && qtyOrdered > 0 && unitPriceBeforeVat > 0) {
    lineTotalBeforeVat = Math.round(qtyOrdered * unitPriceBeforeVat);
  }
  if (!itemName || qtyOrdered <= 0 || (unitPriceBeforeVat <= 0 && lineTotalBeforeVat <= 0)) return null;

  return {
    lineNo,
    internalCode,
    barcode: '',
    itemName,
    qtyOrdered,
    qtyReceived: null,
    uom,
    unitPriceBeforeVat,
    discountPct: 0,
    unitPriceAfterDiscount: unitPriceBeforeVat,
    vatPct: 0,
    lineTotalBeforeVat,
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

    // Detect table header start (supports SAP Crystal, Vietnamese ERP, and simple Helvetica PO tables)
    if (/(?:Internal\s*Code|Barcode\/PLU|Mặt\s*hàng|Mã\s*hàng|Tên\s*hàng|Tên\s*sản\s*phẩm|Đơn\s*giá.*Thành\s*tiền|SKU.*Qty|Item.*Total)/i.test(line)) {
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
    if (/(?:TỔNG\s*TIỀN\s*HÀNG|TỔNG\s*THANH\s*TOÁN|TỔNG\s*CỘNG(?:\s*THANH\s*TOÁN)?|GRAND\s*TOTAL|TOTAL\s*AMOUNT)/i.test(line)) {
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
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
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
              text: rawItem.str.normalize('NFC'),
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
      'Mô hình AI cục bộ (Qwen/Gemma) xử lý trực tiếp PO dạng văn bản hoặc PDF có lớp chữ. Với ảnh chụp hoặc PDF scan, hãy dùng OCR cục bộ hoặc thêm Google Gemini API Key tại Cài đặt > API Key.'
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

function extractFirstJsonObject(raw: string): string {
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('AI cục bộ không trả về định dạng JSON hợp lệ.');
  }
  return raw.slice(firstBrace, lastBrace + 1);
}

/**
 * Local WebLLM text-based PO JSON extractor (zero API key required).
 * Feeds structured JSON output into Buyo's existing PO normalizer & reconciler.
 */
export async function extractPOFromTextWithLocalLlm(
  rawText: string,
  fileName: string,
  sourceHash: string,
  pageCount = 1,
  startedAt = Date.now(),
  signal?: AbortSignal
): Promise<POParseResult> {
  const clippedText = rawText.trim().slice(0, 12_000);
  if (!clippedText) {
    throw new Error('Không có văn bản PO để AI cục bộ trích xuất.');
  }

  const localRes = await generateLocalText({
    systemPrompt:
      'Bạn là bộ trích xuất Đơn mua hàng (PO) sang JSON thuần. Chỉ trả về một đối tượng JSON hợp lệ duy nhất, không markdown, không giải thích.',
    userPrompt:
      `${GEMINI_PO_PROMPT}\n\n` +
      'Schema JSON bắt buộc: {"poNumber":"","documentDate":"YYYY-MM-DD","deliveryDate":"YYYY-MM-DD","vendorCode":"","vendorName":"","vendorPhone":"","branchCode":"","branchAddress":"","note":"","buyerName":"","subtotalBeforeVat":0,"orderDiscountPct":0,"orderDiscountAmount":0,"subtotalAfterDiscount":0,"vatTotal":0,"grandTotal":0,"items":[{"lineNo":1,"internalCode":"","barcode":"","itemName":"","qtyOrdered":0,"uom":"","unitPriceBeforeVat":0,"discountPct":0,"unitPriceAfterDiscount":0,"vatPct":0,"lineTotalBeforeVat":0,"expiryDate":""}]}\n\n' +
      `Nội dung PO:\n${clippedText}`,
    temperature: 0.0,
    maxTokens: 2048,
    signal,
  });

  const jsonText = extractFirstJsonObject(localRes.text);
  const parsed = JSON.parse(jsonText);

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
    extractionMethod: 'local-llm',
    confidence: 0.88,
    sourceFileName: fileName,
    sourceHash,
    fileMimeType: 'application/pdf',
  };

  const recon = reconcilePurchaseOrder(baseRecord);
  baseRecord.needsReview = recon.needsReview;
  baseRecord.discrepancyNotes = recon.discrepancyNotes;
  baseRecord.confidence = Math.min(0.92, recon.confidence);

  return {
    record: baseRecord,
    rawTextLength: clippedText.length,
    pageCount,
    elapsedMs: Math.max(1, Date.now() - startedAt),
  };
}

/**
 * Unified 3-Tier Hybrid PO File Parser:
 * 1. PDF vector -> pdfjs-dist Y/X coordinate parser (zero-LLM, ~10-30ms)
 * 2. Reconciliation Gate -> verifies ±1 VND math and critical fields
 * 3. Incomplete PDF text -> Local WebLLM (when local/auto+cached) or Gemini Vision fallback
 *    Scanned PDF (no text) or Image (JPG/PNG/WEBP) -> Gemini Vision fallback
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
    if (vectorResult.rawTextLength >= 20 && vectorResult.record.poNumber && !hasCriticalGap) {
      return vectorResult;
    }

    const hasGeminiKey = getGeminiKeysPool().some((k) => k.isActive && k.key?.trim());
    const engineMode = getAiEngineMode();

    // Text-bearing PDF with incomplete Tier-1 parse -> try Local WebLLM if effective engine is local
    if (vectorResult.rawTextLength >= 20 && engineMode !== 'cloud') {
      const webGpu = await checkWebGpuCapability();
      let hasCachedOrLoaded = isLocalModelLoaded() || getCachedLocalModelsSnapshot().length > 0;
      if (!hasCachedOrLoaded && webGpu.supported && engineMode === 'auto') {
        const cached = await getCachedLocalModels();
        hasCachedOrLoaded = cached.length > 0;
      }
      const shouldTryLocal =
        engineMode === 'local'
          ? webGpu.supported
          : resolveEffectiveAiEngine({
              mode: engineMode,
              hasActiveGeminiKey: hasGeminiKey,
              hasWebGpu: webGpu.supported,
              hasCachedOrLoadedLocalModel: hasCachedOrLoaded,
            }) === 'local' && hasCachedOrLoaded;

      if (shouldTryLocal) {
        try {
          onStageChange?.('ai_fallback');
          const fullText = groupTokensIntoRows(tokens)
            .map((r) => r.text)
            .join('\n');
          const localAiResult = await extractPOFromTextWithLocalLlm(
            fullText,
            file.name,
            sourceHash,
            pageCount,
            startedAt
          );
          if (
            localAiResult.record.grandTotal > vectorResult.record.grandTotal ||
            localAiResult.record.items.length > vectorResult.record.items.length
          ) {
            return localAiResult;
          }
        } catch {
          // Keep Tier-1 vector result or continue to cloud fallback if allowed
        }
      }
    }

    // Scanned PDF or incomplete Tier-1 parse -> try Gemini Vision recovery if key exists & not locked to local-only
    if (hasGeminiKey && engineMode !== 'local') {
      try {
        onStageChange?.('ai_fallback');
        const aiResult = await extractPOWithGemini(buffer, 'application/pdf', file.name, sourceHash, startedAt);
        if (
          aiResult.record.grandTotal > vectorResult.record.grandTotal ||
          aiResult.record.items.length > vectorResult.record.items.length ||
          vectorResult.rawTextLength < 20
        ) {
          return aiResult;
        }
      } catch {
        // Keep Tier-1 vector result if Gemini Vision is unavailable
        if (vectorResult.rawTextLength >= 20) return vectorResult;
      }
    }

    if (vectorResult.rawTextLength >= 20 && (vectorResult.record.poNumber || vectorResult.record.items.length > 0)) {
      return vectorResult;
    }

    vectorResult.record.needsReview = true;
    vectorResult.record.discrepancyNotes = [
      ...vectorResult.record.discrepancyNotes,
      'PDF dạng ảnh scan không có lớp chữ. Mô hình AI cục bộ chỉ xử lý PO dạng văn bản hoặc PDF có lớp chữ; hãy dùng OCR cục bộ hoặc thêm Google Gemini API Key tại Cài đặt > API Key để quét ảnh tự động.',
    ];
    return vectorResult;
  }

  // Image file -> Gemini Vision (local text LLMs do not process raw image scans)
  onStageChange?.('ai_fallback');
  const resolvedMime = mimeType || 'image/jpeg';
  return extractPOWithGemini(buffer, resolvedMime, file.name, sourceHash, startedAt);
}
