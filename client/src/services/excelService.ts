import XLSX from 'xlsx-js-style';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  QuickNoteItem,
  QuickNoteColor,
  DuplicateStrategy,
  ExcelTargetDataset,
  SheetPreview,
  ImportPreviewResult,
  CompanyProfile,
} from '@/types/workspace';
import {
  idbGetAll,
  idbMutateStoresAtomic,
  withExclusiveStorageLock,
  idbSnapshotAllStores,
  notifyCrossTabStorageChange,
  STORES,
} from './storage/indexedDb';
import { sealSecret } from './localSecretVault';
import { MASKED_ACCOUNT_PASSWORD_PLACEHOLDER, parseImportedAccountPassword } from './accountCredentialSemantics';
import { dataService } from './dataService';
import { noteService } from './noteService';
import { useNoteStore } from '@/stores/note-store';
import { htmlToPlainText } from '@/lib/htmlText';
import { sanitizeUrl } from '@/lib/sanitizeHtml';
import {
  AppleSheetEnhancementOptions,
  enhanceXlsxWithAppleOoxml,
  fetchAppLogoPng,
  triggerXlsxDownload,
} from './xlsxAppleEnhancer';
import {
  decodeCompanyLogoPng,
  getCompanyProfile,
  hasCompanyProfile,
  resolveExcelBranding,
} from './companyProfileService';
import { logRecoveredError } from '@/lib/logger';

const MAX_EXCEL_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety ceiling
const MAX_EXCEL_SHEETS = 25;
const MAX_EXCEL_ROWS_PER_SHEET = 50_000;
const MAX_EXCEL_COLS = 100;
const DANGEROUS_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const DEFAULT_MASK_PASSWORDS = true;
export { MASKED_ACCOUNT_PASSWORD_PLACEHOLDER, parseImportedAccountPassword } from './accountCredentialSemantics';
export const LOCKED_NOTE_MASK_PLACEHOLDER = '[Ghi chú đã khóa bằng mã PIN]';
export const ATTACHMENT_ONLY_NOTE_PLACEHOLDER =
  '[Ghi chú chứa ảnh/tệp đính kèm - dùng tệp .buyobackup để sao lưu đầy đủ]';
const MAX_EXCEL_NOTE_TEXT = 20_000;
const VALID_NOTE_COLORS = new Set<QuickNoteColor>(['none', 'amber', 'blue', 'emerald', 'purple', 'rose']);

const escapeHtmlText = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isProtectedExcelNote = (note: Pick<QuickNoteItem, 'isLocked' | 'password'>): boolean =>
  Boolean(note.isLocked || note.password);

export const formatNotePlainContentForExcel = (
  note: Pick<QuickNoteItem, 'content' | 'images' | 'isLocked' | 'password'>
): string => {
  if (isProtectedExcelNote(note)) {
    return LOCKED_NOTE_MASK_PLACEHOLDER;
  }
  const rawHtml = note.content || '';
  const stripped = htmlToPlainText(rawHtml, { blockSeparator: '\n' })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (stripped) return stripped;
  const hasMedia =
    (Array.isArray(note.images) && note.images.length > 0) ||
    /<img\b|data-file-id=|data-media-type=/i.test(rawHtml);
  return hasMedia ? ATTACHMENT_ONLY_NOTE_PLACEHOLDER : '';
};

/** Locked Note metadata must never bypass the PIN masking policy through Excel. */
export const formatNoteTagsForExcel = (note: Pick<QuickNoteItem, 'tags' | 'isLocked' | 'password'>): string =>
  isProtectedExcelNote(note) ? '' : (note.tags?.join(', ') || '');

export const formatTodoChecklistForExcel = (note: Pick<QuickNoteItem, 'checklistContent' | 'isLocked' | 'password'>): string =>
  isProtectedExcelNote(note) ? LOCKED_NOTE_MASK_PLACEHOLDER : (note.checklistContent || '');

export const formatTodoReminderForExcel = (note: Pick<QuickNoteItem, 'reminderAt' | 'isLocked' | 'password'>): string =>
  !isProtectedExcelNote(note) && note.reminderAt ? new Date(note.reminderAt).toLocaleString('vi-VN') : '';

/** Titles are user data: do not collapse Vietnamese accents or punctuation as
 * we do for spreadsheet column headers (e.g. "Mã" and "Má" are distinct). */
const noteTitleKey = (title: unknown): string => String(title ?? '').trim().normalize('NFC').toLocaleLowerCase('vi-VN');
const noteImportKey = (title: unknown, isTodo: boolean): string => `${isTodo ? 'TODO' : 'NOTE'}:${noteTitleKey(title)}`;
const indexExcelNotes = (notes: QuickNoteItem[]) => {
  const index = new Map<string, QuickNoteItem[]>();
  for (const note of notes) {
    const key = noteImportKey(note.title, note.noteType === 'checklist');
    const matches = index.get(key) ?? [];
    matches.push(note);
    index.set(key, matches);
  }
  return index;
};

type NoteImportRow = { content?: string; checklistContent?: string };
type NoteImportProtection = 'masked' | 'locked' | 'rich' | 'ambiguous';
const isMaskedNoteImport = (row: NoteImportRow): boolean =>
  [row.content, row.checklistContent].some(value =>
    value === LOCKED_NOTE_MASK_PLACEHOLDER || value === ATTACHMENT_ONLY_NOTE_PLACEHOLDER);

function noteImportProtection(row: NoteImportRow, matches: QuickNoteItem[], isTodo: boolean): NoteImportProtection | undefined {
  if (isMaskedNoteImport(row)) return 'masked';
  if (matches.length > 1) return 'ambiguous';
  const existing = matches[0];
  if (!existing) return;
  if (isProtectedExcelNote(existing)) return 'locked';
  if (isTodo) {
    // A spreadsheet cell has no complete task identity/reminder state.
    // Preserve checklist reminder bindings when an import changes the tasks.
    if (row.checklistContent !== (existing.checklistContent || '') &&
        ((existing.taskReminders?.length ?? 0) > 0 ||
          (existing.checklistContent || '').length > MAX_EXCEL_NOTE_TEXT)) return 'rich';
    return;
  }
  const visible = formatNotePlainContentForExcel(existing);
  if (row.content === visible) return;
  const html = existing.content || '';
  // Plain spreadsheet text cannot reconstruct rich formatting, media or file
  // cards. Updating these notes in-place must never discard their structure.
  const hasRichMarkup = /<[a-z][^>]*>/i.test(html.replace(/<\/?(?:p|div)>|<br\s*\/?>/gi, ''));
  if (hasRichMarkup || (existing.images?.length ?? 0) > 0 || visible.length > MAX_EXCEL_NOTE_TEXT) return 'rich';
}

// Helper to normalize header string for fuzzy matching
const norm = (str: any): string => {
  if (!str) return '';
  return String(str)
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
};

/** Shared workbook preview identities matching executeImport duplicate semantics. */
function excelDuplicateKeys(dataset: ExcelTargetDataset, row: any): string[] {
  if (dataset === 'LINK') {
    return [`LINK:name:${norm(row.hangMuc)}`, ...(row.link ? [`LINK:url:${norm(row.link)}`] : [])];
  }
  if (dataset === 'ACCOUNT') return [`ACCOUNT:${norm(row.software)}:${norm(row.username)}`];
  if (dataset === 'STORE') return [`STORE:${norm(row.storeCode)}`];
  if (dataset === 'NOTE' || dataset === 'TODO') return [noteImportKey(row.title, dataset === 'TODO')];
  return [];
}

// Sanitize cell input to prevent oversized payloads and control character glitches
export const sanitizeCellInput = (val: any, maxLength = 1000): string => {
  if (val === undefined || val === null) return '';
  let str = String(val).trim();
  // oxlint-disable-next-line no-control-regex -- intentionally strips ASCII control chars from spreadsheet cells
  str = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  if (str.length > maxLength) {
    str = str.slice(0, maxLength);
  }
  return str;
};

// Shield strings against spreadsheet formula injection (including leading whitespace + =, +, -, @, tab, CR)
export const shieldFormula = (val: string): string => {
  if (!val) return '';
  if (/^[\s\t\r\n]*[=+\-@]/.test(val) || /^[\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
};

// Automatic detection of target dataset from sheet name
export const detectDatasetFromSheetName = (
  sheetName: string
): ExcelTargetDataset => {
  const clean = norm(sheetName);
  if (clean.includes('tongquan') || clean.includes('summary') || clean.includes('overview')) {
    return 'IGNORE';
  }
  if (clean.includes('vieccanlam') || clean.includes('todo') || clean.includes('checklist')) {
    return 'TODO';
  }
  if (clean.includes('ghichu') || clean === 'note' || clean === 'notes' || clean.includes('quicknote')) {
    return 'NOTE';
  }
  if (clean.includes('link') || clean.includes('lienket') || clean.includes('shortcut')) {
    return 'LINK';
  }
  if (
    clean.includes('account') ||
    clean.includes('taikhoan') ||
    clean.includes('matkhau') ||
    clean.includes('credential') ||
    clean.includes('pass')
  ) {
    return 'ACCOUNT';
  }
  if (
    clean.includes('dsch') ||
    clean.includes('cuahang') ||
    clean.includes('store') ||
    clean.includes('shop')
  ) {
    return 'STORE';
  }
  return 'IGNORE';
};

// Automatic detection of target dataset from detected column headers
export const detectDatasetFromHeaders = (
  headers: string[]
): ExcelTargetDataset => {
  const normHeaders = headers.map(norm);
  let scoreAccount = 0;
  let scoreStore = 0;
  let scoreLink = 0;
  let scoreNote = 0;
  let scoreTodo = 0;

  for (const h of normHeaders) {
    if (['password', 'matkhau', 'pass', 'pwd', 'username', 'tendangnhap', 'user', 'taikhoan', 'acc', 'login', 'software', 'phanmem'].some(k => h.includes(k))) {
      scoreAccount += 2;
    }
    if (['storecode', 'mach', 'macuahang', 'diachi', 'address', 'cuahang', 'maps', 'googlemaps', 'chinhanh'].some(k => h.includes(k))) {
      scoreStore += 2;
    }
    if (['hangmuc', 'link', 'url', 'duongdan', 'web', 'diachiweb', 'tenlink', 'linktruycap', 'danhmuc'].some(k => h.includes(k))) {
      scoreLink += 2;
    }
    if (['checklist', 'danhsachviec', 'vieccanlam', 'nhacnho'].some(k => h.includes(k))) {
      scoreTodo += 3;
    }
    if (['tieude', 'noidung', 'thetags', 'daghim', 'mausac'].some(k => h.includes(k))) {
      scoreNote += 2;
    }
  }

  if (scoreTodo >= 3 && scoreTodo >= scoreNote) return 'TODO';
  if (scoreNote >= 4 && scoreNote > scoreLink && scoreNote > scoreAccount && scoreNote > scoreStore) return 'NOTE';
  if (scoreAccount >= 2 && scoreAccount >= scoreStore && scoreAccount >= scoreLink) return 'ACCOUNT';
  if (scoreStore >= 2 && scoreStore >= scoreAccount && scoreStore >= scoreLink) return 'STORE';
  if (scoreLink >= 2) return 'LINK';
  return 'IGNORE';
};

export interface ExtractedSheetData {
  headers: string[];
  rows: Record<string, any>[];
  detectedHeaderRowIndex: number;
}

// Smart Header Sniffing: searches first 12 rows for the row containing true column names
export const extractStructuredRows = (worksheet: XLSX.WorkSheet): ExtractedSheetData => {
  if (!worksheet) return { headers: [], rows: [], detectedHeaderRowIndex: 0 };
  const grid: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
  if (!grid || grid.length === 0) return { headers: [], rows: [], detectedHeaderRowIndex: 0 };

  const knownHeaderKeywords = [
    'stt', 'no', 'hangmuc', 'ten', 'name', 'link', 'url', 'duongdan', 'note', 'ghichu', 'category', 'nhom', 'danhmuc',
    'software', 'phanmem', 'hethong', 'username', 'tendangnhap', 'user', 'taikhoan', 'password', 'matkhau', 'pass', 'pwd',
    'storecode', 'mach', 'macuahang', 'address', 'diachi', 'maps', 'googlemaps', 'type', 'loai', 'cuahang', 'chinhanh',
    'tieude', 'noidung', 'thetags', 'mausac', 'daghim', 'checklist', 'danhsachviec', 'nhacnho'
  ];

  let bestRowIdx = 0;
  let maxScore = -1;

  // Sniff up to first 12 rows for the row with highest keyword match
  const maxScanRows = Math.min(12, grid.length);
  for (let r = 0; r < maxScanRows; r++) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length === 0) continue;
    let score = 0;
    for (const cell of row) {
      const nc = norm(cell);
      if (nc && knownHeaderKeywords.some(kw => nc === kw || nc.includes(kw))) {
        score += 1;
      }
    }
    if (score > maxScore) {
      maxScore = score;
      bestRowIdx = r;
    }
  }

  const rawHeaders = (grid[bestRowIdx] || []).slice(0, MAX_EXCEL_COLS);
  const headers: string[] = rawHeaders.map((h, i) => {
    const trimmed = String(h || '').trim();
    if (!trimmed || DANGEROUS_PROTO_KEYS.has(trimmed)) {
      return `Col_${i + 1}`;
    }
    return trimmed;
  });

  const rows: Record<string, any>[] = [];
  const rowLimit = Math.min(grid.length, bestRowIdx + 1 + MAX_EXCEL_ROWS_PER_SHEET);
  for (let r = bestRowIdx + 1; r < rowLimit; r++) {
    const rowArr = grid[r];
    if (!Array.isArray(rowArr)) continue;
    // Check if entire row is empty
    const hasData = rowArr.some(cell => cell !== undefined && cell !== null && String(cell).trim() !== '');
    if (!hasData) continue;

    const rowObj: Record<string, any> = Object.create(null);
    headers.forEach((header, colIdx) => {
      if (DANGEROUS_PROTO_KEYS.has(header)) return;
      rowObj[header] = rowArr[colIdx] !== undefined ? rowArr[colIdx] : '';
    });
    rows.push(rowObj);
  }

  return {
    headers,
    rows,
    detectedHeaderRowIndex: bestRowIdx,
  };
};

