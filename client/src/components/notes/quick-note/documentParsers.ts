export interface ExcelCellBorders {
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
}

export interface ExcelCellPreview {
  text: string;
  bgColor?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  vAlign?: 'top' | 'middle' | 'bottom';
  wrapText?: boolean;
  borders?: ExcelCellBorders;
  rowSpan?: number;
  colSpan?: number;
  hidden?: boolean;
}

export interface ExcelSheetPreview {
  name: string;
  rows: any[][];
  cells?: ExcelCellPreview[][];
  colWidths?: number[];
  rowHeights?: (number | undefined)[];
  totalRows: number;
  totalCols: number;
}

export interface DocxRun {
  text?: string;
  br?: boolean;
  tab?: boolean;
  imageUrl?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  highlight?: string;
  fontSize?: number;
  fontFamily?: string;
}

export interface DocxTableCell {
  blocks: DocxBlock[];
  colSpan: number;
  rowSpan: number;
  hidden?: boolean;
  bgColor?: string;
  vAlign?: 'top' | 'middle' | 'bottom';
  widthPercent?: number;
  borderTop?: string;
  borderRight?: string;
  borderBottom?: string;
  borderLeft?: string;
}

export interface DocxBlock {
  type: 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'table' | 'pagebreak';
  text?: string;
  runs?: DocxRun[];
  align?: 'left' | 'center' | 'right' | 'justify';
  bold?: boolean;
  spaceBefore?: number;
  spaceAfter?: number;
  indentLeft?: number;
  firstLineIndent?: number;
  lineHeight?: number;
  /** Legacy plain string matrix fallback */
  tableRows?: string[][];
  /** Rich structured table rows with colspan/rowspan/borders/shading */
  richTableRows?: DocxTableCell[][];
  tableHasBorders?: boolean;
  tableColWidths?: number[];
}

export interface PptxSlide {
  slideNum: number;
  texts: string[];
}

