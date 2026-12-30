/**
 * Buyo Office High-Fidelity Preview Engine: Core Types & Contracts
 * Read-only, Local-First document preview architecture.
 */

export type OfficeFormat =
  | 'docx'
  | 'docm'
  | 'dotx'
  | 'dotm'
  | 'doc'
  | 'rtf'
  | 'xlsx'
  | 'xlsm'
  | 'xls'
  | 'xlsb'
  | 'csv'
  | 'pptx'
  | 'pptm'
  | 'ppsx'
  | 'potx'
  | 'ppt'
  | 'pdf'
  | 'unknown';

export type OfficeDocumentFamily = 'word' | 'excel' | 'powerpoint' | 'pdf' | 'unsupported';

/**
 * Honest fidelity classification (never claims pixel-perfect Microsoft Office equivalence
 * unless rendered by a verified native Microsoft engine).
 */
export type FidelityLevel =
  | 'native_microsoft'
  | 'office_compatible'
  | 'pdf_rendition'
  | 'basic_structural';

export type PreviewErrorCode =
  | 'FILE_TOO_LARGE'
  | 'ENCRYPTED_PASSWORD_PROTECTED'
  | 'CORRUPT_ARCHIVE'
  | 'SECURITY_BLOCKED_ZIP_BOMB'
  | 'SECURITY_BLOCKED_ZIP_SLIP'
  | 'SECURITY_BLOCKED_XXE'
  | 'MAGIC_BYTE_MISMATCH'
  | 'UNSUPPORTED_LEGACY_BINARY'
  | 'UNSUPPORTED_FORMAT'
  | 'ABORTED'
  | 'PARSE_FAILED';

export interface PreviewDiagnostic {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface ZipInspectionStats {
  entryCount: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  maxCompressionRatio: number;
}

export interface SecurityValidationResult {
  ok: boolean;
  detectedKind: 'zip_ooxml' | 'ole2_compound' | 'rtf' | 'csv_text' | 'pdf' | 'unknown';
  hasMacros: boolean;
  isEncrypted: boolean;
  hasExternalLinks: boolean;
  warnings: PreviewDiagnostic[];
  errorCode?: PreviewErrorCode;
  errorMessage?: string;
  zipStats?: ZipInspectionStats;
}

export interface WordPreviewPayload {
  kind: 'word';
  engine: 'docx-preview' | 'ooxml-structural-fallback';
  fidelity: FidelityLevel;
  arrayBuffer: ArrayBuffer;
  hasMacros: boolean;
  fileSizeBytes: number;
  parseTimeMs: number;
  fontNames: string[];
  diagnostics: PreviewDiagnostic[];
}

export interface ExcelCellData {
  v: string;
  f?: string;
  formulaCacheMissing?: boolean;
  t?: 's' | 'n' | 'b' | 'd' | 'e';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  bgColor?: string;
  align?: 'left' | 'center' | 'right';
  vAlign?: 'top' | 'middle' | 'bottom';
  wrap?: boolean;
  fontSize?: number;
  borderTop?: string;
  borderRight?: string;
  borderBottom?: string;
  borderLeft?: string;
  colSpan?: number;
  rowSpan?: number;
  hidden?: boolean;
  isFormula?: boolean;
  numFmt?: string;
}

export interface ExcelSheetMeta {
  name: string;
  index: number;
  totalRows: number;
  totalCols: number;
  hidden?: boolean;
  frozenRows: number;
  frozenCols: number;
  hasFormulas: boolean;
}

export interface ExcelParsedSheet {
  name: string;
  index: number;
  totalRows: number;
  totalCols: number;
  renderedRows: number;
  renderedCols: number;
  truncatedRows: boolean;
  truncatedCols: boolean;
  colWidths: number[];
  rowHeights: number[];
  hiddenRows: number[];
  hiddenCols: number[];
  frozenRows: number;
  frozenCols: number;
  hasFormulas: boolean;
  rows: ExcelCellData[][];
}

export interface ExcelWorkbookPreview {
  kind: 'excel';
  engine: 'xlsx-worker-virtualized' | 'xlsx-main-virtualized' | 'csv-virtualized';
  fidelity: FidelityLevel;
  sheetMetas: ExcelSheetMeta[];
  activeSheetIndex: number;
  loadedSheets: Record<number, ExcelParsedSheet>;
  hasMacros: boolean;
  fileSizeBytes: number;
  parseTimeMs: number;
  diagnostics: PreviewDiagnostic[];
  /**
   * Retained ArrayBuffer for lazy on-demand sheet parsing when switching tabs.
   * Cleared when the preview session closes.
   */
  sourceBuffer?: ArrayBuffer;
  sourceExt?: OfficeFormat;
  /** Content-derived identity of the workbook held by the preview worker. */
  sourceCacheKey?: string;
}

export interface PptxTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontSizePt?: number;
  fontFamily?: string;
}