export interface ColWidthRule {
  min?: number;
  max?: number;
  defaultWidth?: number;
}

// Apple HIG Solid-Surface Spreadsheet Design Tokens
const APPLE_EXCEL_TOKENS = {
  fontFamily: 'Segoe UI',
  inkPrimary: '1D1D1F',
  inkSecondary: '6E6E73',
  inkTertiary: '86868B',
  surfaceWhite: 'FFFFFF',
  surfaceZebra: 'F9F9FB',
  surfaceGrouped: 'F5F5F7',
  headerBg: '1D1D1F',
  headerText: 'FFFFFF',
  headerDivider: '3A3A3C',
  hairline: 'E5E5EA',
  hairlineStrong: 'D2D2D7',
  accentBlue: '0066CC',
  badgeGreenText: '1B873F',
  badgeGreenBg: 'EDF9F0',
  badgeRoseText: 'BE123C',
  badgeRoseBg: 'FFF1F2',
  badgeAmberText: 'B45309',
  badgeAmberBg: 'FEF3C7',
  tabColors: {
    OVERVIEW: '1D1D1F',
    LINK: '0071E3',
    ACCOUNT: '5856D6',
    STORE: '34C759',
    NOTE: 'FF9500',
    TODO: '30B0C7',
    PO_SUMMARY: '0071E3',
    PO_DETAIL: '5856D6',
  },
} as const;

export const APPLE_HEADER_ROW_INDEX = 3; // 0-indexed Row 4 (Rows 1-2: Brand Banner, Row 3: Spacer)