export const getBytesFromUrl = async (url: string): Promise<Uint8Array> => {
  if (url.startsWith('blob:') || url.startsWith('http:') || url.startsWith('https:')) {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }
  const parts = url.split(',');
  const base64 = parts[1] || parts[0];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

export const decodeDataUrlText = async (dataUrl: string): Promise<string> => {
  try {
    if (dataUrl.startsWith('blob:') || dataUrl.startsWith('http:') || dataUrl.startsWith('https:')) {
      const res = await fetch(dataUrl);
      return await res.text();
    }
    const base64 = dataUrl.split(',')[1];
    if (!base64) return '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoder = new TextDecoder('utf-8');
    return decoder.decode(bytes);
  } catch {
    return 'Không thể giải mã văn bản.';
  }
};

export const dataUrlToBlob = async (url: string): Promise<Blob> => {
  if (url.startsWith('blob:')) {
    const res = await fetch(url);
    return await res.blob();
  }
  const parts = url.split(',');
  const mime = parts[0]?.match(/:(.*?);/)?.[1] || 'application/octet-stream';
  const base64 = parts[1] || parts[0];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
};

const MAX_ZIP_ENTRIES = 512;
const MAX_SINGLE_ENTRY_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_INFLATED_BYTES = 30 * 1024 * 1024;
const MAX_EXCEL_PREVIEW_BYTES = 25 * 1024 * 1024;
const MAX_EXCEL_SHEETS = 20;
const DANGEROUS_PROP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Reliable ZIP entry reader using Central Directory (handles data descriptors
 * with compSize=0 in local headers produced by Microsoft Word / PowerPoint).
 * Enforces entry count and streaming inflated byte caps to prevent ZIP bomb OOM.
 */
async function unzipEntries(
  buf: Uint8Array,
  predicate: (name: string) => boolean
): Promise<Map<string, Uint8Array>> {
  const result = new Map<string, Uint8Array>();
  const view = new DataView(buf.buffer as ArrayBuffer, buf.byteOffset, buf.byteLength);
  const decoder = new TextDecoder('utf-8');
  let totalInflatedBytes = 0;

  const inflateEntry = async (
    compMethod: number,
    compData: Uint8Array,
    remainingBudget: number
  ): Promise<Uint8Array | null> => {
    const maxAllowed = Math.min(MAX_SINGLE_ENTRY_BYTES, remainingBudget);
    if (maxAllowed <= 0) return null;

    if (compMethod === 0) {
      return compData.byteLength <= maxAllowed ? compData : null;
    }
    if (compMethod === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const writePromise = writer
        .write(compData as BufferSource)
        .then(() => writer.close())
        .catch(() => {});

      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          total += value.byteLength;
          if (total > maxAllowed) {
            await reader.cancel().catch(() => {});
            await writer.abort().catch(() => {});
            return null;
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
        await writePromise;
      }

      const merged = new Uint8Array(total);
      let chunkOffset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, chunkOffset);
        chunkOffset += chunk.byteLength;
      }
      return merged;
    }
    return null;
  };

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.byteLength - 65558);
  for (let i = buf.byteLength - 22; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const cdCount = Math.min(view.getUint16(eocdOffset + 10, true), MAX_ZIP_ENTRIES);
    let cdOffset = view.getUint32(eocdOffset + 16, true);

    for (let i = 0; i < cdCount && cdOffset + 46 <= buf.byteLength; i++) {
      if (totalInflatedBytes >= MAX_TOTAL_INFLATED_BYTES) break;
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
      const compMethod = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const uncompSize = view.getUint32(cdOffset + 24, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localHeaderOffset = view.getUint32(cdOffset + 42, true);
      const name = decoder.decode(buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen));

      const remaining = MAX_TOTAL_INFLATED_BYTES - totalInflatedBytes;
      if (
        predicate(name) &&
        uncompSize <= MAX_SINGLE_ENTRY_BYTES &&
        uncompSize <= remaining &&
        localHeaderOffset + 30 <= buf.byteLength
      ) {
        const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        if (dataStart + compSize <= buf.byteLength) {
          const compData = buf.subarray(dataStart, dataStart + compSize);
          const inflated = await inflateEntry(compMethod, compData, remaining);
          if (inflated) {
            totalInflatedBytes += inflated.byteLength;
            result.set(name, inflated);
          }
        }
      }

      cdOffset += 46 + nameLen + extraLen + commentLen;
    }
    return result;
  }

  // Fallback linear scan of local file headers
  let offset = 0;
  let scannedEntries = 0;
  while (offset + 30 < buf.byteLength && scannedEntries < MAX_ZIP_ENTRIES) {
    if (totalInflatedBytes >= MAX_TOTAL_INFLATED_BYTES) break;
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    scannedEntries += 1;
    const compMethod = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const uncompSize = view.getUint32(offset + 22, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(buf.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    if (dataStart + compSize > buf.byteLength) break;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    const remaining = MAX_TOTAL_INFLATED_BYTES - totalInflatedBytes;
    if (predicate(name) && compSize > 0 && uncompSize <= MAX_SINGLE_ENTRY_BYTES) {
      const inflated = await inflateEntry(compMethod, compData, remaining);
      if (inflated) {
        totalInflatedBytes += inflated.byteLength;
        result.set(name, inflated);
      }
    }
    offset = dataStart + compSize;
  }
  return result;
}

const normalizeHexColor = (rgb?: string | null): string | undefined => {
  if (!rgb) return undefined;
  let clean = rgb.trim().replace(/^#/, '');
  if (clean.length === 8) clean = clean.slice(2); // Strip ARGB alpha
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return undefined;
  return `#${clean.toLowerCase()}`;
};

const extractExcelBorderColor = (edge: any): string | undefined => {
  if (!edge || !edge.style) return undefined;
  const col = normalizeHexColor(edge.color?.rgb);
  const weight =
    edge.style === 'thick' || edge.style === 'medium'
      ? '2px'
      : edge.style === 'double'
      ? '3px double'
      : '1px';
  const styleWord =
    edge.style === 'dashed' || edge.style === 'mediumDashed'
      ? 'dashed'
      : edge.style === 'dotted' || edge.style === 'hair'
      ? 'dotted'
      : edge.style === 'double'
      ? ''
      : 'solid';
  return `${weight} ${styleWord} ${col || '#c6cbd1'}`.trim();
};

export const parseExcelFromDataUrl = async (
  dataUrl: string
): Promise<{ sheets: ExcelSheetPreview[]; activeSheetIndex: number } | null> => {
  try {
    const bytes = await getBytesFromUrl(dataUrl);
    if (bytes.byteLength > MAX_EXCEL_PREVIEW_BYTES) {
      return null;
    }
    const XLSX = await import('xlsx-js-style');
    const workbook = XLSX.read(bytes, {
      type: 'array',
      cellStyles: true,
      cellDates: true,
      cellNF: true,
      cellText: true,
    });

    const MAX_ROWS = 300;
    const MAX_COLS = 60;

    const safeSheetNames = (workbook.SheetNames || [])
      .filter(
        (name) =>
          typeof name === 'string' &&
          !DANGEROUS_PROP_KEYS.has(name) &&
          Object.prototype.hasOwnProperty.call(workbook.Sheets || {}, name)
      )
      .slice(0, MAX_EXCEL_SHEETS);

    const sheets: ExcelSheetPreview[] = safeSheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      const ref = sheet['!ref'];
      const range = ref ? XLSX.utils.decode_range(ref) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
      const totalRows = Math.max(0, range.e.r - range.s.r + 1);
      const totalCols = Math.max(0, range.e.c - range.s.c + 1);
      const rowLimit = Math.min(totalRows, MAX_ROWS);
      const colLimit = Math.min(totalCols, MAX_COLS);

      // Column widths in px
      const colMeta: any[] = sheet['!cols'] || [];
      const colWidths: number[] = [];
      for (let c = 0; c < colLimit; c++) {
        const meta = colMeta[range.s.c + c];
        let w = 112;
        if (meta?.wpx) w = Number(meta.wpx);
        else if (meta?.wch) w = Math.round(Number(meta.wch) * 7.6 + 14);
        colWidths.push(Math.max(46, Math.min(440, w)));
      }

      // Row heights in px
      const rowMeta: any[] = sheet['!rows'] || [];
      const rowHeights: (number | undefined)[] = [];
      for (let r = 0; r < rowLimit; r++) {
        const meta = rowMeta[range.s.r + r];
        if (meta?.hpx) rowHeights.push(Math.max(22, Number(meta.hpx)));
        else if (meta?.hpt) rowHeights.push(Math.max(22, Math.round(Number(meta.hpt) * 1.333)));
        else rowHeights.push(undefined);
      }

      // Merged cell spans
      const merges: any[] = sheet['!merges'] || [];
      const spanMap = new Map<string, { rowSpan: number; colSpan: number }>();
      const hiddenSet = new Set<string>();
      for (const m of merges) {
        const sr = m.s.r - range.s.r;
        const sc = m.s.c - range.s.c;
        const er = Math.min(m.e.r - range.s.r, rowLimit - 1);
        const ec = Math.min(m.e.c - range.s.c, colLimit - 1);
        if (sr < 0 || sc < 0 || sr >= rowLimit || sc >= colLimit) continue;
        spanMap.set(`${sr}:${sc}`, { rowSpan: er - sr + 1, colSpan: ec - sc + 1 });
        for (let r = sr; r <= er; r++) {
          for (let c = sc; c <= ec; c++) {
            if (r !== sr || c !== sc) hiddenSet.add(`${r}:${c}`);
          }
        }
      }

      const rawRows: any[][] = [];
      const cells: ExcelCellPreview[][] = [];

      for (let r = 0; r < rowLimit; r++) {
        const rowArr: any[] = [];
        const cellRow: ExcelCellPreview[] = [];
        for (let c = 0; c < colLimit; c++) {
          const key = `${r}:${c}`;
          const addr = XLSX.utils.encode_cell({ r: range.s.r + r, c: range.s.c + c });
          const cellObj: any =
            !DANGEROUS_PROP_KEYS.has(addr) && Object.prototype.hasOwnProperty.call(sheet, addr)
              ? sheet[addr]
              : undefined;
          const formatted =
            cellObj?.w != null
              ? String(cellObj.w)
              : cellObj?.v != null
              ? cellObj.v instanceof Date
                ? cellObj.v.toLocaleDateString('vi-VN')
                : String(cellObj.v)
              : '';
          rowArr.push(formatted);

          const style = cellObj?.s || {};
          const fill = style.fill || style.fgColor ? style.fill : null;
          let bgColor: string | undefined;
          if (fill?.patternType !== 'none' && fill?.fgColor?.rgb) {
            const hex = normalizeHexColor(fill.fgColor.rgb);
            if (hex && hex !== '#ffffff') bgColor = hex;
          }

          const font = style.font || {};
          const color = normalizeHexColor(font.color?.rgb);
          const alignment = style.alignment || {};
          const rawH = String(alignment.horizontal || '').toLowerCase();
          const align: 'left' | 'center' | 'right' | undefined =
            rawH === 'center' || rawH === 'centercontinuous'
              ? 'center'
              : rawH === 'right'
              ? 'right'
              : rawH === 'left'
              ? 'left'
              : cellObj?.t === 'n' && !rawH
              ? 'right'
              : undefined;
          const rawV = String(alignment.vertical || '').toLowerCase();
          const vAlign: 'top' | 'middle' | 'bottom' | undefined =
            rawV === 'top' ? 'top' : rawV === 'bottom' ? 'bottom' : rawV === 'center' ? 'middle' : undefined;

          const border = style.border || {};
          const borders: ExcelCellBorders = {
            top: extractExcelBorderColor(border.top),
            right: extractExcelBorderColor(border.right),
            bottom: extractExcelBorderColor(border.bottom),
            left: extractExcelBorderColor(border.left),
          };
          const hasBorders = Boolean(borders.top || borders.right || borders.bottom || borders.left);
          const span = spanMap.get(key);

          cellRow.push({
            text: formatted,
            bgColor,
            color: color && color !== '#000000' ? color : undefined,
            bold: Boolean(font.bold),
            italic: Boolean(font.italic),
            underline: Boolean(font.underline),
            fontSize: font.sz ? Math.max(10, Math.min(24, Number(font.sz))) : undefined,
            align,
            vAlign,
            wrapText: Boolean(alignment.wrapText),
            borders: hasBorders ? borders : undefined,
            rowSpan: span?.rowSpan,
            colSpan: span?.colSpan,
            hidden: hiddenSet.has(key),
          });
        }
        rawRows.push(rowArr);
        cells.push(cellRow);
      }

      return {
        name,
        rows: rawRows,
        cells,
        colWidths,
        rowHeights,
        totalRows,
        totalCols,
      };
    });

    return { sheets, activeSheetIndex: 0 };
  } catch (err) {
    console.error('Lỗi khi đọc bảng tính Excel:', err);
    return null;
  }
};

