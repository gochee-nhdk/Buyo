/**
 * Buyo Excel High-Fidelity Preview Parser
 * Runs in Web Worker (browser) or main thread (Vitest/Node fallback).
 * Supports XLSX, XLSM, XLS, XLSB, and CSV with:
 * - All sheets metadata (zero silent 20-sheet cap)
 * - On-demand per-sheet parsing for fast first paint on 37.1 MB+ workbooks
 * - Full styling (font, fill, borders, alignment, wrap, merged cells, col widths, row heights)
 * - Hidden rows/columns, freeze panes, and cached formula inspection
 * - Explicit truncation metadata (zero silent 300-row drop)
 */

import type {
  ExcelCellData,
  ExcelParsedSheet,
  ExcelSheetMeta,
  PreviewDiagnostic,
} from './types';

export const EXCEL_SHEET_LIMITS = {
  maxRows: 5000,
  maxCols: 120,
  defaultColWidthPx: 100,
  minColWidthPx: 44,
  maxColWidthPx: 420,
  defaultRowHeightPx: 26,
  rowHeaderWidthPx: 46,
} as const;

/** Computes horizontal scrollLeft to bring targetCol into view accounting for row header and zoom. */
export function computeExcelScrollLeft(
  visibleColIndices: number[],
  colWidths: number[],
  targetCol: number,
  zoom: number,
  viewportWidth = 0
): number {
  let offset = EXCEL_SHEET_LIMITS.rowHeaderWidthPx * zoom;
  for (const col of visibleColIndices) {
    if (col === targetCol) break;
    offset += (colWidths[col] || EXCEL_SHEET_LIMITS.defaultColWidthPx) * zoom;
  }
  const targetWidth = (colWidths[targetCol] || EXCEL_SHEET_LIMITS.defaultColWidthPx) * zoom;
  const leadPad = viewportWidth > 0 ? Math.max(80, (viewportWidth - targetWidth) / 2) : 120;
  return Math.max(0, Math.round(offset - leadPad));
}

// Standard Office 2013+ theme color palette fallback
const EXCEL_THEME_PALETTE: string[] = [
  '#FFFFFF', // 0: lt1
  '#000000', // 1: dk1
  '#E7E6E6', // 2: lt2
  '#44546A', // 3: dk2
  '#4472C4', // 4: accent1
  '#ED7D31', // 5: accent2
  '#A5A5A5', // 6: accent3
  '#FFC000', // 7: accent4
  '#5B9BD5', // 8: accent5
  '#70AD47', // 9: accent6
];

// Standard Excel indexed color table (common subset)
const EXCEL_INDEXED_COLORS: Record<number, string> = {
  0: '#000000',
  1: '#FFFFFF',
  2: '#FF0000',
  3: '#00FF00',
  4: '#0000FF',
  5: '#FFFF00',
  6: '#FF00FF',
  7: '#00FFFF',
  8: '#000000',
  9: '#FFFFFF',
  10: '#FF0000',
  11: '#00FF00',
  12: '#0000FF',
  13: '#FFFF00',
  14: '#FF00FF',
  15: '#00FFFF',
  16: '#800000',
  17: '#008000',
  18: '#000080',
  19: '#808000',
  20: '#800080',
  21: '#008080',
  22: '#C0C0C0',
  23: '#808080',
  40: '#00CCFF',
  41: '#CCFFFF',
  42: '#CCFFCC',
  43: '#FFFF99',
  44: '#99CCFF',
  45: '#FF99CC',
  46: '#CC99FF',
  47: '#FFCC99',
  48: '#3366FF',
  49: '#33CCCC',
  50: '#99CC00',
  51: '#FFCC00',
  52: '#FF9900',
  53: '#FF6600',
  // Indexed 64 (System Foreground) & 65 (System Background) are omitted because OOXML
  // uses them for automatic/transparent fill defaults, never solid black cell fills.
};