const formatExportTimestamp = (): string =>
  new Date().toLocaleString('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

// Calculates visually balanced, proportioned column widths (supports empty datasets via explicit columns)
export const calculateAutoFitCols = (
  rows: Record<string, any>[],
  rules: Record<string, ColWidthRule> = {},
  explicitColumns?: string[]
): XLSX.ColInfo[] => {
  const keys = explicitColumns && explicitColumns.length > 0
    ? explicitColumns
    : rows && rows.length > 0
    ? Object.keys(rows[0])
    : [];
  if (keys.length === 0) return [];

  return keys.map((key, colIdx) => {
    const rule = rules[key] || {};
    // Column A needs >= 12 chars (~90px) so the prominent 62x62px embedded app logo has balanced padding
    const minW = Math.max(colIdx === 0 ? 12 : 12, rule.min ?? 12);
    const maxW = rule.max ?? 68;

    let maxLineLen = key.length;
    for (const row of rows) {
      const val = row[key];
      if (val !== undefined && val !== null) {
        const lines = String(val).split(/\r?\n/);
        for (const line of lines) {
          if (line.length > maxLineLen) maxLineLen = line.length;
        }
      }
    }

    // Add +5 chars breathing room for crisp Apple typography
    const calculated = Math.min(Math.max(maxLineLen + 5, minW), maxW);
    return { wch: rule.defaultWidth ? Math.max(rule.defaultWidth, calculated) : calculated };
  });
};

const estimateWrappedLines = (val: unknown, colWidth: number): number => {
  if (val === undefined || val === null) return 1;
  const str = String(val);
  if (!str) return 1;
  const effectiveWidth = Math.max(8, colWidth - 3);
  return str.split(/\r?\n/).reduce((sum, segment) => {
    return sum + Math.max(1, Math.ceil(segment.length / effectiveWidth));
  }, 0);
};

const isCenterAlignedHeader = (headerLower: string): boolean =>
  headerLower === 'stt' ||
  headerLower === 'no' ||
  headerLower.includes('mã') ||
  headerLower.includes('ngày') ||
  headerLower.includes('thích') ||
  headerLower.includes('loại') ||
  headerLower.includes('ghim') ||
  headerLower.includes('màu') ||
  headerLower.includes('mật khẩu') ||
  headerLower.includes('đvt') ||
  headerLower.includes('barcode') ||
  headerLower.includes('trạng thái') ||
  headerLower.includes('chi nhánh');

const isRightAlignedNumberHeader = (headerLower: string): boolean =>
  headerLower.includes('tiền') ||
  headerLower.includes('vnd') ||
  headerLower.includes('đơn giá') ||
  headerLower.startsWith('sl ') ||
  headerLower.includes('số lượng') ||
  headerLower.includes('số dòng') ||
  headerLower.includes('sku');

const isCurrencyHeader = (headerLower: string): boolean =>
  headerLower.includes('tiền') ||
  headerLower.includes('vnd') ||
  headerLower.includes('đơn giá');

const isPrimaryTitleHeader = (headerLower: string): boolean =>
  headerLower.includes('hạng mục') ||
  headerLower.includes('phần mềm') ||
  headerLower.includes('mã cửa hàng') ||
  headerLower.includes('tiêu đề') ||
  headerLower.includes('danh mục hệ thống') ||
  headerLower.includes('số chứng từ') ||
  headerLower === 'số po' ||
  headerLower.includes('tên ncc');

const isUrlHeader = (headerLower: string): boolean =>
  headerLower.includes('đường dẫn') ||
  headerLower.includes('link') ||
  headerLower.includes('google maps');

export interface AppleSheetBuildConfig {
  rows: Record<string, any>[];
  columns: string[];
  colRules?: Record<string, ColWidthRule>;
  appName?: string;
  subtitle: string;
  badgeText?: string;
  timestampText?: string;
  isSummarySheet?: boolean;
  companyProfile?: CompanyProfile | null;
}

export interface AppleWorksheetMeta {
  headerRowIndex: number;
  freezeRow: number;
  logoSizePx: number;
  bannerHeightPt: number;
  colAWidthChars: number;
  wideFirstCol: boolean;
  circularLogo: boolean;
}

/**
 * Builds an Apple HIG-grade worksheet with:
 * - Top Brand Banner: Company Name (or Buyo), Report Subtitle, and optional row-by-row
 *   company details (MST, Người đại diện, SĐT, Địa chỉ thuế), paired with a circular logo
 *   scaled proportionally to the exact height of the company info rows.
 * - Whitespace spacer row
 * - Apple Deep Graphite table header with AutoFilter & dynamic Freeze Pane
 * - Clean hairline-bordered zebra rows, wrapText + dynamic row heights, clickable URLs
 */
export const buildAppleWorksheet = (config: AppleSheetBuildConfig): XLSX.WorkSheet => {
  const {
    rows,
    columns,
    colRules = {},
    subtitle,
    badgeText = '',
    timestampText = `Xuất lúc ${formatExportTimestamp()}`,
    isSummarySheet = false,
    companyProfile,
  } = config;

  const branding = resolveExcelBranding(subtitle, companyProfile);
  const isCustomCompany = branding.isCustomCompany;
  const effectiveAppName = config.appName ?? branding.appName;
  const effectiveSubtitle = branding.subtitle;
  const detailLines = branding.detailLines;

  const colCount = Math.max(columns.length, 2);
  const lastColIdx = colCount - 1;

  // Two clean modes:
  // 1) Custom Company Profile: Zone 1 (Pure Company Logo + Company Name + Detail Lines ONLY) -> Spacer -> Zone 2 (Dedicated Report Title & Meta) -> Gap -> Table Header
  // 2) Default Buyo Mode: 2-row Buyo Banner -> Spacer -> Table Header (APPLE_HEADER_ROW_INDEX = 3)
  const lastBannerRowIdx = isCustomCompany ? detailLines.length : 1;
  const spacerRowIdx = lastBannerRowIdx + 1;
  const reportTitleRowIdx = isCustomCompany ? spacerRowIdx + 1 : -1;
  const preTableSpacerRowIdx = isCustomCompany ? reportTitleRowIdx + 1 : -1;
  const headerRowIndex = isCustomCompany ? preTableSpacerRowIdx + 1 : spacerRowIdx + 1;
  const freezeRow = headerRowIndex + 1;

  // Zone 1 heights + proportional circular logo sizing (pure company info rows only)
  const bannerRowHeights: XLSX.RowInfo[] = isCustomCompany
    ? [
        { hpt: detailLines.length > 0 ? 30 : 48 }, // Row 1: Company Name ONLY
        ...detailLines.map((line) => ({ hpt: line.length > 92 ? 28 : 19 })), // Rows 2..N: Pure company details
      ]
    : [
        { hpt: 32 }, // Row 1: Buyo & Badge
        { hpt: 22 }, // Row 2: Subtitle & Export Timestamp
      ];
  const totalBannerPt = bannerRowHeights.reduce((sum, r) => sum + (r.hpt ?? 19), 0);
  const logoSizePx = isCustomCompany
    ? Math.min(126, Math.max(58, Math.round((totalBannerPt * 4) / 3) - 10))
    : 62;

  // 1. Pre-compute Column Widths so we know whether Col A is narrow (STT) or wide (Summary)
  const cols = calculateAutoFitCols(rows, colRules, columns);
  const wideFirstCol = (cols[0]?.wch ?? 10) >= 22;
  const titleStartCol = wideFirstCol ? 0 : 1;
  if (!wideFirstCol && cols[0]) {
    const minColAForLogo = Math.ceil((logoSizePx + 24) / 7.5);
    cols[0].wch = Math.max(cols[0].wch ?? 12, minColAForLogo);
  }
  const wideTextIndent = isCustomCompany ? Math.ceil((logoSizePx + 24) / 7.2) : 11;

  // Split left title and right meta columns
  const hasRightMeta = colCount >= 3;
  const rightMetaSpan = colCount >= 5 ? 2 : 1;
  const titleEndCol = hasRightMeta ? lastColIdx - rightMetaSpan : lastColIdx;
  const rightStartCol = titleEndCol + 1;

  const dataAoA = rows.map((row) => columns.map((col) => (row[col] !== undefined && row[col] !== null ? row[col] : '')));
  const fullAoA: any[][] = [];
  const merges: XLSX.Range[] = [];
  const createEmptyRow = () => Array.from({ length: colCount }, () => '');

  if (isCustomCompany) {
    // Zone 1: Pure Company Identity & Logo Block (NO report title, NO badge, NO timestamp)
    const companyNameRow = createEmptyRow();
    companyNameRow[titleStartCol] = shieldFormula(effectiveAppName);
    fullAoA.push(companyNameRow);
    if (lastColIdx > titleStartCol) {
      merges.push({ s: { r: 0, c: titleStartCol }, e: { r: 0, c: lastColIdx } });
    }

    for (let i = 0; i < detailLines.length; i++) {
      const r = createEmptyRow();
      r[titleStartCol] = shieldFormula(detailLines[i]);
      fullAoA.push(r);
      if (lastColIdx > titleStartCol) {
        merges.push({ s: { r: i + 1, c: titleStartCol }, e: { r: i + 1, c: lastColIdx } });
      }
    }

    // Spacer separating Zone 1 (Company) from Zone 2 (Report Title)
    fullAoA.push(createEmptyRow());

    // Zone 2: Dedicated Report Title & Export Meta Bar (starts cleanly at Col A)
    const reportRow = createEmptyRow();
    reportRow[0] = effectiveSubtitle;
    const rightCombinedMeta = [badgeText, timestampText].filter(Boolean).join(' • ');
    if (hasRightMeta && rightCombinedMeta) {
      reportRow[rightStartCol] = rightCombinedMeta;
    }
    fullAoA.push(reportRow);
    if (titleEndCol > 0) {
      merges.push({ s: { r: reportTitleRowIdx, c: 0 }, e: { r: reportTitleRowIdx, c: titleEndCol } });
    }
    if (hasRightMeta && lastColIdx > rightStartCol) {
      merges.push({ s: { r: reportTitleRowIdx, c: rightStartCol }, e: { r: reportTitleRowIdx, c: lastColIdx } });
    }

    // Compact breathing gap before Deep Graphite table header
    fullAoA.push(createEmptyRow());
    fullAoA.push(columns, ...dataAoA);
  } else {
    // Default Buyo 2-row banner
    const bannerRow1 = createEmptyRow();
    bannerRow1[titleStartCol] = shieldFormula(effectiveAppName);
    if (hasRightMeta && badgeText) {
      bannerRow1[rightStartCol] = badgeText;
    }

    const bannerRow2 = createEmptyRow();
    bannerRow2[titleStartCol] = effectiveSubtitle;
    if (hasRightMeta && timestampText) {
      bannerRow2[rightStartCol] = timestampText;
    }

    fullAoA.push(bannerRow1, bannerRow2, createEmptyRow(), columns, ...dataAoA);
    if (titleEndCol > titleStartCol) {
      merges.push({ s: { r: 0, c: titleStartCol }, e: { r: 0, c: titleEndCol } });
      merges.push({ s: { r: 1, c: titleStartCol }, e: { r: 1, c: titleEndCol } });
    }
    if (hasRightMeta && lastColIdx > rightStartCol) {
      merges.push({ s: { r: 0, c: rightStartCol }, e: { r: 0, c: lastColIdx } });
      merges.push({ s: { r: 1, c: rightStartCol }, e: { r: 1, c: lastColIdx } });
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(fullAoA);
  ws['!cols'] = cols;
  ws['!merges'] = merges;

  // 3. AutoFilter strictly on the data table (headerRowIndex to last data row)
  const lastDataRowIdx = headerRowIndex + rows.length;
  if (!isSummarySheet) {
    ws['!autofilter'] = {
      ref: XLSX.utils.encode_range({
        s: { r: headerRowIndex, c: 0 },
        e: { r: Math.max(headerRowIndex, lastDataRowIdx), c: lastColIdx },
      }),
    };
  }

  // 4. Freeze Panes hint (also enforced cleanly in OOXML by enhanceXlsxWithAppleOoxml)
  ws['!views'] = [{ state: 'frozen', ySplit: freezeRow }];

  // 5. Dynamic Row Heights (prevents any URL or note clipping; frames proportionally scaled logo)
  const rowHeights: XLSX.RowInfo[] = isCustomCompany
    ? [
        ...bannerRowHeights,
        { hpt: 10 }, // Spacer below Zone 1 (Company Identity)
        { hpt: 26 }, // Zone 2: Dedicated Report Title & Export Meta
        { hpt: 6 }, // Compact gap before Table Header
        { hpt: 30 }, // Table Header
      ]
    : [
        ...bannerRowHeights,
        { hpt: 10 }, // Apple breathing-room spacer
        { hpt: 30 }, // Table Header
      ];

  for (const row of rows) {
    let maxLines = 1;
    columns.forEach((col, cIdx) => {
      const colW = cols[cIdx]?.wch ?? 20;
      const lines = estimateWrappedLines(row[col], colW);
      if (lines > maxLines) maxLines = lines;
    });
    const isEmptySeparator =
      isSummarySheet && columns.every((col) => !String(row[col] ?? '').trim());
    rowHeights.push({
      hpt: isEmptySeparator ? 12 : Math.min(180, Math.max(25, maxLines * 15 + 10)),
    });
  }
  ws['!rows'] = rowHeights;

  // 6. Apply Apple HIG Cell Styling
  const T = APPLE_EXCEL_TOKENS;
  const bannerBottomBorder = {
    bottom: { style: 'thin', color: { rgb: T.hairlineStrong } },
  };
  const headerBorder = {
    top: { style: 'thin', color: { rgb: T.headerBg } },
    bottom: { style: 'thin', color: { rgb: T.headerBg } },
    left: { style: 'thin', color: { rgb: T.headerDivider } },
    right: { style: 'thin', color: { rgb: T.headerDivider } },
  };
  const headerKeysLower = columns.map((c) => c.trim().toLowerCase());

  for (let R = 0; R < fullAoA.length; R++) {
    for (let C = 0; C < colCount; C++) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (!ws[addr]) ws[addr] = { t: 's', v: '' };
      const cell = ws[addr];

      // Zone 1, Row 1: Pure Company Name (or Buyo + Badge in default mode)
      if (R === 0) {
        const isRight = !isCustomCompany && hasRightMeta && C >= rightStartCol;
        cell.s = {
          fill: { fgColor: { rgb: T.surfaceWhite } },
          font: {
            name: T.fontFamily,
            sz: isRight ? 9.5 : 16,
            bold: true,
            color: { rgb: isRight ? T.accentBlue : T.inkPrimary },
          },
          alignment: {
            vertical: 'center',
            horizontal: isRight ? 'right' : 'left',
            indent: wideFirstCol && C === 0 ? wideTextIndent : 0,
          },
          ...(R === lastBannerRowIdx ? { border: bannerBottomBorder } : {}),
        };
        continue;
      }

      // Zone 1, Rows 2..N: Pure Company Detail Lines (custom mode) OR Buyo Subtitle + Timestamp (default mode)
      if (R >= 1 && R <= lastBannerRowIdx) {
        if (isCustomCompany) {
          cell.s = {
            fill: { fgColor: { rgb: T.surfaceWhite } },
            font: {
              name: T.fontFamily,
              sz: 9.5,
              color: { rgb: T.inkSecondary },
            },
            alignment: {
              vertical: 'center',
              horizontal: 'left',
              indent: wideFirstCol && C === 0 ? wideTextIndent : 0,
              wrapText: true,
            },
            ...(R === lastBannerRowIdx ? { border: bannerBottomBorder } : {}),
          };
        } else {
          const isRight = hasRightMeta && C >= rightStartCol;
          cell.s = {
            fill: { fgColor: { rgb: T.surfaceWhite } },
            font: {
              name: T.fontFamily,
              sz: isRight ? 9 : 9.5,
              color: { rgb: isRight ? T.inkTertiary : T.inkSecondary },
            },
            alignment: {
              vertical: 'center',
              horizontal: isRight ? 'right' : 'left',
              indent: wideFirstCol && C === 0 ? wideTextIndent : 0,
            },
            ...(R === lastBannerRowIdx ? { border: bannerBottomBorder } : {}),
          };
        }
        continue;
      }

      // Zone 2: Dedicated Report Title & Export Meta Bar (strictly outside Company & Logo Zone)
      if (isCustomCompany && R === reportTitleRowIdx) {
        const isRight = hasRightMeta && C >= rightStartCol;
        cell.s = {
          fill: { fgColor: { rgb: T.surfaceWhite } },
          font: {
            name: T.fontFamily,
            sz: isRight ? 9 : 13,
            bold: !isRight,
            color: { rgb: isRight ? T.inkTertiary : T.inkPrimary },
          },
          alignment: {
            vertical: 'center',
            horizontal: isRight ? 'right' : 'left',
          },
        };
        continue;
      }

      // Pure white spacer rows
      if (R === spacerRowIdx || (isCustomCompany && R === preTableSpacerRowIdx)) {
        cell.s = { fill: { fgColor: { rgb: T.surfaceWhite } } };
        continue;
      }

      const headerLower = headerKeysLower[C] || '';
      const isCenterCol = isCenterAlignedHeader(headerLower);
      const isRightNumCol = isRightAlignedNumberHeader(headerLower);
      const isMoneyCol = isCurrencyHeader(headerLower);

      // Apple Deep Graphite Table Header
      if (R === headerRowIndex) {
        cell.s = {
          fill: { fgColor: { rgb: T.headerBg } },
          font: {
            name: T.fontFamily,
            sz: 10.5,
            bold: true,
            color: { rgb: T.headerText },
          },
          alignment: {
            vertical: 'center',
            horizontal: isRightNumCol ? 'right' : isCenterCol ? 'center' : 'left',
            wrapText: true,
          },
          border: headerBorder,
        };
        continue;
      }

      // Data Rows
      const dataIdx = R - (headerRowIndex + 1);
      const isLastDataRow = R === fullAoA.length - 1;
      const rawVal = String(cell.v ?? '').trim();

      // Special formatting for TỔNG QUAN section headers / blank spacers
      if (isSummarySheet) {
        const rowObj = rows[dataIdx];
        const isBlank = columns.every((col) => !String(rowObj?.[col] ?? '').trim());
        const isSectionTitle =
          !isBlank &&
          !String(rowObj?.[columns[1]] ?? '').trim() &&
          !String(rowObj?.[columns[2]] ?? '').trim();

        if (isBlank) {
          cell.s = { fill: { fgColor: { rgb: T.surfaceWhite } } };
          continue;
        }
        if (isSectionTitle) {
          cell.s = {
            fill: { fgColor: { rgb: T.surfaceGrouped } },
            font: { name: T.fontFamily, sz: 10, bold: true, color: { rgb: T.inkPrimary } },
            alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
            border: {
              top: { style: 'thin', color: { rgb: T.hairlineStrong } },
              bottom: { style: 'thin', color: { rgb: T.hairlineStrong } },
            },
          };
          continue;
        }
      }

      const isZebra = dataIdx % 2 === 1;
      const isUrl = isUrlHeader(headerLower) && /^https?:\/\//i.test(rawVal);
      const isMaskedPwd = rawVal === '••••••••';
      const isPositiveBool = (headerLower.includes('thích') || headerLower.includes('ghim')) && rawVal === 'Có';
      const isNegativeBool = (headerLower.includes('thích') || headerLower.includes('ghim')) && rawVal === 'Không';
      const isStatusCol = headerLower.includes('trạng thái');
      const isPositiveStatus = isStatusCol && rawVal === 'Đã nhận đủ';
      const isDangerStatus = isStatusCol && rawVal === 'Quá hạn';
      const isWarningStatus = isStatusCol && (rawVal === 'Đến hạn hôm nay' || rawVal === 'Về một phần');
      const isSecondaryMeta = headerLower === 'stt' || headerLower === 'no' || headerLower.includes('ngày');

      if (isUrl) {
        cell.l = { Target: rawVal, Tooltip: 'Mở liên kết' };
      }
      if (typeof cell.v === 'number' && (isMoneyCol || isRightNumCol)) {
        cell.z = '#,##0';
      }

      let fillRgb: string = isZebra ? T.surfaceZebra : T.surfaceWhite;
      let fontColor: string = T.inkPrimary;
      let isBold = isPrimaryTitleHeader(headerLower) || (isMoneyCol && headerLower.includes('tổng tiền'));

      if (isUrl) {
        fontColor = T.accentBlue;
        isBold = false;
      } else if (isPositiveBool || isPositiveStatus) {
        fillRgb = T.badgeGreenBg;
        fontColor = T.badgeGreenText;
        isBold = true;
      } else if (isDangerStatus) {
        fillRgb = T.badgeRoseBg;
        fontColor = T.badgeRoseText;
        isBold = true;
      } else if (isWarningStatus) {
        fillRgb = T.badgeAmberBg;
        fontColor = T.badgeAmberText;
        isBold = true;
      } else if (isMaskedPwd || isNegativeBool || isSecondaryMeta) {
        fontColor = T.inkTertiary;
      }

      cell.s = {
        fill: { fgColor: { rgb: fillRgb } },
        font: {
          name: T.fontFamily,
          sz: 10,
          bold: isBold,
          underline: isUrl,
          color: { rgb: fontColor },
        },
        alignment: {
          vertical: 'center',
          horizontal: isRightNumCol ? 'right' : isCenterCol ? 'center' : 'left',
          wrapText: !isCenterCol && !isRightNumCol,
        },
        border: {
          bottom: {
            style: 'thin',
            color: { rgb: isLastDataRow ? T.hairlineStrong : T.hairline },
          },
        },
      };
    }
  }

  // Attach non-enumerable layout metadata so buildAppleWorkbookBytes automatically
  // synchronizes freezeRow and proportional circular logo geometry for every sheet.
  Object.defineProperty(ws, '__appleMeta', {
    value: {
      headerRowIndex,
      freezeRow,
      logoSizePx,
      bannerHeightPt: totalBannerPt,
      colAWidthChars: cols[0]?.wch ?? 12,
      wideFirstCol,
      circularLogo: isCustomCompany,
    } satisfies AppleWorksheetMeta,
    enumerable: false,
    configurable: true,
  });

  return ws;
};

// Backwards-compatible wrapper for any direct style application
export const applyWorksheetStyles = (
  ws: XLSX.WorkSheet,
  rows: Record<string, any>[],
  colRules: Record<string, ColWidthRule> = {}
) => {
  ws['!cols'] = calculateAutoFitCols(rows, colRules);
  if (ws['!ref']) {
    ws['!autofilter'] = { ref: ws['!ref'] };
  }
  ws['!views'] = [{ state: 'frozen', ySplit: 1 }];
  ws['!rows'] = [{ hpt: 30 }, ...rows.map(() => ({ hpt: 25 }))];
};

/**
 * Serializes a SheetJS workbook to .xlsx bytes and applies Apple HIG OOXML enhancements
 * (embedded proportionally scaled logo, gridless canvas, true freeze panes, tab colors, print setup).
 */
export const buildAppleWorkbookBytes = async (
  wb: XLSX.WorkBook,
  sheetEnhancements: AppleSheetEnhancementOptions[],
  options: { title?: string; logoPng?: Uint8Array | null; companyProfile?: CompanyProfile | null } = {}
): Promise<Uint8Array> => {
  const rawArray = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  const rawBytes = rawArray instanceof Uint8Array ? rawArray : new Uint8Array(rawArray);
  const effectiveProfile = options.companyProfile !== undefined ? options.companyProfile : getCompanyProfile();
  const customLogoPng = hasCompanyProfile(effectiveProfile) ? decodeCompanyLogoPng(effectiveProfile?.logoDataUrl) : null;
  const logoPng = options.logoPng !== undefined ? options.logoPng : (customLogoPng ?? (await fetchAppLogoPng()));
  const effectiveTitle =
    effectiveProfile?.companyName?.trim() && options.title
      ? options.title.replace(/^Buyo\s*[\u2014-]\s*/i, `${effectiveProfile.companyName.trim()} - `)
      : options.title;

  const mergedEnhancements: AppleSheetEnhancementOptions[] = sheetEnhancements.map((cfg, idx) => {
    const sheetName = wb.SheetNames[idx];
    const ws = sheetName ? (wb.Sheets[sheetName] as (XLSX.WorkSheet & { __appleMeta?: AppleWorksheetMeta }) | undefined) : undefined;
    const meta = ws?.__appleMeta;
    if (!meta) return cfg;
    return {
      ...cfg,
      freezeRow: cfg.freezeRow === 0 ? 0 : meta.freezeRow,
      logoSizePx: cfg.logoSizePx ?? meta.logoSizePx,
      bannerHeightPt: cfg.bannerHeightPt ?? meta.bannerHeightPt,
      colAWidthChars: cfg.colAWidthChars ?? meta.colAWidthChars,
      wideFirstCol: cfg.wideFirstCol ?? meta.wideFirstCol,
      circularLogo: cfg.circularLogo ?? meta.circularLogo,
    };
  });

  return enhanceXlsxWithAppleOoxml(rawBytes, {
    sheets: mergedEnhancements,
    logoPng,
    title: effectiveTitle,
  });
};

class ExcelService {
  // Read and parse uploaded file into SheetJS workbook with size/sheet/row/prototype safety guards (SEC-09)
  async readWorkbook(file: File): Promise<XLSX.WorkBook> {
    if (file.size > MAX_EXCEL_FILE_BYTES) {
      throw new Error(`File Excel quá lớn (${(file.size / (1024 * 1024)).toFixed(1)} MB). Giới hạn tối đa là 25 MB.`);
    }
    const arrayBuffer = await file.arrayBuffer();
    const wb = XLSX.read(arrayBuffer, {
      type: 'array',
      sheetRows: MAX_EXCEL_ROWS_PER_SHEET + 12,
      cellFormula: false,
      cellHTML: false,
    });
    if (!wb || !Array.isArray(wb.SheetNames) || wb.SheetNames.length === 0) {
      throw new Error('File Excel không chứa trang tính hợp lệ.');
    }
    if (wb.SheetNames.length > MAX_EXCEL_SHEETS) {
      wb.SheetNames = wb.SheetNames.slice(0, MAX_EXCEL_SHEETS);
    }
    return wb;
  }

  // Helper to sniff any URL in a row if link column was missing or empty
  private detectUrlInRow(row: Record<string, any>): string {
    for (const val of Object.values(row)) {
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (/^(https?:\/\/|www\.)[^\s]+$/i.test(trimmed)) {
          return trimmed;
        }
      }
    }
    return '';
  }

  // Generate complete preview of sheets, mapping, valid rows, duplicates
  async generateImportPreview(file: File): Promise<ImportPreviewResult> {
    const workbook = await this.readWorkbook(file);
    const existingLinks = await idbGetAll<LinkItem>(STORES.LINKS);
    const existingAccounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingStores = await idbGetAll<StoreItem>(STORES.STORES);
    const existingNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES).catch(() => [] as QuickNoteItem[]);

    const sheets: SheetPreview[] = [];
    const keysFromPreviousSheets = new Set<string>();

    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      const extracted = extractStructuredRows(worksheet);

      // 1. Try detect by sheet name
      let targetDataset = detectDatasetFromSheetName(sheetName);
      // 2. If sheet name is generic (Sheet1, Data...), auto-detect by column headers!
      if (targetDataset === 'IGNORE' && extracted.headers.length > 0 && !norm(sheetName).includes('tongquan')) {
        targetDataset = detectDatasetFromHeaders(extracted.headers);
      }

      const preview = this.analyzeSheetRows(
        sheetName,
        targetDataset,
        extracted.rows,
        extracted.headers,
        existingLinks,
        existingAccounts,
        existingStores,
        existingNotes
      );
      for (const row of preview.rows) {
        const keys = excelDuplicateKeys(preview.targetDataset, row);
        if (!row.isDuplicate && keys.some((key) => keysFromPreviousSheets.has(key))) {
          row.isDuplicate = true;
          preview.duplicateCount++;
        }
        for (const key of keys) keysFromPreviousSheets.add(key);
      }
      sheets.push(preview);
    }

    return {
      fileName: file.name,
      fileSize: file.size,
      sheets,
    };
  }

  // Re-analyze a single sheet when user changes the target dataset dropdown
  async reanalyzeSheet(
    file: File,
    sheetName: string,
    newDataset: ExcelTargetDataset
  ): Promise<SheetPreview> {
    const workbook = await this.readWorkbook(file);
    const existingLinks = await idbGetAll<LinkItem>(STORES.LINKS);
    const existingAccounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingStores = await idbGetAll<StoreItem>(STORES.STORES);
    const existingNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES).catch(() => [] as QuickNoteItem[]);
    const worksheet = workbook.Sheets[sheetName];
    const extracted = extractStructuredRows(worksheet);

    return this.analyzeSheetRows(
      sheetName,
      newDataset,
      extracted.rows,
      extracted.headers,
      existingLinks,
      existingAccounts,
      existingStores,
      existingNotes
    );
  }

  // Analyze rows for a sheet with designated dataset
  analyzeSheetRows(
    sheetName: string,
    targetDataset: ExcelTargetDataset,
    rawRows: Record<string, any>[],
    headers: string[] = [],
    existingLinks: LinkItem[] = [],
    existingAccounts: AccountItem[] = [],
    existingStores: StoreItem[] = [],
    existingNotes: QuickNoteItem[] = []
  ): SheetPreview {
    if (targetDataset === 'IGNORE' || rawRows.length === 0) {
      return {
        sheetName,
        targetDataset,
        totalRows: rawRows.length,
        validCount: 0,
        invalidCount: rawRows.length,
        duplicateCount: 0,
        rows: [],
        errors: [],
      };
    }

    let validCount = 0;
    let invalidCount = 0;
    let duplicateCount = 0;
    const errors: string[] = [];
    const parsedRows: any[] = [];

    // All available header keys from extracted headers or sample row
    const headerKeys = headers.length > 0 ? headers : Object.keys(rawRows[0] || {});

    const findCol = (aliases: string[]) => {
      return headerKeys.find((k) => {
        const nk = norm(k);
        return aliases.some((a) => nk === norm(a) || nk.includes(norm(a)) || norm(a).includes(nk));
      });
    };

    if (targetDataset === 'LINK') {
      const colStt = findCol(['stt', 'no', 'sothutu', 'order', 'index', 'sttlink']);
      const colHangMuc = findCol(['hangmuc', 'ten', 'name', 'title', 'hethong', 'linktf', 'congcu', 'tieude', 'chucnang', 'mota', 'noidung', 'congviec', 'ungdung', 'dichvu', 'duan', 'tenlink', 'tenhethong', 'item']);
      const colLink = findCol(['link', 'url', 'duongdan', 'web', 'diachiweb', 'linktruycap', 'trangchu', 'website', 'addressweb', 'lienket']);
      const colNote = findCol(['note', 'ghichu', 'mota', 'chuthich', 'chitiet', 'thongtin', 'phanquyen']);
      const colCategory = findCol(['category', 'nhom', 'danhmuc', 'phanloai', 'loai', 'chude', 'tag', 'phongban', 'bophan']);

      rawRows.forEach((row, idx) => {
        let rawHangMuc = colHangMuc ? row[colHangMuc] : '';
        let rawLink = colLink ? row[colLink] : '';

        // Fallback: If link is empty, sniff any URL in the row
        if (!rawLink) {
          rawLink = this.detectUrlInRow(row);
        }

        // Fallback: If hangMuc is empty, find the first string value that isn't a URL or number
        if (!rawHangMuc) {
          const stringVals = Object.values(row).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
          const candidate = stringVals.find(v => !/^(https?:\/\/|www\.)/i.test(String(v).trim()) && isNaN(Number(v)));
          if (candidate) {
            rawHangMuc = String(candidate);
          }
        }

        const hangMuc = sanitizeCellInput(rawHangMuc, 200);
        const rawLinkSanitized = sanitizeCellInput(rawLink, 1000);
        const link = rawLinkSanitized ? sanitizeUrl(rawLinkSanitized) : '';
        const note = sanitizeCellInput(colNote ? row[colNote] : '', 500);
        const category = sanitizeCellInput(colCategory ? row[colCategory] : 'Chung', 100) || 'Chung';
        const stt = colStt && !isNaN(Number(row[colStt])) ? Number(row[colStt]) : idx + 1;

        // Zero-loss check: if row has any non-blank value, accept it
        const hasAnyContent = Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!hasAnyContent && !hangMuc && !link) {
          invalidCount++;
          return;
        }

        const isDuplicate = existingLinks.some(
          (ex) =>
            norm(ex.hangMuc) === norm(hangMuc) ||
            (link && norm(ex.link) === norm(link))
        );

        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          stt,
          hangMuc: hangMuc || (link ? `Liên kết: ${link.replace(/^https?:\/\//i, '').slice(0, 30)}` : 'Liên kết không tên'),
          link,
          note,
          category: category || 'Chung',
          isDuplicate,
        });
      });
    } else if (targetDataset === 'ACCOUNT') {
      const colStt = findCol(['stt', 'no', 'order', 'index']);
      const colSoftware = findCol(['software', 'phanmem', 'hethong', 'ungdung', 'app', 'tool', 'tenphanmem', 'tenhethong', 'dichvu', 'service', 'trangweb', 'web', 'nentang']);
      const colUser = findCol(['username', 'tendangnhap', 'user', 'taikhoan', 'acc', 'login', 'email', 'mail', 'sdt', 'taikhoandangnhap', 'id', 'account', 'nguoidung']);
      const colPass = findCol(['password', 'matkhau', 'pass', 'pwd', 'secret', 'key', 'pin', 'mk', 'matma']);
      const colLink = findCol(['link', 'url', 'duongdan', 'web', 'diachiweb', 'linkdangnhap', 'trangchu']);
      const colNote = findCol(['note', 'ghichu', 'chuthich', 'phanquyen', 'role', 'mota', 'chitiet']);

      rawRows.forEach((row, idx) => {
        let rawSoftware = colSoftware ? row[colSoftware] : '';
        let rawUser = colUser ? row[colUser] : '';
        let rawPass = colPass ? row[colPass] : '';
        let rawLink = colLink ? row[colLink] : '';

        if (!rawLink) {
          rawLink = this.detectUrlInRow(row);
        }

        // Fallback: If software or username missing, deduce from non-empty fields
        const stringVals = Object.values(row).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!rawSoftware && stringVals.length > 0) {
          rawSoftware = String(stringVals[0]);
        }
        if (!rawUser && stringVals.length > 1) {
          rawUser = String(stringVals[1]);
        }

        const software = sanitizeCellInput(rawSoftware, 200);
        const username = sanitizeCellInput(rawUser, 200);
        let password: string;
        try { password = parseImportedAccountPassword(rawPass); } catch {
          invalidCount++;
          errors.push(`Dòng ${idx + 1}: Mật khẩu vượt quá độ dài hỗ trợ.`);
          return;
        }
        const rawLinkSanitized = sanitizeCellInput(rawLink, 1000);
        const link = rawLinkSanitized ? sanitizeUrl(rawLinkSanitized) : '';
        const note = sanitizeCellInput(colNote ? row[colNote] : '', 500);
        const stt = colStt && !isNaN(Number(row[colStt])) ? Number(row[colStt]) : idx + 1;

        const hasAnyContent = Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!hasAnyContent && !software && !username) {
          invalidCount++;
          return;
        }

        const isDuplicate = existingAccounts.some(
          (ex) =>
            norm(ex.software) === norm(software) &&
            norm(ex.username) === norm(username)
        );

        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          stt,
          software: software || 'Hệ thống',
          username,
          password,
          link,
          note,
          isDuplicate,
        });
      });
    } else if (targetDataset === 'STORE') {
      const colCode = findCol(['storecode', 'mach', 'macuahang', 'code', 'ma', 'cuahang', 'stocode', 'storeid', 'tench', 'tencuahang', 'chinhanh', 'machinhanh', 'kho', 'makho', 'pos']);
      const colAddress = findCol(['address', 'diachi', 'dia chi', 'vitri', 'diadiem', 'tinhthanh', 'quan', 'phuong', 'street', 'location']);
      const colMaps = findCol(['googlemaps', 'ggmaps', 'maps', 'bando', 'map', 'toado', 'linkmap', 'linkbando', 'toadogoogle']);
      const colType = findCol(['type', 'loai', 'loaidonvi', 'phanloai', 'hinhthuc', 'status', 'trangthai']);

      rawRows.forEach((row) => {
        let rawCode = colCode ? row[colCode] : '';
        let rawAddress = colAddress ? row[colAddress] : '';
        let rawMaps = colMaps ? row[colMaps] : '';

        if (!rawMaps) {
          rawMaps = this.detectUrlInRow(row);
        }

        // Fallback: If code is missing, try first string column
        if (!rawCode) {
          const stringVals = Object.values(row).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
          if (stringVals.length > 0) rawCode = String(stringVals[0]);
          if (stringVals.length > 1 && !rawAddress) rawAddress = String(stringVals[1]);
        }

        const storeCode = sanitizeCellInput(rawCode, 50).toUpperCase();
        const address = sanitizeCellInput(rawAddress, 500);
        const rawMapsSanitized = sanitizeCellInput(rawMaps, 1000);
        const googleMaps = rawMapsSanitized ? sanitizeUrl(rawMapsSanitized) : '';
        const type = sanitizeCellInput(colType ? row[colType] : 'Standard', 100) || 'Standard';

        const hasAnyContent = Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!hasAnyContent && !storeCode) {
          invalidCount++;
          return;
        }

        const isDuplicate = existingStores.some(
          (ex) => norm(ex.storeCode) === norm(storeCode)
        );

        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          storeCode: storeCode || 'CH-UNKNOWN',
          address: address || 'Chưa cập nhật địa chỉ',
          googleMaps,
          type,
          isDuplicate,
        });
      });
    } else if (targetDataset === 'NOTE') {
      const colTitle = findCol(['tieude', 'title', 'ten', 'name']);
      const colContent = findCol(['noidung', 'content', 'ghichu', 'note', 'body']);
      const colTags = findCol(['thetags', 'tags', 'the', 'nhan']);
      const colColor = findCol(['mausac', 'color', 'mau']);
      const colPinned = findCol(['daghim', 'pinned', 'ghim']);

      const notesIndex = indexExcelNotes(existingNotes);

      rawRows.forEach((row) => {
        const title = sanitizeCellInput(colTitle ? row[colTitle] : '', 200);
        const rawContent = colContent ? row[colContent] : '';
        const content = sanitizeCellInput(rawContent, MAX_EXCEL_NOTE_TEXT);
        const tagsRaw = sanitizeCellInput(colTags ? row[colTags] : '', 500);
        const colorRaw = sanitizeCellInput(colColor ? row[colColor] : 'amber', 30).toLowerCase() as QuickNoteColor;
        const pinnedRaw = norm(colPinned ? row[colPinned] : '');

        if (!title && !content) {
          invalidCount++;
          return;
        }

        const color: QuickNoteColor = VALID_NOTE_COLORS.has(colorRaw) ? colorRaw : 'amber';
        const pinned = pinnedRaw === 'co' || pinnedRaw === 'yes' || pinnedRaw === 'true' || pinnedRaw === '1';
        const tags = tagsRaw
          ? tagsRaw.split(/[,;]/).map((t) => t.trim()).filter(Boolean)
          : [];

        const matches = notesIndex.get(noteImportKey(title || 'Ghi chú không tên', false)) ?? [];
        const isDuplicate = matches.length > 0;
        const protection = noteImportProtection({ content }, matches, false);
        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          title: title || 'Ghi chú không tên',
          content,
          noteImportProtection: protection,
          noteImportTooLong: String(rawContent ?? '').trim().length > MAX_EXCEL_NOTE_TEXT || String(colTitle ? row[colTitle] ?? '' : '').trim().length > 200,
          tags,
          color,
          pinned,
          isDuplicate,
        });
      });
    } else if (targetDataset === 'TODO') {
      const colTitle = findCol(['tieude', 'title', 'ten', 'name']);
      const colChecklist = findCol(['danhsachviec', 'checklist', 'vieccanlam', 'noidung', 'content']);
      const colColor = findCol(['mausac', 'color', 'mau']);
      const colPinned = findCol(['daghim', 'pinned', 'ghim']);

      const notesIndex = indexExcelNotes(existingNotes);

      rawRows.forEach((row) => {
        const title = sanitizeCellInput(colTitle ? row[colTitle] : '', 200);
        const rawChecklist = colChecklist ? row[colChecklist] : '';
        const checklistContent = sanitizeCellInput(rawChecklist, MAX_EXCEL_NOTE_TEXT);
        const colorRaw = sanitizeCellInput(colColor ? row[colColor] : 'blue', 30).toLowerCase() as QuickNoteColor;
        const pinnedRaw = norm(colPinned ? row[colPinned] : '');

        if (!title && !checklistContent) {
          invalidCount++;
          return;
        }

        const color: QuickNoteColor = VALID_NOTE_COLORS.has(colorRaw) ? colorRaw : 'blue';
        const pinned = pinnedRaw === 'co' || pinnedRaw === 'yes' || pinnedRaw === 'true' || pinnedRaw === '1';

        const matches = notesIndex.get(noteImportKey(title || 'Danh sách việc', true)) ?? [];
        const isDuplicate = matches.length > 0;
        const protection = noteImportProtection({ checklistContent }, matches, true);
        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          title: title || 'Danh sách việc',
          checklistContent,
          noteImportProtection: protection,
          noteImportTooLong: String(rawChecklist ?? '').trim().length > MAX_EXCEL_NOTE_TEXT || String(colTitle ? row[colTitle] ?? '' : '').trim().length > 200,
          color,
          pinned,
          isDuplicate,
        });
      });
    }

    const seenInSheet = new Set<string>();
    for (const row of parsedRows) {
      const keys = excelDuplicateKeys(targetDataset, row);
      if (!row.isDuplicate && keys.some((key) => seenInSheet.has(key))) {
        row.isDuplicate = true;
        duplicateCount++;
      }
      for (const key of keys) seenInSheet.add(key);
    }
    return {
      sheetName,
      targetDataset,
      totalRows: rawRows.length,
      validCount,
      invalidCount,
      duplicateCount,
      rows: parsedRows,
      errors,
    };
  }

  // Execute the import process according to duplicate strategy
  async executeImport(
    sheets: SheetPreview[],
    strategy: DuplicateStrategy
  ): Promise<{
    importedLinks: number;
    importedAccounts: number;
    importedStores: number;
    importedNotes: number;
    importedTodos: number;
    skippedNotes: Record<NoteImportProtection | 'tooLong', number>;
  }> {
    return withExclusiveStorageLock('buyo_workspace_mutation', async () => {
      // Capture atomic pre-import baseline (raw sealed records - NEVER unseal note/account passwords here! DATA-01)
      const preSnapshot = await idbSnapshotAllStores([
        STORES.LINKS,
        STORES.ACCOUNTS,
        STORES.STORES,
        STORES.NOTES,
      ]);
      const existingLinks = (preSnapshot[STORES.LINKS] as LinkItem[]).map((x) => ({ ...x }));
      const existingAccounts = (preSnapshot[STORES.ACCOUNTS] as AccountItem[]).map((x) => ({ ...x }));
      const existingStores = (preSnapshot[STORES.STORES] as StoreItem[]).map((x) => ({ ...x }));
      const originalNotes = new Map((preSnapshot[STORES.NOTES] as QuickNoteItem[]).map(note => [note.id, note]));
      const notesIndex = indexExcelNotes([...originalNotes.values()].map(note => ({ ...note })));
      const skippedNotes = { masked: 0, locked: 0, rich: 0, ambiguous: 0, tooLong: 0 };

      // Stage only changed records; commit every sheet in one transaction, not
      // independent puts followed by an expensive full-store rollback.
      const changedLinks = new Map<string, LinkItem>();
      const changedAccounts = new Map<string, AccountItem>();
      const changedStores = new Map<string, StoreItem>();
      const changedNotes = new Map<string, QuickNoteItem>();

      let importedLinks = 0;
      let importedAccounts = 0;
      let importedStores = 0;
      let importedNotes = 0;
      let importedTodos = 0;

      const now = new Date().toISOString();

      for (const sheet of sheets) {
        if (sheet.targetDataset === 'IGNORE' || !sheet.rows || sheet.rows.length === 0) {
          continue;
        }

        if (sheet.targetDataset === 'LINK') {
          for (const row of sheet.rows) {
            const existing = existingLinks.find(
              (l) => norm(l.hangMuc) === norm(row.hangMuc) || (row.link && norm(l.link) === norm(row.link))
            );

            if (existing) {
              if (strategy === 'skip') {
                continue;
              } else if (strategy === 'update') {
                existing.hangMuc = row.hangMuc;
                existing.link = row.link;
                existing.note = row.note || existing.note;
                existing.category = row.category || existing.category;
                existing.updatedAt = now;
                changedLinks.set(existing.id, existing);
                importedLinks++;
                continue;
              }
            }

            // Strategy is 'duplicate' or new record
            const created: LinkItem = {
              id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
              stt: row.stt,
              hangMuc: row.hangMuc,
              link: row.link,
              note: row.note,
              category: row.category,
              favorite: false,
              createdAt: now,
              updatedAt: now,
            };
            changedLinks.set(created.id, created);
            existingLinks.push(created);
            importedLinks++;
          }

        } else if (sheet.targetDataset === 'ACCOUNT') {
          for (const row of sheet.rows) {
            const existing = existingAccounts.find(
              (a) => norm(a.software) === norm(row.software) && norm(a.username) === norm(row.username)
            );

            const incomingPassword = parseImportedAccountPassword(row.password);
            const sealedPassword = incomingPassword ? await sealSecret(incomingPassword) : '';

            if (existing) {
              if (strategy === 'skip') {
                continue;
              } else if (strategy === 'update') {
                existing.software = row.software;
                existing.username = row.username;
                if (sealedPassword) existing.password = sealedPassword;
                if (row.link) existing.link = row.link;
                if (row.note) existing.note = row.note;
                existing.updatedAt = now;
                changedAccounts.set(existing.id, existing);
                importedAccounts++;
                continue;
              }
            }

            const created: AccountItem = {
              id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
              stt: row.stt,
              software: row.software,
              username: row.username,
              password: sealedPassword,
              link: row.link,
              note: row.note,
              createdAt: now,
              updatedAt: now,
            };
            changedAccounts.set(created.id, created);
            existingAccounts.push(created);
            importedAccounts++;
          }

        } else if (sheet.targetDataset === 'STORE') {
          for (const row of sheet.rows) {
            const existing = existingStores.find(
              (s) => norm(s.storeCode) === norm(row.storeCode)
            );

            if (existing) {
              if (strategy === 'skip') {
                continue;
              } else if (strategy === 'update') {
                existing.address = row.address;
                if (row.googleMaps) existing.googleMaps = row.googleMaps;
                if (row.type) existing.type = row.type;
                existing.updatedAt = now;
                changedStores.set(existing.id, existing);
                importedStores++;
                continue;
              }
            }

            const created: StoreItem = {
              id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
              storeCode: row.storeCode,
              address: row.address,
              googleMaps: row.googleMaps,
              type: row.type,
              createdAt: now,
              updatedAt: now,
            };
            changedStores.set(created.id, created);
            existingStores.push(created);
            importedStores++;
          }

        } else if (sheet.targetDataset === 'NOTE' || sheet.targetDataset === 'TODO') {
          const isTodo = sheet.targetDataset === 'TODO';
          for (const row of sheet.rows) {
            const key = noteImportKey(row.title, isTodo);
            const matches = notesIndex.get(key) ?? [];
            const existing = matches[0];
            const body = isTodo ? row.checklistContent : row.content;
            // Masked values and oversized cells are never meaningful new notes.
            if (isMaskedNoteImport(row)) { skippedNotes.masked++; continue; }
            if (row.noteImportTooLong || String(body ?? '').length > MAX_EXCEL_NOTE_TEXT || String(row.title ?? '').length > 200) {
              skippedNotes.tooLong++; continue;
            }
            if (strategy === 'update') {
              const protection = noteImportProtection(row, matches, isTodo);
              if (protection) { skippedNotes[protection]++; continue; }
            }

            const htmlContent = isTodo
              ? '<p><br></p>'
              : row.content
              ? row.content
                  .split(/\r?\n/)
                  .map((line: string) => `<p>${escapeHtmlText(line) || '<br>'}</p>`)
                  .join('')
              : '<p><br></p>';

            if (existing) {
              if (strategy === 'skip') {
                continue;
              } else if (strategy === 'update') {
                // A round trip with unchanged visible text preserves original HTML/media.
                const unchangedNoteBody = !isTodo && row.content === formatNotePlainContentForExcel(existing);
                existing.title = row.title;
                if (!unchangedNoteBody) {
                  if (isTodo) {
                    existing.checklistContent = row.checklistContent || existing.checklistContent;
                  } else {
                    existing.content = htmlContent;
                    if (Array.isArray(row.tags) && row.tags.length > 0) existing.tags = row.tags;
                  }
                }
                existing.color = row.color || existing.color;
                existing.pinned = Boolean(row.pinned);
                existing.updatedAt = now;
                changedNotes.set(existing.id, existing);
                if (isTodo) importedTodos++;
                else importedNotes++;
                continue;
              }
            }

            const created: QuickNoteItem = {
              id:
                typeof crypto !== 'undefined' && crypto.randomUUID
                  ? crypto.randomUUID()
                  : `${isTodo ? 'todo' : 'note'}-${Date.now()}-${Math.random()}`,
              title: row.title,
              content: htmlContent,
              checklistContent: isTodo ? row.checklistContent || '' : '',
              noteType: isTodo ? 'checklist' : 'note',
              tags: isTodo ? [] : row.tags || [],
              color: row.color || (isTodo ? 'blue' : 'amber'),
              pinned: Boolean(row.pinned),
              createdAt: now,
              updatedAt: now,
            };
            changedNotes.set(created.id, created);
            notesIndex.set(key, [...matches, created]);
            if (isTodo) importedTodos++;
            else importedNotes++;
          }

        }
      }
      await idbMutateStoresAtomic({
        [STORES.LINKS]: { puts: [...changedLinks.values()] },
        [STORES.ACCOUNTS]: { puts: [...changedAccounts.values()] },
        [STORES.STORES]: { puts: [...changedStores.values()] },
        [STORES.NOTES]: {
          puts: [...changedNotes.values()],
          checks: [...changedNotes.keys()].filter(id => originalNotes.has(id)).map(id => {
            const original = originalNotes.get(id)!;
            // Compare the original revision and PIN/body fields within the write
            // transaction; a late lock/edit in another tab aborts all sheets.
            return { id, test: (value: unknown) => {
              const latest = value as QuickNoteItem | undefined;
              return Boolean(latest && !isProtectedExcelNote(latest) &&
                latest.updatedAt === original.updatedAt && latest.title === original.title &&
                latest.content === original.content && latest.checklistContent === original.checklistContent);
            } };
          }),
        },
      });

      if (importedNotes > 0 || importedTodos > 0) {
        try {
          const refreshedNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
          noteService.saveLocalStorageNotesDirect(refreshedNotes);
          await useNoteStore.getState().loadNotes();
        } catch (err) { logRecoveredError('excelService', err); }
      }

      notifyCrossTabStorageChange(['links', 'accounts', 'stores', 'notes']);

      await dataService.logActivity(
        'import',
        'ALL',
        'import-excel',
        `Import Excel hoàn tất: ${importedLinks} links, ${importedAccounts} tài khoản, ${importedStores} cửa hàng, ${importedNotes} ghi chú, ${importedTodos} to-do`
      );

      return { importedLinks, importedAccounts, importedStores, importedNotes, importedTodos, skippedNotes };
    });
  }

  // ==================== EXPORT EXCEL (APPLE HIG EXECUTIVE STANDARD) ====================
  // Export single dataset to .xlsx with Buyo logo, Apple HIG layout, auto-fit wrap & filters
  async exportDataset(dataset: 'LINK' | 'ACCOUNT' | 'STORE', options: { maskPasswords?: boolean } = {}): Promise<void> {
    const wb = XLSX.utils.book_new();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const timestampText = `Xuất lúc ${formatExportTimestamp()}`;
    const T = APPLE_EXCEL_TOKENS;

    if (dataset === 'LINK') {
      const items = await dataService.getLinks();
      const columns = ['STT', 'Hạng mục', 'Đường dẫn (Link)', 'Danh mục', 'Ghi chú', 'Yêu thích', 'Ngày tạo'];
      const exportRows = items.map((item, idx) => ({
        STT: item.stt ?? idx + 1,
        'Hạng mục': shieldFormula(item.hangMuc),
        'Đường dẫn (Link)': shieldFormula(item.link || ''),
        'Danh mục': shieldFormula(item.category || 'Chung'),
        'Ghi chú': shieldFormula(item.note || ''),
        'Yêu thích': item.favorite ? 'Có' : 'Không',
        'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
      }));
      const ws = buildAppleWorksheet({
        rows: exportRows,
        columns,
        subtitle: 'Danh mục Liên kết & Lối tắt • Buyo',
        badgeText: `${items.length} liên kết`,
        timestampText,
        colRules: {
          STT: { min: 10, max: 11 },
          'Hạng mục': { min: 28, max: 44 },
          'Đường dẫn (Link)': { min: 38, max: 62 },
          'Danh mục': { min: 16, max: 24 },
          'Ghi chú': { min: 28, max: 52 },
          'Yêu thích': { min: 13, max: 16 },
          'Ngày tạo': { min: 14, max: 18 },
        },
      });
      XLSX.utils.book_append_sheet(wb, ws, 'LINK');
      const bytes = await buildAppleWorkbookBytes(
        wb,
        [{ freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.LINK, hideGridLines: true, landscape: true, embedLogo: true }],
        { title: 'Buyo - Danh mục Liên kết' }
      );
      await triggerXlsxDownload(bytes, `Buyo_LienKet_${dateStamp}.xlsx`);
    } else if (dataset === 'ACCOUNT') {
      const maskPasswords = options.maskPasswords ?? DEFAULT_MASK_PASSWORDS;
      const items = await dataService.getAccounts();
      const columns = ['STT', 'Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Đường dẫn', 'Ghi chú'];
      const exportRows = items.map((item, idx) => ({
        STT: item.stt ?? idx + 1,
        'Phần mềm': shieldFormula(item.software),
        'Tên đăng nhập': shieldFormula(item.username),
        'Mật khẩu': shieldFormula(maskPasswords ? MASKED_ACCOUNT_PASSWORD_PLACEHOLDER : (item.password || '')),
        'Đường dẫn': shieldFormula(item.link || ''),
        'Ghi chú': shieldFormula(item.note || ''),
      }));
      const ws = buildAppleWorksheet({
        rows: exportRows,
        columns,
        subtitle: 'Két bảo mật Tài khoản Phần mềm • Buyo',
        badgeText: `${items.length} tài khoản • ${maskPasswords ? 'Mật khẩu đã ẩn' : 'Hiển thị mật khẩu'}`,
        timestampText,
        colRules: {
          STT: { min: 10, max: 11 },
          'Phần mềm': { min: 24, max: 38 },
          'Tên đăng nhập': { min: 24, max: 36 },
          'Mật khẩu': { min: 18, max: 28 },
          'Đường dẫn': { min: 38, max: 58 },
          'Ghi chú': { min: 30, max: 54 },
        },
      });
      XLSX.utils.book_append_sheet(wb, ws, 'ACCOUNT');
      const bytes = await buildAppleWorkbookBytes(
        wb,
        [{ freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.ACCOUNT, hideGridLines: true, landscape: true, embedLogo: true }],
        { title: 'Buyo - Tài khoản Phần mềm' }
      );
      await triggerXlsxDownload(bytes, `Buyo_TaiKhoan_${dateStamp}.xlsx`);
    } else if (dataset === 'STORE') {
      const items = await dataService.getStores();
      const columns = ['STT', 'Mã cửa hàng', 'Địa chỉ', 'Google Maps', 'Loại cửa hàng'];
      const exportRows = items.map((item, idx) => ({
        STT: idx + 1,
        'Mã cửa hàng': shieldFormula(item.storeCode),
        'Địa chỉ': shieldFormula(item.address),
        'Google Maps': shieldFormula(item.googleMaps || ''),
        'Loại cửa hàng': shieldFormula(item.type || 'Standard'),
      }));
      const ws = buildAppleWorksheet({
        rows: exportRows,
        columns,
        subtitle: 'Danh sách Cửa hàng & Chi nhánh • Buyo',
        badgeText: `${items.length} chi nhánh`,
        timestampText,
        colRules: {
          STT: { min: 10, max: 11 },
          'Mã cửa hàng': { min: 16, max: 22 },
          'Địa chỉ': { min: 42, max: 66 },
          'Google Maps': { min: 36, max: 58 },
          'Loại cửa hàng': { min: 18, max: 24 },
        },
      });
      XLSX.utils.book_append_sheet(wb, ws, 'DS CH');
      const bytes = await buildAppleWorkbookBytes(
        wb,
        [{ freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.STORE, hideGridLines: true, landscape: true, embedLogo: true }],
        { title: 'Buyo - Danh sách Cửa hàng' }
      );
      await triggerXlsxDownload(bytes, `Buyo_CuaHang_${dateStamp}.xlsx`);
    }

    await dataService.logActivity('export', dataset, 'export-single', `Xuất Excel tập dữ liệu: ${dataset}`);
  }

  // Download Apple HIG template file for offline data entry
  async downloadTemplate(): Promise<void> {
    const wb = XLSX.utils.book_new();
    const timestampText = `Mẫu chuẩn • ${formatExportTimestamp()}`;
    const T = APPLE_EXCEL_TOKENS;

    const sampleLinks = [
      { STT: 1, 'Hạng mục': 'Hệ thống ERP Nội Bộ', 'Đường dẫn (Link)': 'https://erp.company.com', 'Danh mục': 'ERP & Kế toán', 'Ghi chú': 'Hệ thống ERP nhập chứng từ' },
      { STT: 2, 'Hạng mục': 'Báo cáo Thu Mua', 'Đường dẫn (Link)': 'https://docs.google.com/spreadsheets/', 'Danh mục': 'Báo cáo', 'Ghi chú': 'File theo dõi tiến độ' },
    ];
    const wsLinks = buildAppleWorksheet({
      rows: sampleLinks,
      columns: ['STT', 'Hạng mục', 'Đường dẫn (Link)', 'Danh mục', 'Ghi chú'],
      subtitle: 'Mẫu nhập liệu Liên kết • Buyo',
      badgeText: 'Mẫu nhập liệu chuẩn',
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Hạng mục': { min: 28, max: 42 },
        'Đường dẫn (Link)': { min: 40, max: 60 },
        'Danh mục': { min: 18, max: 26 },
        'Ghi chú': { min: 32, max: 50 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsLinks, 'LINK');

    const sampleAccounts = [
      { STT: 1, 'Phần mềm': 'ERP Nội Bộ', 'Tên đăng nhập': 'thumua01', 'Mật khẩu': 'Example@2026', 'Đường dẫn': 'https://erp.company.com', 'Ghi chú': 'Tài khoản duyệt PO' },
    ];
    const wsAccs = buildAppleWorksheet({
      rows: sampleAccounts,
      columns: ['STT', 'Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Đường dẫn', 'Ghi chú'],
      subtitle: 'Mẫu nhập liệu Tài khoản Phần mềm • Buyo',
      badgeText: 'Mẫu nhập liệu chuẩn',
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Phần mềm': { min: 24, max: 36 },
        'Tên đăng nhập': { min: 24, max: 34 },
        'Mật khẩu': { min: 18, max: 26 },
        'Đường dẫn': { min: 38, max: 56 },
        'Ghi chú': { min: 28, max: 48 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsAccs, 'ACCOUNT');

    const sampleStores = [
      { STT: 1, 'Mã cửa hàng': 'CN01', 'Địa chỉ': '123 Đường Mẫu, Quận 1, TP. Hồ Chí Minh', 'Google Maps': 'https://maps.google.com/?q=Ho+Chi+Minh', 'Loại cửa hàng': 'Standard' },
      { STT: 2, 'Mã cửa hàng': 'CN02', 'Địa chỉ': '456 Đường Mẫu, Quận 3, TP. Hồ Chí Minh', 'Google Maps': 'https://maps.google.com/?q=Ho+Chi+Minh', 'Loại cửa hàng': 'Standard' },
    ];
    const wsStores = buildAppleWorksheet({
      rows: sampleStores,
      columns: ['STT', 'Mã cửa hàng', 'Địa chỉ', 'Google Maps', 'Loại cửa hàng'],
      subtitle: 'Mẫu nhập liệu Cửa hàng & Chi nhánh • Buyo',
      badgeText: 'Mẫu nhập liệu chuẩn',
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Mã cửa hàng': { min: 16, max: 22 },
        'Địa chỉ': { min: 42, max: 62 },
        'Google Maps': { min: 38, max: 56 },
        'Loại cửa hàng': { min: 18, max: 24 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsStores, 'DS CH');

    const bytes = await buildAppleWorkbookBytes(
      wb,
      [
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.LINK, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.ACCOUNT, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.STORE, hideGridLines: true, landscape: true, embedLogo: true },
      ],
      { title: 'Buyo - Mẫu nhập liệu chuẩn' }
    );
    await triggerXlsxDownload(bytes, 'Buyo_Template_Mau.xlsx');
  }

  // Export full workspace to a multi-sheet Apple HIG workbook with Executive Cover + Logo
  async exportFullWorkspace(options: { maskPasswords?: boolean } = {}): Promise<void> {
    const wb = XLSX.utils.book_new();
    const T = APPLE_EXCEL_TOKENS;

    const [links, accounts, stores, allNotes] = await Promise.all([
      dataService.getLinks(),
      dataService.getAccounts(),
      dataService.getStores(),
      noteService.getAllNotes().catch(() => []),
    ]);

    const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
    const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');
    const maskPasswords = options.maskPasswords ?? DEFAULT_MASK_PASSWORDS;

    const exportDateStr = formatExportTimestamp();
    const timestampText = `Xuất lúc ${exportDateStr}`;
    const totalRecords = links.length + accounts.length + stores.length + textNotes.length + todoNotes.length;

    const companyProfile = getCompanyProfile();
    const hasCompany = hasCompanyProfile(companyProfile);
    const companySummaryRows = hasCompany
      ? [
          ...(companyProfile.companyName
            ? [
                {
                  'DANH MỤC HỆ THỐNG': 'Đơn vị / Doanh nghiệp',
                  'THÔNG SỐ / SỐ LƯỢNG': shieldFormula(companyProfile.companyName),
                  'CHI TIẾT & HƯỚNG DẪN': 'Tên doanh nghiệp hiển thị trên đầu trang báo cáo Excel',
                },
              ]
            : []),
          ...(companyProfile.taxCode
            ? [
                {
                  'DANH MỤC HỆ THỐNG': 'Mã số thuế',
                  'THÔNG SỐ / SỐ LƯỢNG': shieldFormula(companyProfile.taxCode),
                  'CHI TIẾT & HƯỚNG DẪN': 'Mã số thuế doanh nghiệp được thiết lập trong Cài đặt Buyo',
                },
              ]
            : []),
          ...(companyProfile.representative
            ? [
                {
                  'DANH MỤC HỆ THỐNG': 'Người đại diện',
                  'THÔNG SỐ / SỐ LƯỢNG': shieldFormula(companyProfile.representative),
                  'CHI TIẾT & HƯỚNG DẪN': 'Người đại diện pháp luật / phụ trách đơn vị',
                },
              ]
            : []),
          ...(companyProfile.phone
            ? [
                {
                  'DANH MỤC HỆ THỐNG': 'Số điện thoại',
                  'THÔNG SỐ / SỐ LƯỢNG': shieldFormula(companyProfile.phone),
                  'CHI TIẾT & HƯỚNG DẪN': 'Số điện thoại liên hệ của doanh nghiệp',
                },
              ]
            : []),
          ...(companyProfile.taxAddress
            ? [
                {
                  'DANH MỤC HỆ THỐNG': 'Địa chỉ thuế',
                  'THÔNG SỐ / SỐ LƯỢNG': shieldFormula(companyProfile.taxAddress),
                  'CHI TIẾT & HƯỚNG DẪN': 'Địa chỉ đăng ký kinh doanh / xuất hoá đơn thuế',
                },
              ]
            : []),
        ]
      : [
          {
            'DANH MỤC HỆ THỐNG': 'Ứng dụng & Hệ sinh thái',
            'THÔNG SỐ / SỐ LƯỢNG': 'Buyo • Gọn việc trọn nhịp',
            'CHI TIẾT & HƯỚNG DẪN': 'Báo cáo dữ liệu nội bộ doanh nghiệp chuẩn Apple HIG, xuất trực tiếp từ Buyo',
          },
        ];

    // Sheet 1: TỔNG QUAN (Executive Summary & Index)
    const summaryColumns = ['DANH MỤC HỆ THỐNG', 'THÔNG SỐ / SỐ LƯỢNG', 'CHI TIẾT & HƯỚNG DẪN'];
    const summaryRows = [
      ...companySummaryRows,
      {
        'DANH MỤC HỆ THỐNG': 'Thời gian trích xuất dữ liệu',
        'THÔNG SỐ / SỐ LƯỢNG': exportDateStr,
        'CHI TIẾT & HƯỚNG DẪN': 'Thời gian tạo tệp theo đồng hồ hệ thống thiết bị',
      },
      {
        'DANH MỤC HỆ THỐNG': 'Chế độ bảo mật mật khẩu',
        'THÔNG SỐ / SỐ LƯỢNG': maskPasswords ? 'Đã ẩn (••••••••)' : 'Hiển thị nguyên bản',
        'CHI TIẾT & HƯỚNG DẪN': 'Lưu trữ IndexedDB cục bộ, không đồng bộ dữ liệu mật khẩu lên đám mây',
      },
      {
        'DANH MỤC HỆ THỐNG': '',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': 'TỔNG HỢP 5 PHÂN HỆ DỮ LIỆU',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': '1. Lối tắt Liên kết (Sheet: LINK)',
        'THÔNG SỐ / SỐ LƯỢNG': `${links.length} liên kết`,
        'CHI TIẾT & HƯỚNG DẪN': 'Danh mục đường dẫn ERP, Báo cáo, Drive, Portal, Form mẫu nội bộ',
      },
      {
        'DANH MỤC HỆ THỐNG': '2. Két bảo mật Tài khoản (Sheet: ACCOUNT)',
        'THÔNG SỐ / SỐ LƯỢNG': `${accounts.length} tài khoản`,
        'CHI TIẾT & HƯỚNG DẪN': 'Thông tin tài khoản phần mềm tác nghiệp doanh nghiệp (ERP, SAP, POS, Portal...)',
      },
      {
        'DANH MỤC HỆ THỐNG': '3. Danh mục Cửa hàng (Sheet: DS CH)',
        'THÔNG SỐ / SỐ LƯỢNG': `${stores.length} chi nhánh`,
        'CHI TIẾT & HƯỚNG DẪN': 'Tra cứu mã chi nhánh/cửa hàng, địa chỉ thực tế và vị trí Google Maps',
      },
      {
        'DANH MỤC HỆ THỐNG': '4. Ghi chú Cá nhân (Sheet: GHI CHÚ)',
        'THÔNG SỐ / SỐ LƯỢNG': `${textNotes.length} ghi chú`,
        'CHI TIẾT & HƯỚNG DẪN': 'Nội dung ghi chép nhanh, màu sắc, ghim và thẻ phân loại',
      },
      {
        'DANH MỤC HỆ THỐNG': '5. Danh sách Việc cần làm (Sheet: VIỆC CẦN LÀM)',
        'THÔNG SỐ / SỐ LƯỢNG': `${todoNotes.length} danh sách to-do`,
        'CHI TIẾT & HƯỚNG DẪN': 'Các đầu việc to-do checklist, nhắc nhở và tiến độ thực hiện',
      },
      {
        'DANH MỤC HỆ THỐNG': '',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': 'HƯỚNG DẪN SỬ DỤNG VÀ THAO TÁC',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': '1. Chuyển đổi nhanh giữa các bảng',
        'THÔNG SỐ / SỐ LƯỢNG': 'Nhấp vào các Tab phía dưới',
        'CHI TIẾT & HƯỚNG DẪN': 'Mỗi phân hệ được mã màu tab riêng: LINK • ACCOUNT • DS CH • GHI CHÚ • VIỆC CẦN LÀM',
      },
      {
        'DANH MỤC HỆ THỐNG': '2. Bộ lọc & cố định tiêu đề',
        'THÔNG SỐ / SỐ LƯỢNG': 'AutoFilter + Freeze Panes',
        'CHI TIẾT & HƯỚNG DẪN': 'Dòng tiêu đề cố định khi cuộn trang, hỗ trợ lọc và sắp xếp trực tiếp',
      },
      {
        'DANH MỤC HỆ THỐNG': '3. Sẵn sàng in ấn & chia sẻ',
        'THÔNG SỐ / SỐ LƯỢNG': 'Khổ ngang vừa 1 trang',
        'CHI TIẾT & HƯỚNG DẪN': 'Tự động xuống dòng, không cắt chữ, có liên kết bấm trực tiếp trên URL',
      },
      {
        'DANH MỤC HỆ THỐNG': '4. Tương thích Import ngược',
        'THÔNG SỐ / SỐ LƯỢNG': '100% Tương thích',
        'CHI TIẾT & HƯỚNG DẪN': 'Tải lại tệp này vào mục Excel Hub của Buyo bất cứ lúc nào',
      },
    ];
    const wsSummary = buildAppleWorksheet({
      rows: summaryRows,
      columns: summaryColumns,
      subtitle: 'Báo cáo Tổng quan Dữ liệu • Buyo',
      badgeText: `Tổng cộng ${totalRecords} mục dữ liệu`,
      timestampText,
      isSummarySheet: true,
      colRules: {
        'DANH MỤC HỆ THỐNG': { min: 42, max: 50 },
        'THÔNG SỐ / SỐ LƯỢNG': { min: 28, max: 36 },
        'CHI TIẾT & HƯỚNG DẪN': { min: 62, max: 82 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsSummary, 'TỔNG QUAN');

    // Sheet 2: LINK
    const linkRows = links.map((item, idx) => ({
      STT: item.stt ?? idx + 1,
      'Hạng mục': shieldFormula(item.hangMuc),
      'Đường dẫn (Link)': shieldFormula(item.link || ''),
      'Danh mục': shieldFormula(item.category || 'Chung'),
      'Ghi chú': shieldFormula(item.note || ''),
      'Yêu thích': item.favorite ? 'Có' : 'Không',
      'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
    }));
    const wsLinks = buildAppleWorksheet({
      rows: linkRows,
      columns: ['STT', 'Hạng mục', 'Đường dẫn (Link)', 'Danh mục', 'Ghi chú', 'Yêu thích', 'Ngày tạo'],
      subtitle: 'Danh mục Liên kết & Lối tắt • Buyo',
      badgeText: `${links.length} liên kết`,
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Hạng mục': { min: 28, max: 44 },
        'Đường dẫn (Link)': { min: 38, max: 62 },
        'Danh mục': { min: 16, max: 24 },
        'Ghi chú': { min: 28, max: 52 },
        'Yêu thích': { min: 13, max: 16 },
        'Ngày tạo': { min: 14, max: 18 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsLinks, 'LINK');

    // Sheet 3: ACCOUNT
    const accRows = accounts.map((item, idx) => ({
      STT: item.stt ?? idx + 1,
      'Phần mềm': shieldFormula(item.software),
      'Tên đăng nhập': shieldFormula(item.username),
      'Mật khẩu': shieldFormula(maskPasswords ? MASKED_ACCOUNT_PASSWORD_PLACEHOLDER : (item.password || '')),
      'Đường dẫn': shieldFormula(item.link || ''),
      'Ghi chú': shieldFormula(item.note || ''),
    }));
    const wsAccs = buildAppleWorksheet({
      rows: accRows,
      columns: ['STT', 'Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Đường dẫn', 'Ghi chú'],
      subtitle: 'Két bảo mật Tài khoản Phần mềm • Buyo',
      badgeText: `${accounts.length} tài khoản • ${maskPasswords ? 'Mật khẩu đã ẩn' : 'Hiển thị mật khẩu'}`,
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Phần mềm': { min: 24, max: 38 },
        'Tên đăng nhập': { min: 24, max: 36 },
        'Mật khẩu': { min: 18, max: 28 },
        'Đường dẫn': { min: 38, max: 58 },
        'Ghi chú': { min: 30, max: 54 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsAccs, 'ACCOUNT');

    // Sheet 4: DS CH
    const storeRows = stores.map((item, idx) => ({
      STT: idx + 1,
      'Mã cửa hàng': shieldFormula(item.storeCode),
      'Địa chỉ': shieldFormula(item.address),
      'Google Maps': shieldFormula(item.googleMaps || ''),
      'Loại cửa hàng': shieldFormula(item.type || 'Standard'),
    }));
    const wsStores = buildAppleWorksheet({
      rows: storeRows,
      columns: ['STT', 'Mã cửa hàng', 'Địa chỉ', 'Google Maps', 'Loại cửa hàng'],
      subtitle: 'Danh sách Cửa hàng & Chi nhánh • Buyo',
      badgeText: `${stores.length} chi nhánh`,
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Mã cửa hàng': { min: 16, max: 22 },
        'Địa chỉ': { min: 42, max: 66 },
        'Google Maps': { min: 36, max: 58 },
        'Loại cửa hàng': { min: 18, max: 24 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsStores, 'DS CH');

    // Sheet 5: GHI CHÚ
    const noteRows = textNotes.map((item, idx) => ({
      STT: idx + 1,
      'Tiêu đề': shieldFormula(item.title || 'Ghi chú không tên'),
      'Nội dung': shieldFormula(formatNotePlainContentForExcel(item)),
      'Thẻ (Tags)': shieldFormula(formatNoteTagsForExcel(item)),
      'Màu sắc': shieldFormula(item.color || 'amber'),
      'Đã ghim': item.pinned ? 'Có' : 'Không',
      'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
      'Ngày cập nhật': item.updatedAt ? new Date(item.updatedAt).toLocaleDateString('vi-VN') : '',
    }));
    const wsNotes = buildAppleWorksheet({
      rows: noteRows,
      columns: ['STT', 'Tiêu đề', 'Nội dung', 'Thẻ (Tags)', 'Màu sắc', 'Đã ghim', 'Ngày tạo', 'Ngày cập nhật'],
      subtitle: 'Ghi chú Cá nhân & Nghiệp vụ • Buyo',
      badgeText: `${textNotes.length} ghi chú`,
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Tiêu đề': { min: 26, max: 40 },
        'Nội dung': { min: 44, max: 72 },
        'Thẻ (Tags)': { min: 16, max: 28 },
        'Màu sắc': { min: 12, max: 16 },
        'Đã ghim': { min: 12, max: 15 },
        'Ngày tạo': { min: 14, max: 18 },
        'Ngày cập nhật': { min: 15, max: 18 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsNotes, 'GHI CHÚ');

    // Sheet 6: VIỆC CẦN LÀM (TO-DO)
    const todoRows = todoNotes.map((item, idx) => ({
      STT: idx + 1,
      'Tiêu đề': shieldFormula(item.title || 'Danh sách việc'),
      'Danh sách việc (Checklist)': shieldFormula(
        formatTodoChecklistForExcel(item)
      ),
      'Nhắc nhở': shieldFormula(formatTodoReminderForExcel(item)),
      'Màu sắc': shieldFormula(item.color || 'blue'),
      'Đã ghim': item.pinned ? 'Có' : 'Không',
      'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
      'Ngày cập nhật': item.updatedAt ? new Date(item.updatedAt).toLocaleDateString('vi-VN') : '',
    }));
    const wsTodos = buildAppleWorksheet({
      rows: todoRows,
      columns: ['STT', 'Tiêu đề', 'Danh sách việc (Checklist)', 'Nhắc nhở', 'Màu sắc', 'Đã ghim', 'Ngày tạo', 'Ngày cập nhật'],
      subtitle: 'Danh sách Việc cần làm & Nhắc nhở • Buyo',
      badgeText: `${todoNotes.length} danh sách to-do`,
      timestampText,
      colRules: {
        STT: { min: 10, max: 11 },
        'Tiêu đề': { min: 26, max: 40 },
        'Danh sách việc (Checklist)': { min: 44, max: 72 },
        'Nhắc nhở': { min: 20, max: 28 },
        'Màu sắc': { min: 12, max: 16 },
        'Đã ghim': { min: 12, max: 15 },
        'Ngày tạo': { min: 14, max: 18 },
        'Ngày cập nhật': { min: 15, max: 18 },
      },
    });
    XLSX.utils.book_append_sheet(wb, wsTodos, 'VIỆC CẦN LÀM');

    const fileName = `Buyo_Backup_${new Date().toISOString().slice(0, 10)}.xlsx`;
    const bytes = await buildAppleWorkbookBytes(
      wb,
      [
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.OVERVIEW, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.LINK, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.ACCOUNT, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.STORE, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.NOTE, hideGridLines: true, landscape: true, embedLogo: true },
        { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: T.tabColors.TODO, hideGridLines: true, landscape: true, embedLogo: true },
      ],
      { title: 'Buyo - Báo cáo Tổng hợp Dữ liệu' }
    );
    await triggerXlsxDownload(bytes, fileName);

    await dataService.logActivity(
      'export',
      'ALL',
      'export-all',
      'Xuất toàn bộ Workspace ra file Excel đa sheet chuẩn Apple HIG'
    );
  }
}

export const excelService = new ExcelService();