const bytesToDataUrl = (bytes: Uint8Array, mime: string): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
};

const getImageMime = (path: string): string | null => {
  const lower = path.toLowerCase();
  // Exclude SVG to prevent active script payloads in embedded document media
  if (lower.endsWith('.svg') || lower.endsWith('.svgz')) return null;
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
};

const isWordFlagOn = (el: Element | undefined | null): boolean => {
  if (!el) return false;
  const val = el.getAttribute('w:val');
  if (!val) return true;
  const lower = val.toLowerCase();
  return lower !== '0' && lower !== 'false' && lower !== 'none';
};

const HIGHLIGHT_COLOR_MAP: Record<string, string> = {
  yellow: '#fef08a',
  green: '#bbf7d0',
  cyan: '#a5f3fc',
  magenta: '#f5d0fe',
  blue: '#bfdbfe',
  red: '#fecaca',
  darkBlue: '#dbeafe',
  darkCyan: '#cffafe',
  darkGreen: '#dcfce7',
  darkMagenta: '#fae8ff',
  darkRed: '#fee2e2',
  darkYellow: '#fef9c3',
  lightGray: '#e5e7eb',
};

const parseWordBorder = (el: Element | undefined | null): string | undefined => {
  if (!el) return undefined;
  const val = (el.getAttribute('w:val') || '').toLowerCase();
  if (!val) return undefined;
  if (val === 'none' || val === 'nil') return 'none';
  const sz = parseInt(el.getAttribute('w:sz') || '4', 10);
  const px = Math.max(1, Math.min(3, Math.round(sz / 6)));
  const color = normalizeHexColor(el.getAttribute('w:color')) || '#1d1d1f';
  const style = val === 'dashed' ? 'dashed' : val === 'dotted' ? 'dotted' : val === 'double' ? 'double' : 'solid';
  return `${px}px ${style} ${color}`;
};