function applyTint(hex: string, tint: number): string {
  if (!tint || Math.abs(tint) < 0.001) return hex;
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const adjust = (c: number) => {
    const val = tint < 0 ? c * (1 + tint) : c + (255 - c) * tint;
    return Math.max(0, Math.min(255, Math.round(val)));
  };
  return (
    '#' +
    [adjust(r), adjust(g), adjust(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function resolveExcelColor(colorObj: any): string | undefined {
  if (!colorObj || typeof colorObj !== 'object') return undefined;
  if (typeof colorObj.rgb === 'string' && colorObj.rgb.length >= 6) {
    const hex = colorObj.rgb.length === 8 ? colorObj.rgb.slice(2) : colorObj.rgb;
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return applyTint(`#${hex}`, Number(colorObj.tint) || 0);
    }
  }
  if (typeof colorObj.theme === 'number') {
    const base = EXCEL_THEME_PALETTE[colorObj.theme];
    if (base) return applyTint(base, Number(colorObj.tint) || 0);
  }
  if (typeof colorObj.indexed === 'number' && EXCEL_INDEXED_COLORS[colorObj.indexed]) {
    return EXCEL_INDEXED_COLORS[colorObj.indexed];
  }
  return undefined;
}

function formatBorderCss(borderSide: any): string | undefined {
  if (!borderSide || !borderSide.style) return undefined;
  const style = String(borderSide.style).toLowerCase();
  const color = resolveExcelColor(borderSide.color) || '#CBD5E1';
  if (style === 'medium' || style === 'thick') return `2px solid ${color}`;
  if (style === 'double') return `3px double ${color}`;
  if (style === 'dashed' || style === 'mediumdashed') return `1px dashed ${color}`;
  if (style === 'dotted' || style === 'hair') return `1px dotted ${color}`;
  return `1px solid ${color}`;
}

export function columnIndexToLabel(colIdx: number): string {
  let label = '';
  let n = colIdx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

function extractFreezePanes(sheet: any): { frozenRows: number; frozenCols: number } {
  const views = sheet?.['!views'];
  if (Array.isArray(views) && views.length > 0) {
    const v0 = views[0];
    if (v0?.state === 'frozen' || v0?.ySplit || v0?.xSplit) {
      return {
        frozenRows: Math.max(0, Math.min(20, Number(v0.ySplit) || 0)),
        frozenCols: Math.max(0, Math.min(10, Number(v0.xSplit) || 0)),
      };
    }
  }
  return { frozenRows: 0, frozenCols: 0 };
}

function extractSheetDimensions(
  XLSX: any,
  sheet: any
): { startRow: number; endRow: number; startCol: number; endCol: number; totalRows: number; totalCols: number } {
  const ref = sheet?.['!ref'];
  if (!ref) {
    return { startRow: 0, endRow: -1, startCol: 0, endCol: -1, totalRows: 0, totalCols: 0 };
  }
  const range = XLSX.utils.decode_range(ref);
  return {
    startRow: range.s.r,
    endRow: range.e.r,
    startCol: range.s.c,
    endCol: range.e.c,
    totalRows: Math.max(0, range.e.r - range.s.r + 1),
    totalCols: Math.max(0, range.e.c - range.s.c + 1),
  };
}

export function extractSheetFromWorkbook(
  XLSX: any,
  workbook: any,
  sheetIndex: number
): ExcelParsedSheet {
  const name = workbook.SheetNames[sheetIndex] || `Sheet ${sheetIndex + 1}`;
  const sheet = workbook.Sheets[name];
  if (!sheet || !sheet['!ref']) {
    return {
      name,
      index: sheetIndex,
      totalRows: 0,
      totalCols: 0,
      renderedRows: 0,
      renderedCols: 0,
      truncatedRows: false,
      truncatedCols: false,
      colWidths: [],
      rowHeights: [],
      hiddenRows: [],
      hiddenCols: [],
      frozenRows: 0,
      frozenCols: 0,
      hasFormulas: false,
      rows: [],
    };
  }

  const dims = extractSheetDimensions(XLSX, sheet);

  // Scan actual populated cell keys once to avoid allocating hundreds of thousands of empty cells
  // when a workbook has an inflated !ref (e.g. A1:CV5000 with mostly blank trailing rows/cols).
  let maxPopulatedRelRow = -1;
  let maxPopulatedRelCol = -1;
  const sheetKeys = Object.keys(sheet);
  for (let i = 0; i < sheetKeys.length; i++) {
    const k = sheetKeys[i];
    if (k.charCodeAt(0) === 33) continue;
    const rawCell = sheet[k];
    if (!rawCell) continue;
    const hasContent =
      Boolean(rawCell.f) ||
      (rawCell.w !== undefined && String(rawCell.w).trim() !== '') ||
      (rawCell.v !== undefined && rawCell.v !== null && String(rawCell.v).trim() !== '');
    if (!hasContent) continue;
    const decoded = XLSX.utils.decode_cell(k);
    const relR = decoded.r - dims.startRow;
    const relC = decoded.c - dims.startCol;
    if (relR >= 0 && relR < EXCEL_SHEET_LIMITS.maxRows && relR > maxPopulatedRelRow) {
      maxPopulatedRelRow = relR;
    }
    if (relC >= 0 && relC < EXCEL_SHEET_LIMITS.maxCols && relC > maxPopulatedRelCol) {
      maxPopulatedRelCol = relC;
    }
  }

  const effectiveRows = maxPopulatedRelRow >= 0 ? Math.min(dims.totalRows, maxPopulatedRelRow + 1) : Math.min(dims.totalRows, 1);
  const effectiveCols = maxPopulatedRelCol >= 0 ? Math.min(dims.totalCols, maxPopulatedRelCol + 1) : Math.min(dims.totalCols, 1);
  const renderedRows = Math.min(effectiveRows, EXCEL_SHEET_LIMITS.maxRows);
  const renderedCols = Math.min(effectiveCols, EXCEL_SHEET_LIMITS.maxCols);
  const truncatedRows = dims.totalRows > EXCEL_SHEET_LIMITS.maxRows;
  const truncatedCols = dims.totalCols > EXCEL_SHEET_LIMITS.maxCols;

  // Build merge lookup map
  const mergeSpanMap = new Map<string, { colSpan: number; rowSpan: number }>();
  const mergedHiddenSet = new Set<string>();
  const merges: any[] = Array.isArray(sheet['!merges']) ? sheet['!merges'] : [];
  for (const m of merges) {
    const rs = m.s.r - dims.startRow;
    const cs = m.s.c - dims.startCol;
    const re = Math.min(m.e.r - dims.startRow, renderedRows - 1);
    const ce = Math.min(m.e.c - dims.startCol, renderedCols - 1);
    if (rs < 0 || cs < 0 || rs >= renderedRows || cs >= renderedCols) continue;
    const rowSpan = Math.max(1, re - rs + 1);
    const colSpan = Math.max(1, ce - cs + 1);
    mergeSpanMap.set(`${rs}:${cs}`, { colSpan, rowSpan });
    for (let r = rs; r <= re; r++) {
      for (let c = cs; c <= ce; c++) {
        if (r === rs && c === cs) continue;
        mergedHiddenSet.add(`${r}:${c}`);
      }
    }
  }

  // Column widths & hidden columns
  const colsMeta: any[] = Array.isArray(sheet['!cols']) ? sheet['!cols'] : [];
  const colWidths: number[] = [];
  const hiddenCols: number[] = [];
  for (let c = 0; c < renderedCols; c++) {
    const colInfo = colsMeta[dims.startCol + c];
    if (colInfo?.hidden) hiddenCols.push(c);
    let px: number = EXCEL_SHEET_LIMITS.defaultColWidthPx;
    if (typeof colInfo?.wpx === 'number' && colInfo.wpx > 0) {
      px = Math.round(colInfo.wpx);
    } else if (typeof colInfo?.wch === 'number' && colInfo.wch > 0) {
      px = Math.round(colInfo.wch * 7.8 + 14);
    }
    colWidths.push(
      Math.max(EXCEL_SHEET_LIMITS.minColWidthPx, Math.min(EXCEL_SHEET_LIMITS.maxColWidthPx, px))
    );
  }

  // Row heights & hidden rows
  const rowsMeta: any[] = Array.isArray(sheet['!rows']) ? sheet['!rows'] : [];
  const rowHeights: number[] = [];
  const hiddenRows: number[] = [];
  for (let r = 0; r < renderedRows; r++) {
    const rowInfo = rowsMeta[dims.startRow + r];
    if (rowInfo?.hidden) hiddenRows.push(r);
    let px: number = EXCEL_SHEET_LIMITS.defaultRowHeightPx;
    if (typeof rowInfo?.hpx === 'number' && rowInfo.hpx > 0) {
      px = Math.round(rowInfo.hpx);
    } else if (typeof rowInfo?.hpt === 'number' && rowInfo.hpt > 0) {
      px = Math.round(rowInfo.hpt * 1.333);
    }
    rowHeights.push(Math.max(20, Math.min(260, px)));
  }

  const { frozenRows, frozenCols } = extractFreezePanes(sheet);
  let hasFormulas = false;
  const rows: ExcelCellData[][] = Array.from({ length: renderedRows });

  // Precompute column letters once instead of calling XLSX.utils.encode_cell in the O(R*C) hot loop
  const colLabels: string[] = Array.from({ length: renderedCols });
  for (let c = 0; c < renderedCols; c++) {
    colLabels[c] = columnIndexToLabel(dims.startCol + c);
  }
  const hasMerges = mergeSpanMap.size > 0 || mergedHiddenSet.size > 0;

  for (let r = 0; r < renderedRows; r++) {
    const rowArr: ExcelCellData[] = Array.from({ length: renderedCols });
    const rowNumStr = String(dims.startRow + r + 1);
    for (let c = 0; c < renderedCols; c++) {
      if (hasMerges) {
        const key = `${r}:${c}`;
        if (mergedHiddenSet.has(key)) {
          rowArr[c] = { v: '', hidden: true };
          continue;
        }
      }

      const cell = sheet[colLabels[c] + rowNumStr];
      const mergeSpan = hasMerges ? mergeSpanMap.get(`${r}:${c}`) : undefined;

      if (!cell) {
        // Leave unmerged empty cells undefined to slash RAM & Worker postMessage clone latency
        if (mergeSpan) {
          rowArr[c] = { v: '', colSpan: mergeSpan.colSpan, rowSpan: mergeSpan.rowSpan };
        }
        continue;
      }

      // The SheetJS parser emits a stub { t: 'z', f, v: 0 } for an OOXML
      // formula whose cached <v> is empty. This is not a calculated zero.
      const missingFormulaCache = typeof cell.f === 'string' && cell.f.length > 0 &&
        (cell.t === 'z' || cell.v === undefined || cell.v === null);
      const formatted = missingFormulaCache ? '-' :
        cell.w !== undefined && cell.w !== null
          ? String(cell.w)
          : cell.v !== undefined && cell.v !== null
            ? String(cell.v)
            : '';

      const cellData: ExcelCellData = { v: formatted };
      if (missingFormulaCache) cellData.formulaCacheMissing = true;

      if (typeof cell.t === 'string') {
        if (cell.t === 's' || cell.t === 'n' || cell.t === 'b' || cell.t === 'd' || cell.t === 'e') {
          cellData.t = cell.t;
        }
      }
      if (typeof cell.f === 'string' && cell.f.length > 0) {
        cellData.f = cell.f;
        cellData.isFormula = true;
        hasFormulas = true;
      }
      if (typeof cell.z === 'string' && cell.z.length > 0) {
        cellData.numFmt = cell.z;
      }
      if (mergeSpan) {
        if (mergeSpan.colSpan > 1) cellData.colSpan = mergeSpan.colSpan;
        if (mergeSpan.rowSpan > 1) cellData.rowSpan = mergeSpan.rowSpan;
      }

      const s = cell.s;
      if (s && typeof s === 'object') {
        if (s.font) {
          if (s.font.bold) cellData.bold = true;
          if (s.font.italic) cellData.italic = true;
          if (s.font.underline) cellData.underline = true;
          if (s.font.strike) cellData.strike = true;
          const fg = resolveExcelColor(s.font.color);
          if (fg) cellData.color = fg;
          if (typeof s.font.sz === 'number' && s.font.sz >= 7 && s.font.sz <= 36) {
            cellData.fontSize = s.font.sz;
          }
        }
        const fillObj = s.fill || (s.patternType || s.fgColor || s.bgColor ? s : null);
        const patternType = typeof fillObj?.patternType === 'string' ? fillObj.patternType.toLowerCase() : '';
        if (fillObj && patternType && patternType !== 'none') {
          // OOXML solid fills store the visible fill color in fgColor; bgColor is only for pattern fills.
          const bg =
            patternType === 'solid'
              ? resolveExcelColor(fillObj.fgColor)
              : resolveExcelColor(fillObj.fgColor) || resolveExcelColor(fillObj.bgColor);
          if (bg && bg.toUpperCase() !== '#FFFFFF') {
            cellData.bgColor = bg;
          }
        }
        if (s.alignment) {
          const h = String(s.alignment.horizontal || '').toLowerCase();
          if (h === 'center' || h === 'centercontinuous') cellData.align = 'center';
          else if (h === 'right') cellData.align = 'right';
          else if (h === 'left') cellData.align = 'left';

          const va = String(s.alignment.vertical || '').toLowerCase();
          if (va === 'top') cellData.vAlign = 'top';
          else if (va === 'bottom') cellData.vAlign = 'bottom';
          else if (va === 'center') cellData.vAlign = 'middle';

          if (s.alignment.wrapText) cellData.wrap = true;
        }
        if (s.border) {
          const bt = formatBorderCss(s.border.top);
          const br = formatBorderCss(s.border.right);
          const bb = formatBorderCss(s.border.bottom);
          const bl = formatBorderCss(s.border.left);
          if (bt) cellData.borderTop = bt;
          if (br) cellData.borderRight = br;
          if (bb) cellData.borderBottom = bb;
          if (bl) cellData.borderLeft = bl;
        }
      }

      // Default right alignment for numbers if alignment wasn't explicitly set
      if (!cellData.align && cellData.t === 'n') {
        cellData.align = 'right';
      }

      rowArr[c] = cellData;
    }
    rows[r] = rowArr;
  }

  return {
    name,
    index: sheetIndex,
    totalRows: dims.totalRows,
    totalCols: dims.totalCols,
    renderedRows,
    renderedCols,
    truncatedRows,
    truncatedCols,
    colWidths,
    rowHeights,
    hiddenRows,
    hiddenCols,
    frozenRows,
    frozenCols,
    hasFormulas,
    rows,
  };
}

export async function parseExcelWorkbookBuffer(
  buffer: ArrayBuffer,
  sheetIndex = 0
): Promise<{
  sheetMetas: ExcelSheetMeta[];
  activeSheet: ExcelParsedSheet;
  diagnostics: PreviewDiagnostic[];
}> {
  const mod: any = await import('xlsx-js-style');
  const XLSX = mod.default || mod;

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
    const dims = extractSheetDimensions(XLSX, sheet);
    const { frozenRows, frozenCols } = extractFreezePanes(sheet);
    const hiddenFlag = sheetVisibility[idx]?.Hidden;
    return {
      name,
      index: idx,
      totalRows: dims.totalRows,
      totalCols: dims.totalCols,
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
        'Bảng tính có công thức: Buyo hiển thị giá trị đã tính sẵn (cached value) lưu trong tệp; ô không có kết quả lưu sẵn hiển thị dấu gạch ngang và không tự tính công thức.',
    });
  }

  return { sheetMetas, activeSheet, diagnostics };
}

/**
 * RFC 4180 compliant CSV parser with UTF-8 BOM & Vietnamese support.
 */
export function parseCsvBuffer(buffer: ArrayBuffer, filename: string): {
  sheetMetas: ExcelSheetMeta[];
  activeSheet: ExcelParsedSheet;
  diagnostics: PreviewDiagnostic[];
} {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = decoder.decode(new Uint8Array(buffer));
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  const separator = /\.tsv$/i.test(filename) ? '\t' : ',';
  const parsedRows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === separator) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      parsedRows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    parsedRows.push(row);
  }

  const totalRows = parsedRows.length;
  let totalCols = 0;
  for (const r of parsedRows) {
    if (r.length > totalCols) totalCols = r.length;
  }

  const renderedRows = Math.min(totalRows, EXCEL_SHEET_LIMITS.maxRows);
  const renderedCols = Math.min(totalCols, EXCEL_SHEET_LIMITS.maxCols);

  const rows: ExcelCellData[][] = [];
  for (let r = 0; r < renderedRows; r++) {
    const src = parsedRows[r];
    const rowArr: ExcelCellData[] = [];
    for (let c = 0; c < renderedCols; c++) {
      const val = src[c] ?? '';
      const isNum = val !== '' && !Number.isNaN(Number(val.replace(/,/g, '')));
      rowArr.push({
        v: val,
        bold: r === 0,
        bgColor: r === 0 ? '#F1F5F9' : undefined,
        align: isNum && r > 0 ? 'right' : 'left',
        t: isNum && r > 0 ? 'n' : 's',
      });
    }
    rows.push(rowArr);
  }

  const sheetName = filename.replace(/\.(?:csv|tsv)$/i, '') || 'CSV';
  const activeSheet: ExcelParsedSheet = {
    name: sheetName,
    index: 0,
    totalRows,
    totalCols,
    renderedRows,
    renderedCols,
    truncatedRows: totalRows > renderedRows,
    truncatedCols: totalCols > renderedCols,
    colWidths: Array.from({ length: renderedCols }, () => 130),
    rowHeights: Array.from({ length: renderedRows }, () => EXCEL_SHEET_LIMITS.defaultRowHeightPx),
    hiddenRows: [],
    hiddenCols: [],
    frozenRows: renderedRows > 1 ? 1 : 0,
    frozenCols: 0,
    hasFormulas: false,
    rows,
  };

  const sheetMetas: ExcelSheetMeta[] = [
    {
      name: sheetName,
      index: 0,
      totalRows,
      totalCols,
      frozenRows: activeSheet.frozenRows,
      frozenCols: 0,
      hasFormulas: false,
    },
  ];

  const diagnostics: PreviewDiagnostic[] = [];
  if (activeSheet.truncatedRows || activeSheet.truncatedCols) {
    diagnostics.push({
      code: 'CSV_TRUNCATED',
      severity: 'info',
      message: `Đang hiển thị ${renderedRows.toLocaleString('vi-VN')}/${totalRows.toLocaleString('vi-VN')} dòng CSV.`,
    });
  }

  return { sheetMetas, activeSheet, diagnostics };
}
