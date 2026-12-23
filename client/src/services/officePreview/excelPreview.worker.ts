/// <reference lib="webworker" />
/**
 * Buyo Excel Preview Web Worker
 * Offloads heavy xlsx-js-style decompression & sheet extraction (including 37.1 MB+ workbooks)
 * from the browser main thread to keep UI interactions responsive.
 */

import { parseCsvBuffer, parseExcelWorkbookBuffer } from './excelParser';
import type { ExcelParsedSheet, ExcelSheetMeta, PreviewDiagnostic } from './types';

interface ParseRequestMessage {
  id: number;
  kind: 'parse-excel' | 'parse-csv';
  buffer: ArrayBuffer;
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

self.onmessage = async (event: MessageEvent<ParseRequestMessage>) => {
  const { id, kind, buffer, sheetIndex, filename } = event.data;
  try {
    const result =
      kind === 'parse-csv'
        ? parseCsvBuffer(buffer, filename)
        : await parseExcelWorkbookBuffer(buffer, sheetIndex);

    const payload: ParseSuccessMessage = {
      id,
      ok: true,
      sheetMetas: result.sheetMetas,
      activeSheet: result.activeSheet,
      diagnostics: result.diagnostics,
    };
    self.postMessage(payload);
  } catch (err) {
    const payload: ParseErrorMessage = {
      id: id,
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi phân tích tệp bảng tính',
    };
    self.postMessage(payload);
  }
};