interface WordStyleInfo {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontSize?: number;
  fontFamily?: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  basedOn?: string;
  name?: string;
}

const parseWordStylesMap = (stylesBytes?: Uint8Array): Map<string, WordStyleInfo> => {
  const map = new Map<string, WordStyleInfo>();
  if (!stylesBytes) return map;
  try {
    const parser = new DOMParser();
    const xml = parser.parseFromString(new TextDecoder('utf-8').decode(stylesBytes), 'application/xml');
    const styleEls = Array.from(xml.getElementsByTagName('w:style'));
    for (const sEl of styleEls) {
      const id = sEl.getAttribute('w:styleId') || '';
      if (!id) continue;
      const name = sEl.getElementsByTagName('w:name')[0]?.getAttribute('w:val') || undefined;
      const basedOn = sEl.getElementsByTagName('w:basedOn')[0]?.getAttribute('w:val') || undefined;
      const pPr = Array.from(sEl.children).find((c) => c.nodeName === 'w:pPr');
      const rPr = Array.from(sEl.children).find((c) => c.nodeName === 'w:rPr');

      const jcVal = pPr?.getElementsByTagName('w:jc')[0]?.getAttribute('w:val') || '';
      const align: WordStyleInfo['align'] =
        jcVal === 'center'
          ? 'center'
          : jcVal === 'right'
          ? 'right'
          : jcVal === 'both' || jcVal === 'distribute'
          ? 'justify'
          : jcVal === 'left'
          ? 'left'
          : undefined;

      const boldEl = rPr?.getElementsByTagName('w:b')[0];
      const italicEl = rPr?.getElementsByTagName('w:i')[0];
      const uEl = rPr?.getElementsByTagName('w:u')[0];
      const rawColor = rPr?.getElementsByTagName('w:color')[0]?.getAttribute('w:val');
      const szVal = parseInt(rPr?.getElementsByTagName('w:sz')[0]?.getAttribute('w:val') || '', 10);
      const rFonts = rPr?.getElementsByTagName('w:rFonts')[0];

      map.set(id, {
        name,
        basedOn,
        align,
        bold: boldEl ? isWordFlagOn(boldEl) : undefined,
        italic: italicEl ? isWordFlagOn(italicEl) : undefined,
        underline: uEl ? (uEl.getAttribute('w:val') || 'single') !== 'none' : undefined,
        color: rawColor && rawColor !== 'auto' ? normalizeHexColor(rawColor) : undefined,
        fontSize: Number.isFinite(szVal) && szVal > 0 ? Math.round((szVal / 2) * (96 / 72)) : undefined,
        fontFamily: rFonts?.getAttribute('w:ascii') || rFonts?.getAttribute('w:hAnsi') || undefined,
      });
    }
  } catch {
    // Non-blocking styles fallback
  }
  return map;
};

