/// <reference lib="webworker" />
/**
 * Buyo Excel Preview Web Worker
 * Offloads heavy xlsx-js-style decompression & sheet extraction (including 37.1 MB+ workbooks)
 * from the browser main thread to keep UI interactions responsive.
 * Keeps the most recently parsed workbook hot in worker memory so switching worksheet tabs
 * takes ~10-25ms instead of re-decompressing the entire ZIP/XLSX archive on every click.
 */

import {
  extractSheetFromWorkbook,
  parseCsvBuffer,
} from './excelParser';
import type { ExcelParsedSheet, ExcelSheetMeta, PreviewDiagnostic } from './types';

interface ParseRequestMessage {
  id: number;
  kind: 'parse-excel' | 'parse-csv';
  workbookKey?: string;
  buffer?: ArrayBuffer;
  sheetIndex: number;
  filename: string;
}

interface ParseSuccessMessage {
  id: number;
  ok: true;
  sheetMetas: ExcelSheetMeta[];
  activeSheet: ExcelParsedSheet;
  diagnostics: PreviewDiagnostic[];
}

interface ParseErrorMessage {
  id: number;
  ok: false;
  error: string;
}

// Bounded hot workbook pool. The request always carries validated original
// bytes so a cache miss or eviction never requires a main-thread reparse.
const workbookCache = new Map<string, { workbook: any; metas: ExcelSheetMeta[]; weight: number }>();
const WORKBOOK_CACHE_MAX = 2;
const workerDeviceMemory = (self.navigator as WorkerNavigator & { deviceMemory?: number } | undefined)?.deviceMemory;
const WORKBOOK_CACHE_BUDGET = (workerDeviceMemory && workerDeviceMemory < 4 ? 96 : 192) * 1024 * 1024;
let cachedXlsxMod: any = null;

function rememberWorkbook(key: string, workbook: any, metas: ExcelSheetMeta[], bytes: number) {
  // Approximate object overhead in addition to compressed input. Huge workbooks
  // may exceed the budget once during parsing but are never retained afterward.
  let weight = bytes;
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name] || {};
    for (const address in sheet) {
      if (address.startsWith('!') || !Object.prototype.hasOwnProperty.call(sheet, address)) continue;
      const cell = sheet[address];
      weight += 240 + 2 * (String(cell?.v ?? '').length + String(cell?.f ?? '').length);
      if (weight > WORKBOOK_CACHE_BUDGET) return;
    }
  }
  workbookCache.delete(key);
  workbookCache.set(key, { workbook, metas, weight });
  while (workbookCache.size > WORKBOOK_CACHE_MAX ||
      [...workbookCache.values()].reduce((total, entry) => total + entry.weight, 0) > WORKBOOK_CACHE_BUDGET) {
    workbookCache.delete(workbookCache.keys().next().value!);
  }
}

async function loadXlsxModule(): Promise<any> {
  if (cachedXlsxMod) return cachedXlsxMod;
  const mod: any = await import('xlsx-js-style');
  cachedXlsxMod = mod.default || mod;
  return cachedXlsxMod;
}

function buildSheetDiagnostics(activeSheet: ExcelParsedSheet): PreviewDiagnostic[] {
  const diagnostics: PreviewDiagnostic[] = [];
  if (activeSheet.truncatedRows || activeSheet.truncatedCols) {
    diagnostics.push({
      code: 'EXCEL_SHEET_TRUNCATED',
      severity: 'info',
      message: `Đang hiển thị ${activeSheet.renderedRows.toLocaleString('vi-VN')}/${activeSheet.totalRows.toLocaleString('vi-VN')} dòng và ${activeSheet.renderedCols}/${activeSheet.totalCols} cột để đảm bảo cuộn mượt. Tải xuống để xem toàn bộ trong Microsoft Excel.`,
    });
  }
  if (activeSheet.hasFormulas) {
    diagnostics.push({
      code: 'EXCEL_CACHED_FORMULAS',
      severity: 'info',
      message:
        'Trang tính có chứa công thức Excel. Buyo chỉ hiển thị giá trị tính sẵn; ô chưa có kết quả được đánh dấu bằng dấu gạch ngang.',
    });
  }
  return diagnostics;
}