export interface PptxParagraph {
  runs: PptxTextRun[];
  align?: 'left' | 'center' | 'right' | 'justify';
  bullet?: boolean;
  level?: number;
}

export interface PptxTableCell {
  text: string;
  colSpan?: number;
  rowSpan?: number;
  bgColor?: string;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface PptxSlideElement {
  id: string;
  kind: 'text' | 'shape' | 'image' | 'table';
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  rotDeg?: number;
  zIndex: number;
  fillColor?: string;
  strokeColor?: string;
  strokeWidthPx?: number;
  borderRadiusPx?: number;
  paragraphs?: PptxParagraph[];
  imageUrl?: string;
  imageAlt?: string;
  tableRows?: PptxTableCell[][];
}

export interface PptxSlideCanvas {
  slideNum: number;
  widthPt: number;
  heightPt: number;
  aspectRatio: number;
  backgroundColor?: string;
  backgroundImageUrl?: string;
  elements: PptxSlideElement[];
  notesText?: string;
}

export interface PptxDeckPreview {
  kind: 'powerpoint';
  engine: 'ooxml-slide-canvas';
  fidelity: FidelityLevel;
  slideWidthPt: number;
  slideHeightPt: number;
  aspectRatio: number;
  slides: PptxSlideCanvas[];
  hasMacros: boolean;
  fileSizeBytes: number;
  parseTimeMs: number;
  diagnostics: PreviewDiagnostic[];
  objectUrls: string[];
}

export interface OfficePreviewErrorPayload {
  kind: 'error';
  errorCode: PreviewErrorCode;
  title: string;
  message: string;
  suggestion: string;
  diagnostics: PreviewDiagnostic[];
  canDownloadOriginal: boolean;
}

export type OfficePreviewResult =
  | WordPreviewPayload
  | ExcelWorkbookPreview
  | PptxDeckPreview
  | OfficePreviewErrorPayload;

/**
 * Optional future remote high-fidelity conversion adapter boundary
 * (e.g., self-hosted LibreOffice Headless PDF or licensed ONLYOFFICE/Collabora).
 * Disabled by default to preserve Buyo's Local-First zero-upload guarantee.
 */
export interface RemoteConversionAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly requiresExplicitUserConsent: true;
  convertToPdf(
    blob: Blob,
    filename: string,
    options: { consentGranted: boolean; signal?: AbortSignal }
  ): Promise<{ pdfBlob: Blob; fidelity: 'pdf_rendition' }>;
}

export const FIDELITY_LABELS_VI: Record<
  FidelityLevel,
  { label: string; shortLabel: string; description: string }
> = {
  native_microsoft: {
    label: 'Native Microsoft Preview',
    shortLabel: 'Microsoft Gốc',
    description: 'Hiển thị bởi máy chủ Microsoft Office chính chủ.',
  },
  office_compatible: {
    label: 'Office-Compatible Engine',
    shortLabel: 'Chuẩn Office Cục Bộ',
    description:
      'Hiển thị cục bộ theo cấu trúc OOXML trên trình duyệt (phân trang, định dạng, công thức lưu sẵn). Một số phông chữ hoặc đối tượng nâng cao có thể khác nhẹ so với Microsoft Office desktop.',
  },
  pdf_rendition: {
    label: 'PDF Rendition',
    shortLabel: 'Bản Dựng PDF',
    description: 'Tài liệu được chuyển đổi sang PDF cố định trang để xem chỉ đọc.',
  },
  basic_structural: {
    label: 'Basic Structural Preview',
    shortLabel: 'Xem Cấu Trúc Cơ Bản',
    description:
      'Hiển thị nội dung và bố cục cơ bản cục bộ; nên tải xuống và mở bằng Microsoft Office để xem toàn vẹn.',
  },
};