const resolveWordStyle = (styleId: string, stylesMap: Map<string, WordStyleInfo>): WordStyleInfo => {
  const chain: WordStyleInfo[] = [];
  const visited = new Set<string>();
  let curr: string | undefined = styleId;
  while (curr && !visited.has(curr)) {
    visited.add(curr);
    const info = stylesMap.get(curr);
    if (!info) break;
    chain.unshift(info);
    curr = info.basedOn;
  }
  const merged: WordStyleInfo = {};
  for (const item of chain) {
    if (item.name !== undefined) merged.name = item.name;
    if (item.align !== undefined) merged.align = item.align;
    if (item.bold !== undefined) merged.bold = item.bold;
    if (item.italic !== undefined) merged.italic = item.italic;
    if (item.underline !== undefined) merged.underline = item.underline;
    if (item.color !== undefined) merged.color = item.color;
    if (item.fontSize !== undefined) merged.fontSize = item.fontSize;
    if (item.fontFamily !== undefined) merged.fontFamily = item.fontFamily;
  }
  return merged;
};

const parseParagraphRuns = (
  pEl: Element,
  relImageMap: Map<string, string>,
  inheritedStyle?: WordStyleInfo
): { runs: DocxRun[]; text: string } => {
  const runs: DocxRun[] = [];
  let plain = '';

  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const name = child.nodeName;
      if (name === 'w:hyperlink' || name === 'w:ins' || name === 'w:smartTag' || name === 'w:sdt' || name === 'w:sdtContent') {
        walk(child);
        continue;
      }
      if (name !== 'w:r') continue;

      const rPr = child.getElementsByTagName('w:rPr')[0];
      const bEl = rPr?.getElementsByTagName('w:b')[0];
      const iEl = rPr?.getElementsByTagName('w:i')[0];
      const uEl = rPr?.getElementsByTagName('w:u')[0];
      const bold = bEl ? isWordFlagOn(bEl) : Boolean(inheritedStyle?.bold);
      const italic = iEl ? isWordFlagOn(iEl) : Boolean(inheritedStyle?.italic);
      const underline = uEl ? (uEl.getAttribute('w:val') || 'single') !== 'none' : Boolean(inheritedStyle?.underline);
      const strike = isWordFlagOn(rPr?.getElementsByTagName('w:strike')[0]);
      const rawColor = rPr?.getElementsByTagName('w:color')[0]?.getAttribute('w:val');
      const color =
        rawColor && rawColor !== 'auto'
          ? normalizeHexColor(rawColor)
          : rawColor === 'auto'
          ? undefined
          : inheritedStyle?.color;
      const hlVal = rPr?.getElementsByTagName('w:highlight')[0]?.getAttribute('w:val') || '';
      const highlight = HIGHLIGHT_COLOR_MAP[hlVal];
      const szVal = parseInt(rPr?.getElementsByTagName('w:sz')[0]?.getAttribute('w:val') || '', 10);
      const fontSize =
        Number.isFinite(szVal) && szVal > 0
          ? Math.round((szVal / 2) * (96 / 72))
          : inheritedStyle?.fontSize;
      const rFonts = rPr?.getElementsByTagName('w:rFonts')[0];
      const fontFamily =
        rFonts?.getAttribute('w:ascii') || rFonts?.getAttribute('w:hAnsi') || inheritedStyle?.fontFamily || undefined;

      for (const rc of Array.from(child.children)) {
        if (rc.nodeName === 'w:t') {
          const t = rc.textContent || '';
          if (t) {
            runs.push({ text: t, bold, italic, underline, strike, color, highlight, fontSize, fontFamily });
            plain += t;
          }
        } else if (rc.nodeName === 'w:tab') {
          runs.push({ tab: true });
          plain += '\t';
        } else if (rc.nodeName === 'w:br') {
          runs.push({ br: true });
          plain += '\n';
        } else if (rc.nodeName === 'w:drawing' || rc.nodeName === 'w:pict') {
          const blip = rc.getElementsByTagName('a:blip')[0];
          const vmlImg = rc.getElementsByTagName('v:imagedata')[0];
          const embedId = blip?.getAttribute('r:embed') || vmlImg?.getAttribute('r:id');
          if (embedId && relImageMap.has(embedId)) {
            runs.push({ imageUrl: relImageMap.get(embedId) });
          }
        }
      }
    }
  };

  walk(pEl);
  return { runs, text: plain };
};