self.onmessage = async (event: MessageEvent<ParseRequestMessage>) => {
  const { id, kind, workbookKey, buffer, sheetIndex, filename } = event.data;
  try {
    const cached = kind === 'parse-excel' && workbookKey ? workbookCache.get(workbookKey) : undefined;
    if (cached && workbookKey && cachedXlsxMod) {
      workbookCache.delete(workbookKey);
      workbookCache.set(workbookKey, cached);
      const safeIdx = Math.max(0, Math.min(sheetIndex, Math.max(0, cached.metas.length - 1)));
      const activeSheet = extractSheetFromWorkbook(cachedXlsxMod, cached.workbook, safeIdx);
      if (cached.metas[safeIdx]) cached.metas[safeIdx] = { ...cached.metas[safeIdx], hasFormulas: activeSheet.hasFormulas };
      const payload: ParseSuccessMessage = {
        id, ok: true, sheetMetas: cached.metas, activeSheet,
        diagnostics: buildSheetDiagnostics(activeSheet),
      };
      self.postMessage(payload);
      return;
    }

    if (!buffer) {
      throw new Error('Thiếu dữ liệu tệp bảng tính để phân tích.');
    }

    if (kind === 'parse-csv') {
      const result = parseCsvBuffer(buffer, filename);
      const payload: ParseSuccessMessage = {
        id,
        ok: true,
        sheetMetas: result.sheetMetas,
        activeSheet: result.activeSheet,
        diagnostics: result.diagnostics,
      };
      self.postMessage(payload);
      return;
    }

    // Full Excel parse (cold workbook): read once and cache workbook object in worker memory
    const XLSX = await loadXlsxModule();
    const workbook = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellStyles: true,
      cellNF: true,
      cellDates: false,
      cellFormula: true,
    });

    const sheetVisibility: any[] = workbook?.Workbook?.Sheets || [];
    const sheetMetas: ExcelSheetMeta[] = workbook.SheetNames.map((name: string, idx: number) => {
      const sheet = workbook.Sheets[name];
      const ref = sheet?.['!ref'];
      let totalRows = 0;
      let totalCols = 0;
      if (ref) {
        const range = XLSX.utils.decode_range(ref);
        totalRows = Math.max(0, range.e.r - range.s.r + 1);
        totalCols = Math.max(0, range.e.c - range.s.c + 1);
      }
      const views = sheet?.['!views'];
      let frozenRows = 0;
      let frozenCols = 0;
      if (Array.isArray(views) && views.length > 0) {
        const v0 = views[0];
        if (v0?.state === 'frozen' || v0?.ySplit || v0?.xSplit) {
          frozenRows = Math.max(0, Math.min(20, Number(v0.ySplit) || 0));
          frozenCols = Math.max(0, Math.min(10, Number(v0.xSplit) || 0));
        }
      }
      const hiddenFlag = sheetVisibility[idx]?.Hidden;
      return {
        name,
        index: idx,
        totalRows,
        totalCols,
        hidden: hiddenFlag === 1 || hiddenFlag === 2,
        frozenRows,
        frozenCols,
        hasFormulas: false,
      };
    });

    const safeIdx = Math.max(0, Math.min(sheetIndex, Math.max(0, sheetMetas.length - 1)));
    const activeSheet = extractSheetFromWorkbook(XLSX, workbook, safeIdx);
    if (sheetMetas[safeIdx]) {
      sheetMetas[safeIdx].hasFormulas = activeSheet.hasFormulas;
    }

    if (workbookKey) rememberWorkbook(workbookKey, workbook, sheetMetas, buffer.byteLength);

    const payload: ParseSuccessMessage = {
      id,
      ok: true,
      sheetMetas,
      activeSheet,
      diagnostics: buildSheetDiagnostics(activeSheet),
    };
    self.postMessage(payload);
  } catch (err) {
    const payload: ParseErrorMessage = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi phân tích tệp bảng tính',
    };
    self.postMessage(payload);
  }
};