const parseWordParagraph = (
  child: Element,
  relImageMap: Map<string, string>,
  stylesMap: Map<string, WordStyleInfo>
): DocxBlock | null => {
  const pPr = Array.from(child.children).find((c) => c.nodeName === 'w:pPr');
  const pStyle = pPr?.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') || '';
  const resolvedStyle = pStyle ? resolveWordStyle(pStyle, stylesMap) : undefined;

  const { runs, text: fullText } = parseParagraphRuns(child, relImageMap, resolvedStyle);
  const hasImage = runs.some((r) => Boolean(r.imageUrl));
  if (!fullText.trim() && !hasImage) return null;

  const jcEl = pPr?.getElementsByTagName('w:jc')[0];
  const jcVal = jcEl?.getAttribute('w:val') || '';
  let align: 'left' | 'center' | 'right' | 'justify' = resolvedStyle?.align || 'left';
  if (jcVal === 'center') align = 'center';
  else if (jcVal === 'right') align = 'right';
  else if (jcVal === 'both' || jcVal === 'distribute') align = 'justify';
  else if (jcVal === 'left') align = 'left';

  const spacing = pPr?.getElementsByTagName('w:spacing')[0];
  const beforeTwip = parseInt(spacing?.getAttribute('w:before') || '', 10);
  const afterTwip = parseInt(spacing?.getAttribute('w:after') || '', 10);
  const lineTwip = parseInt(spacing?.getAttribute('w:line') || '', 10);
  const spaceBefore = Number.isFinite(beforeTwip) ? Math.min(48, Math.round(beforeTwip / 20)) : undefined;
  const spaceAfter = Number.isFinite(afterTwip) ? Math.min(48, Math.round(afterTwip / 20)) : undefined;
  const lineHeight = Number.isFinite(lineTwip) && lineTwip >= 200 ? Number((lineTwip / 240).toFixed(2)) : undefined;

  const ind = pPr?.getElementsByTagName('w:ind')[0];
  const leftTwip = parseInt(ind?.getAttribute('w:left') || '', 10);
  const firstTwip = parseInt(ind?.getAttribute('w:firstLine') || '', 10);
  const indentLeft = Number.isFinite(leftTwip) ? Math.min(120, Math.round(leftTwip / 20)) : undefined;
  const firstLineIndent = Number.isFinite(firstTwip) ? Math.min(60, Math.round(firstTwip / 20)) : undefined;

  const numPr = pPr?.getElementsByTagName('w:numPr')[0];
  const allBold = runs.length > 0 && runs.filter((r) => r.text?.trim()).every((r) => r.bold);

  const lowerStyle = `${pStyle} ${resolvedStyle?.name || ''}`.toLowerCase();
  if (lowerStyle.includes('heading 1') || lowerStyle.includes('heading1') || pStyle === '1' || lowerStyle.includes('title')) {
    return { type: 'h1', text: fullText, runs, align, spaceBefore, spaceAfter, lineHeight };
  }
  if (lowerStyle.includes('heading 2') || lowerStyle.includes('heading2') || pStyle === '2' || lowerStyle.includes('subtitle')) {
    return { type: 'h2', text: fullText, runs, align, spaceBefore, spaceAfter, lineHeight };
  }
  if (lowerStyle.includes('heading 3') || lowerStyle.includes('heading3') || pStyle === '3') {
    return { type: 'h3', text: fullText, runs, align, spaceBefore, spaceAfter, lineHeight };
  }
  if (numPr) {
    return { type: 'li', text: fullText, runs, align, spaceBefore, spaceAfter, indentLeft, lineHeight };
  }
  return {
    type: 'p',
    text: fullText,
    runs,
    align,
    bold: allBold,
    spaceBefore,
    spaceAfter,
    indentLeft,
    firstLineIndent,
    lineHeight,
  };
};

const isVisibleBorder = (border?: string): boolean => Boolean(border && border !== 'none');

const parseWordTable = (
  tblEl: Element,
  relImageMap: Map<string, string>,
  stylesMap: Map<string, WordStyleInfo>
): DocxBlock | null => {
  const tblPr = Array.from(tblEl.children).find((c) => c.nodeName === 'w:tblPr');
  const tblStyleVal = (tblPr?.getElementsByTagName('w:tblStyle')[0]?.getAttribute('w:val') || '').toLowerCase();
  const hasStyledGrid = tblStyleVal.includes('grid') || tblStyleVal.includes('list');
  const tblBordersEl = tblPr?.getElementsByTagName('w:tblBorders')[0];
  const defaultBorderTop = parseWordBorder(tblBordersEl?.getElementsByTagName('w:top')[0]);
  const defaultBorderBottom = parseWordBorder(tblBordersEl?.getElementsByTagName('w:bottom')[0]);
  const defaultBorderLeft = parseWordBorder(tblBordersEl?.getElementsByTagName('w:left')[0]);
  const defaultBorderRight = parseWordBorder(tblBordersEl?.getElementsByTagName('w:right')[0]);
  const defaultInsideH = parseWordBorder(tblBordersEl?.getElementsByTagName('w:insideH')[0]);
  const defaultInsideV = parseWordBorder(tblBordersEl?.getElementsByTagName('w:insideV')[0]);
  const definedDefaultBorders = [
    defaultBorderTop,
    defaultBorderBottom,
    defaultBorderLeft,
    defaultBorderRight,
    defaultInsideH,
    defaultInsideV,
  ].filter((b) => b !== undefined);
  const allDefaultBordersNone =
    definedDefaultBorders.length > 0 && definedDefaultBorders.every((b) => b === 'none');

  const tblGrid = Array.from(tblEl.children).find((c) => c.nodeName === 'w:tblGrid');
  const gridCols = tblGrid ? Array.from(tblGrid.getElementsByTagName('w:gridCol')) : [];
  const rawWidths = gridCols.map((g) => parseInt(g.getAttribute('w:w') || '0', 10));
  const sumWidths = rawWidths.reduce((a, b) => a + b, 0);
  const tableColWidths =
    sumWidths > 0 ? rawWidths.map((w) => Number(((w / sumWidths) * 100).toFixed(2))) : undefined;

  const trList = Array.from(tblEl.children).filter((c) => c.nodeName === 'w:tr');
  const richTableRows: DocxTableCell[][] = [];
  const plainTableRows: string[][] = [];
  let hasAnyVisibleBorder =
    (hasStyledGrid && !allDefaultBordersNone) ||
    isVisibleBorder(defaultBorderTop) ||
    isVisibleBorder(defaultBorderBottom) ||
    isVisibleBorder(defaultBorderLeft) ||
    isVisibleBorder(defaultBorderRight) ||
    isVisibleBorder(defaultInsideH) ||
    isVisibleBorder(defaultInsideV);

  // Track active vMerge roots per visual column index
  const activeVMerge = new Map<number, DocxTableCell>();

  for (let r = 0; r < trList.length; r++) {
    const tcList = Array.from(trList[r].children).filter((c) => c.nodeName === 'w:tc');
    const rowCells: DocxTableCell[] = [];
    const plainCells: string[] = [];
    let colIdx = 0;

    for (let c = 0; c < tcList.length; c++) {
      const tc = tcList[c];
      const tcPr = Array.from(tc.children).find((ch) => ch.nodeName === 'w:tcPr');
      const gridSpanVal = parseInt(tcPr?.getElementsByTagName('w:gridSpan')[0]?.getAttribute('w:val') || '1', 10);
      const colSpan = Number.isFinite(gridSpanVal) && gridSpanVal > 1 ? gridSpanVal : 1;

      const vMergeEl = tcPr?.getElementsByTagName('w:vMerge')[0];
      const vMergeVal = vMergeEl ? (vMergeEl.getAttribute('w:val') || 'continue').toLowerCase() : null;

      if (vMergeVal === 'continue' && activeVMerge.has(colIdx)) {
        activeVMerge.get(colIdx)!.rowSpan += 1;
        rowCells.push({ blocks: [], colSpan, rowSpan: 1, hidden: true });
        colIdx += colSpan;
        continue;
      }

      const cellBlocks: DocxBlock[] = [];
      let cellPlain = '';
      for (const ch of Array.from(tc.children)) {
        if (ch.nodeName === 'w:p') {
          const parsed = parseWordParagraph(ch, relImageMap, stylesMap);
          if (parsed) {
            cellBlocks.push(parsed);
            if (parsed.text) cellPlain += (cellPlain ? '\n' : '') + parsed.text;
          }
        } else if (ch.nodeName === 'w:tbl') {
          const nested = parseWordTable(ch, relImageMap, stylesMap);
          if (nested) cellBlocks.push(nested);
        }
      }

      const shdFill = tcPr?.getElementsByTagName('w:shd')[0]?.getAttribute('w:fill');
      const bgColor = shdFill && shdFill !== 'auto' ? normalizeHexColor(shdFill) : undefined;
      const vAlignRaw = (tcPr?.getElementsByTagName('w:vAlign')[0]?.getAttribute('w:val') || '').toLowerCase();
      const vAlign: 'top' | 'middle' | 'bottom' | undefined =
        vAlignRaw === 'center' ? 'middle' : vAlignRaw === 'bottom' ? 'bottom' : vAlignRaw === 'top' ? 'top' : undefined;

      const tcBorders = tcPr?.getElementsByTagName('w:tcBorders')[0];
      const bTop = parseWordBorder(tcBorders?.getElementsByTagName('w:top')[0]) ?? (r === 0 ? defaultBorderTop : defaultInsideH);
      const bBottom = parseWordBorder(tcBorders?.getElementsByTagName('w:bottom')[0]) ?? (r === trList.length - 1 ? defaultBorderBottom : defaultInsideH);
      const bLeft = parseWordBorder(tcBorders?.getElementsByTagName('w:left')[0]) ?? (c === 0 ? defaultBorderLeft : defaultInsideV);
      const bRight = parseWordBorder(tcBorders?.getElementsByTagName('w:right')[0]) ?? (c === tcList.length - 1 ? defaultBorderRight : defaultInsideV);
      if (isVisibleBorder(bTop) || isVisibleBorder(bBottom) || isVisibleBorder(bLeft) || isVisibleBorder(bRight)) {
        hasAnyVisibleBorder = true;
      }

      let widthPercent: number | undefined;
      if (tableColWidths) {
        let sum = 0;
        for (let k = 0; k < colSpan; k++) sum += tableColWidths[colIdx + k] || 0;
        if (sum > 0) widthPercent = sum;
      }

      const cellObj: DocxTableCell = {
        blocks: cellBlocks,
        colSpan,
        rowSpan: 1,
        bgColor: bgColor && bgColor !== '#ffffff' ? bgColor : undefined,
        vAlign,
        widthPercent,
        borderTop: bTop,
        borderRight: bRight,
        borderBottom: bBottom,
        borderLeft: bLeft,
      };

      if (vMergeVal === 'restart') {
        activeVMerge.set(colIdx, cellObj);
      } else {
        activeVMerge.delete(colIdx);
      }

      rowCells.push(cellObj);
      plainCells.push(cellPlain);
      colIdx += colSpan;
    }

    if (rowCells.length > 0) {
      richTableRows.push(rowCells);
      plainTableRows.push(plainCells);
    }
  }

  if (richTableRows.length === 0) return null;

  return {
    type: 'table',
    tableRows: plainTableRows,
    richTableRows,
    tableHasBorders: hasAnyVisibleBorder,
    tableColWidths,
  };
};

export const parseDocxFromDataUrl = async (dataUrl: string): Promise<DocxBlock[] | null> => {
  try {
    const buf = await getBytesFromUrl(dataUrl);
    const entries = await unzipEntries(
      buf,
      (name) =>
        name === 'word/document.xml' ||
        name === 'word/styles.xml' ||
        name === 'word/_rels/document.xml.rels' ||
        name.startsWith('word/media/')
    );

    const docBytes = entries.get('word/document.xml');
    if (!docBytes) return null;

    const decoder = new TextDecoder('utf-8');
    const docXmlText = decoder.decode(docBytes);
    const parser = new DOMParser();

    // Parse word/styles.xml so Heading/Title/custom paragraph styles inherit alignment, bold & font metrics
    const stylesMap = parseWordStylesMap(entries.get('word/styles.xml'));

    // Build image relationship map (rId -> base64 data URL)
    const relImageMap = new Map<string, string>();
    const relBytes = entries.get('word/_rels/document.xml.rels');
    if (relBytes) {
      const relXml = parser.parseFromString(decoder.decode(relBytes), 'application/xml');
      const rels = Array.from(relXml.getElementsByTagName('Relationship'));
      for (const rel of rels) {
        const id = rel.getAttribute('Id') || '';
        const target = (rel.getAttribute('Target') || '').replace(/^\//, '');
        if (!id || !target) continue;
        const zipKey = target.startsWith('word/') ? target : `word/${target}`;
        const mediaBytes = entries.get(zipKey);
        const mime = getImageMime(zipKey);
        if (mediaBytes && mediaBytes.length > 0 && mime) {
          relImageMap.set(id, bytesToDataUrl(mediaBytes, mime));
        }
      }
    }

    const xmlDoc = parser.parseFromString(docXmlText, 'application/xml');
    const body = xmlDoc.getElementsByTagName('w:body')[0];
    if (!body) return null;

    const blocks: DocxBlock[] = [];
    const walkBodyNodes = (container: Element) => {
      for (const child of Array.from(container.children)) {
        if (child.nodeName === 'w:p') {
          const hasPageBreak = Array.from(child.getElementsByTagName('w:br')).some(
            (br) => br.getAttribute('w:type') === 'page'
          );
          const parsed = parseWordParagraph(child, relImageMap, stylesMap);
          if (parsed) blocks.push(parsed);
          if (hasPageBreak) blocks.push({ type: 'pagebreak' });
        } else if (child.nodeName === 'w:tbl') {
          const parsedTbl = parseWordTable(child, relImageMap, stylesMap);
          if (parsedTbl) blocks.push(parsedTbl);
        } else if (child.nodeName === 'w:sdt') {
          // Unwrap Structured Document Tags (e.g. Table of Contents / MỤC LỤC, Cover Page blocks)
          const sdtContent = Array.from(child.children).find((c) => c.nodeName === 'w:sdtContent');
          if (sdtContent) walkBodyNodes(sdtContent);
        } else if (child.nodeName === 'w:sdtContent') {
          walkBodyNodes(child);
        }
      }
    };

    walkBodyNodes(body);
    return blocks.length > 0 ? blocks : null;
  } catch (e) {
    console.error('Lỗi khi đọc file docx:', e);
    return null;
  }
};

export const parsePptxFromDataUrl = async (dataUrl: string): Promise<PptxSlide[] | null> => {
  try {
    const buf = await getBytesFromUrl(dataUrl);
    const entries = await unzipEntries(buf, (name) => /ppt\/slides\/slide\d+\.xml$/.test(name));
    const decoder = new TextDecoder('utf-8');
    const parser = new DOMParser();

    const slideEntries = Array.from(entries.entries())
      .map(([name, bytes]) => {
        const m = name.match(/ppt\/slides\/slide(\d+)\.xml$/);
        return { num: m ? parseInt(m[1], 10) : 0, xmlStr: decoder.decode(bytes) };
      })
      .filter((item) => item.num > 0)
      .sort((a, b) => a.num - b.num);

    const slides: PptxSlide[] = [];
    for (const { num, xmlStr } of slideEntries) {
      const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
      const tNodes = xmlDoc.getElementsByTagName('a:t');
      const texts: string[] = [];
      for (let i = 0; i < tNodes.length; i++) {
        const txt = (tNodes[i].textContent || '').trim();
        if (txt) texts.push(txt);
      }
      if (texts.length > 0) {
        slides.push({ slideNum: num, texts });
      }
    }

    return slides.length > 0 ? slides : null;
  } catch (e) {
    console.error('Lỗi khi đọc file pptx:', e);
    return null;
  }
};
