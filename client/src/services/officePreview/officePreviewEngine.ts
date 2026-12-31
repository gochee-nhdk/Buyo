/**
 * Buyo Unified Office High-Fidelity Preview Engine
 * Central router, security gate, Web Worker pool, bounded LRU cache,
 * cancellation handling, and opt-in remote conversion adapter boundary.
 */

import { parseCsvBuffer, parseExcelWorkbookBuffer } from './excelParser';
import {
  getOfficeFamily,
  normalizeOfficeFormat,
  validateOfficeBuffer,
} from './officeSecurity';
import { parsePptxBuffer } from './pptxParser';
import { inspectDocxMetadata, clearWordRenderCache } from './wordPreview';
import type {
  ExcelParsedSheet,
  ExcelSheetMeta,
  ExcelWorkbookPreview,
  OfficeFormat,
  OfficePreviewErrorPayload,
  OfficePreviewResult,
  PreviewDiagnostic,
  PreviewErrorCode,
  RemoteConversionAdapter,
} from './types';

const CACHE_MAX_ENTRIES = 6;
const deviceMemory = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
const lowMemoryDevice = Boolean(deviceMemory && deviceMemory < 4);
const CACHE_MAX_BYTES = (lowMemoryDevice ? 64 : 112) * 1024 * 1024;
const SHEET_CACHE_MAX_BYTES = (lowMemoryDevice ? 32 : 64) * 1024 * 1024;
const sheetWeights = new WeakMap<ExcelParsedSheet, number>();

function sheetWeight(sheet: ExcelParsedSheet): number {
  const known = sheetWeights.get(sheet);
  if (known !== undefined) return known;
  let bytes = 0;
  for (const row of sheet.rows) for (const cell of row) {
    if (cell) bytes += 160 + 2 * (cell.v.length + (cell.f?.length || 0));
  }
  sheetWeights.set(sheet, bytes);
  return bytes;
}

function previewWeight(result: OfficePreviewResult): number {
  if (result.kind === 'excel') return result.fileSizeBytes +
    Object.values(result.loadedSheets).reduce((sum, sheet) => sum + sheetWeight(sheet), 0);
  if (result.kind === 'word') return result.fileSizeBytes;
  if (result.kind === 'powerpoint') return result.fileSizeBytes;
  return 0;
}

/** Preserve active and additional sheets within budget; evicted sheets remain
 * available on demand from the original bytes, not silently truncated. */
export function limitExcelLoadedSheets(sheets: Record<number, ExcelParsedSheet>, active: number): Record<number, ExcelParsedSheet> {
  const result: Record<number, ExcelParsedSheet> = {};
  let bytes = 0;
  const ordered = [active, ...Object.keys(sheets).map(Number).filter(i => i !== active).reverse()];
  for (const idx of ordered) {
    const sheet = sheets[idx];
    if (!sheet) continue;
    const weight = sheetWeight(sheet);
    if (idx === active || bytes + weight <= SHEET_CACHE_MAX_BYTES) {
      result[idx] = sheet;
      bytes += weight;
    }
  }
  return result;
}
const previewCache = new Map<string, OfficePreviewResult>();

let workerRequestSeq = 0;

/**
 * Default Remote Conversion Adapter is DISABLED to guarantee Buyo's Local-First
 * zero-upload privacy model. A future self-hosted LibreOffice Headless PDF or
 * licensed ONLYOFFICE/Collabora backend can plug in here ONLY with explicit user consent.
 */
const disabledRemoteAdapter: RemoteConversionAdapter = {
  id: 'buyo-remote-disabled',
  displayName: 'Remote High-Fidelity Conversion (Tắt mặc định)',
  enabled: false,
  requiresExplicitUserConsent: true,
  async convertToPdf(_blob, _filename, { consentGranted }) {
    if (!consentGranted) {
      throw new Error('Người dùng chưa cho phép tải tài liệu lên máy chủ chuyển đổi.');
    }
    throw new Error('Dịch vụ chuyển đổi tài liệu từ xa chưa được kích hoạt trên hệ thống Buyo.');
  },
};

export function getRemoteConversionAdapter(): RemoteConversionAdapter {
  return disabledRemoteAdapter;
}

function buildErrorPayload(
  errorCode: PreviewErrorCode,
  message: string,
  diagnostics: PreviewDiagnostic[] = []
): OfficePreviewErrorPayload {
  const metaMap: Record<PreviewErrorCode, { title: string; suggestion: string }> = {
    FILE_TOO_LARGE: {
      title: 'Tệp vượt ngưỡng xem trước trên trình duyệt',
      suggestion: 'Nhấn Tải xuống ở góc trên để mở trực tiếp bằng Microsoft Office trên máy.',
    },
    ENCRYPTED_PASSWORD_PROTECTED: {
      title: 'Tệp được bảo vệ bằng mật khẩu',
      suggestion: 'Buyo không lưu hoặc giải mã mật khẩu Office. Hãy tải tệp về để mở.',
    },
    CORRUPT_ARCHIVE: {
      title: 'Tệp Office bị hỏng cấu trúc',
      suggestion: 'Kiểm tra lại tệp gốc hoặc tải xuống để thử khôi phục trong Microsoft Office.',
    },
    SECURITY_BLOCKED_ZIP_BOMB: {
      title: 'Đã chặn tệp vì lý do bảo vệ bộ nhớ',
      suggestion: 'Cấu trúc nén vượt ngưỡng an toàn (ZIP Bomb). Chỉ mở tệp từ nguồn tin cậy.',
    },
    SECURITY_BLOCKED_ZIP_SLIP: {
      title: 'Đã chặn tệp vì đường dẫn nội bộ không an toàn',
      suggestion: 'Phát hiện đường dẫn bất thường (ZIP Slip) bên trong gói nén.',
    },
    SECURITY_BLOCKED_XXE: {
      title: 'Đã chặn tệp vì chứa thực thể XML không an toàn',
      suggestion: 'Phát hiện khai báo DOCTYPE/ENTITY có nguy cơ XXE trong tài liệu.',
    },
    MAGIC_BYTE_MISMATCH: {
      title: 'Định dạng tệp không khớp phần mở rộng',
      suggestion: 'Tệp có thể bị đổi tên phần mở rộng sai hoặc không phải định dạng Office chuẩn.',
    },
    UNSUPPORTED_LEGACY_BINARY: {
      title: 'Định dạng Office cũ chưa hỗ trợ xem trực tiếp',
      suggestion: 'Tải xuống để mở bằng Microsoft Office, hoặc lưu lại dưới dạng .docx / .xlsx / .pptx.',
    },
    UNSUPPORTED_FORMAT: {
      title: 'Định dạng chưa được hỗ trợ xem trước',
      suggestion: 'Bạn vẫn có thể tải tệp gốc xuống thiết bị một cách an toàn.',
    },
    ABORTED: {
      title: 'Đã hủy nạp bản xem trước',
      suggestion: 'Đóng và mở lại tệp nếu bạn muốn xem tiếp.',
    },
    PARSE_FAILED: {
      title: 'Không thể dựng bản xem trước tài liệu',
      suggestion: 'Tệp vẫn nguyên vẹn trong kho lưu trữ. Hãy nhấn Tải xuống để mở bằng Microsoft Office.',
    },
  };

  const info = metaMap[errorCode] || metaMap.PARSE_FAILED;
  return {
    kind: 'error',
    errorCode,
    title: info.title,
    message,
    suggestion: info.suggestion,
    diagnostics,
    canDownloadOriginal: true,
  };
}

const fallbackBufferIds = new WeakMap<ArrayBuffer, number>();
let fallbackBufferSeq = 0;

/** Identity must cover every byte: same filename/size or equal prefixes do not identify a workbook. */
export async function computeCacheKey(buffer: ArrayBuffer, filename: string, format: OfficeFormat): Promise<string> {
  const size = buffer.byteLength;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      // Full SHA-256 is required to distinguish attachments with identical prefixes and length.
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `${format}:${size}:${hex}:${filename}`;
    } catch {
      // fallback below
    }
  }
  // Without Web Crypto, reuse only the same in-memory buffer identity, never a filename/length match.
  let id = fallbackBufferIds.get(buffer);
  if (id === undefined) {
    id = ++fallbackBufferSeq;
    fallbackBufferIds.set(buffer, id);
  }
  return `${format}:${size}:buffer-${id}:${filename}`;
}

function setCachedPreview(key: string, result: OfficePreviewResult): void {
  if (result.kind === 'error') return;
  if (previewCache.has(key)) {
    previewCache.delete(key);
  }
  previewCache.set(key, result);
  while (previewCache.size > CACHE_MAX_ENTRIES || [...previewCache.values()].reduce((sum, item) => sum + previewWeight(item), 0) > CACHE_MAX_BYTES) {
    const oldestKey = previewCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = previewCache.get(oldestKey);
    previewCache.delete(oldestKey);
    if (evicted && evicted !== result) disposeOfficePreview(evicted);
  }
}

export function disposeOfficePreview(result: OfficePreviewResult | null | undefined): void {
  if (!result) return;
  if (result.kind === 'powerpoint' && Array.isArray(result.objectUrls)) {
    for (const url of result.objectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
}

let previewCacheEpoch = 0;
const pendingWorkerAborts = new Set<() => void>();

export function clearOfficePreviewCache(): void {
  previewCacheEpoch++;
  for (const abort of [...pendingWorkerAborts]) abort();
  for (const val of previewCache.values()) {
    disposeOfficePreview(val);
  }
  previewCache.clear();
  clearWordRenderCache();
  terminateSharedExcelWorker();
}

if (typeof window !== 'undefined') window.addEventListener('buyo:clear-office-preview', clearOfficePreviewCache);

let sharedExcelWorker: Worker | null = null;
let sharedExcelWorkerIdleTimer: ReturnType<typeof setTimeout> | null = null;
const EXCEL_WORKER_IDLE_TTL_MS = 90_000;
let activeWorkerRequests = 0;

function terminateSharedExcelWorker(): void {
  if (sharedExcelWorkerIdleTimer !== null) {
    clearTimeout(sharedExcelWorkerIdleTimer);
    sharedExcelWorkerIdleTimer = null;
  }
  if (sharedExcelWorker) {
    try {
      sharedExcelWorker.terminate();
    } catch {
      // ignore
    }
    sharedExcelWorker = null;
  }
}

function scheduleExcelWorkerIdleReap(): void {
  if (sharedExcelWorkerIdleTimer !== null) {
    clearTimeout(sharedExcelWorkerIdleTimer);
  }
  if (activeWorkerRequests > 0) return;
  sharedExcelWorkerIdleTimer = setTimeout(() => {
    terminateSharedExcelWorker();
  }, EXCEL_WORKER_IDLE_TTL_MS);
}

function getOrCreateSharedExcelWorker(): Worker {
  if (!sharedExcelWorker) {
    sharedExcelWorker = new Worker(new URL('./excelPreview.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  if (sharedExcelWorkerIdleTimer !== null) {
    clearTimeout(sharedExcelWorkerIdleTimer);
    sharedExcelWorkerIdleTimer = null;
  }
  return sharedExcelWorker;
}

async function parseSpreadsheetWithWorker(
  buffer: ArrayBuffer,
  format: OfficeFormat,
  filename: string,
  sheetIndex: number,
  signal?: AbortSignal,
  workbookKey?: string
): Promise<{
  usedWorker: boolean;
  sheetMetas: ExcelSheetMeta[];
  activeSheet: ExcelParsedSheet;
  diagnostics: PreviewDiagnostic[];
}> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const canUseWorker =
    typeof Worker !== 'undefined' && typeof window !== 'undefined';

  if (canUseWorker) {
    try {
      const workerResult = await new Promise<{
        sheetMetas: ExcelSheetMeta[];
        activeSheet: ExcelParsedSheet;
        diagnostics: PreviewDiagnostic[];
      }>((resolve, reject) => {
        const worker = getOrCreateSharedExcelWorker();
        const reqId = ++workerRequestSeq;
        activeWorkerRequests++;
        let detached = false;

        const detach = () => {
          if (detached) return;
          detached = true;
          activeWorkerRequests--;
          pendingWorkerAborts.delete(onAbort);
          signal?.removeEventListener('abort', onAbort);
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          scheduleExcelWorkerIdleReap();
        };

        const onAbort = () => {
          detach();
          reject(new DOMException('Aborted', 'AbortError'));
        };

        const onMessage = (event: MessageEvent) => {
          const data = event.data;
          if (!data || data.id !== reqId) return;
          detach();
          if (data.ok) {
            resolve({
              sheetMetas: data.sheetMetas,
              activeSheet: data.activeSheet,
              diagnostics: data.diagnostics,
            });
          } else {
            reject(new Error(data.error || 'Worker parse failed'));
          }
        };

        const onError = (err: ErrorEvent) => {
          detach();
          terminateSharedExcelWorker();
          reject(new Error(err.message || 'Worker runtime error'));
        };

        pendingWorkerAborts.add(onAbort);
        signal?.addEventListener('abort', onAbort, { once: true });
        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', onError);

        // Transfer a copy; worker owns content-keyed LRU. Aborted responses,
        // interleaved files and worker eviction cannot desynchronize keys.
        try {
          const copy = buffer.slice(0);
          worker.postMessage({
            id: reqId,
            kind: format === 'csv' ? 'parse-csv' : 'parse-excel',
            workbookKey, buffer: copy, sheetIndex, filename,
          }, [copy]);
        } catch (err) {
          detach();
          reject(err);
        }
      });

      return { usedWorker: true, ...workerResult };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Never freeze browser UI by re-parsing a large failed workbook on the main thread.
      if (buffer.byteLength > 1024 * 1024) throw err;
    }
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (typeof window !== 'undefined' && buffer.byteLength > 1024 * 1024) {
    throw new Error('Large spreadsheet requires a Web Worker');
  }
  const parsed =
    format === 'csv'
      ? parseCsvBuffer(buffer, filename)
      : await parseExcelWorkbookBuffer(buffer, sheetIndex);

  return { usedWorker: false, ...parsed };
}

/**
 * Loads an additional Excel sheet on demand when user clicks another worksheet tab.
 */
export async function loadExcelSheetOnDemand(
  preview: ExcelWorkbookPreview,
  sheetIndex: number,
  filename: string,
  signal?: AbortSignal
): Promise<ExcelWorkbookPreview> {
  if (preview.loadedSheets[sheetIndex]) {
    return { ...preview, activeSheetIndex: sheetIndex };
  }
  if (!preview.sourceBuffer || !preview.sourceExt) {
    return { ...preview, activeSheetIndex: sheetIndex };
  }

  const workbookKey = preview.sourceCacheKey || await computeCacheKey(preview.sourceBuffer, filename, preview.sourceExt);
  const parsed = await parseSpreadsheetWithWorker(
    preview.sourceBuffer,
    preview.sourceExt,
    filename,
    sheetIndex,
    signal,
    workbookKey
  );

  const updatedMetas = preview.sheetMetas.map((m, i) =>
    i === sheetIndex ? { ...m, hasFormulas: parsed.activeSheet.hasFormulas } : m
  );

  const updatedPreview: ExcelWorkbookPreview = {
    ...preview,
    sheetMetas: updatedMetas,
    activeSheetIndex: sheetIndex,
    loadedSheets: limitExcelLoadedSheets({ ...preview.loadedSheets, [sheetIndex]: parsed.activeSheet }, sheetIndex),
  };

  // Sync newly loaded sheet back into previewCache so closing & reopening stays instant
  for (const [key, cached] of previewCache.entries()) {
    if (cached.kind === 'excel' && cached.sourceBuffer === preview.sourceBuffer) {
      setCachedPreview(key, updatedPreview);
      break;
    }
  }

  return updatedPreview;
}

/**
 * Main entry point: validates security, checks cache, and parses Word / Excel / PowerPoint locally.
 */
export async function loadOfficePreviewFromBuffer(
  buffer: ArrayBuffer,
  meta: { filename: string; ext?: string },
  options: { signal?: AbortSignal; skipCache?: boolean } = {}
): Promise<OfficePreviewResult> {
  const { signal, skipCache } = options;
  const epoch = previewCacheEpoch;
  const cancelled = () => signal?.aborted || epoch !== previewCacheEpoch;
  const format = normalizeOfficeFormat(meta.ext || meta.filename);
  const family = getOfficeFamily(format);

  if (cancelled()) {
    return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');
  }

  const security = validateOfficeBuffer(buffer, format);
  if (!security.ok) {
    return buildErrorPayload(
      security.errorCode || 'PARSE_FAILED',
      security.errorMessage || 'Không thể kiểm chứng an toàn tài liệu.',
      security.warnings
    );
  }

  const cacheKey = await computeCacheKey(buffer, meta.filename, format);
  if (cancelled()) return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');
  if (!skipCache && previewCache.has(cacheKey)) {
    const hit = previewCache.get(cacheKey)!;
    previewCache.delete(cacheKey);
    previewCache.set(cacheKey, hit);
    return hit;
  }

  try {
    if (family === 'word') {
      const wordResult = await inspectDocxMetadata(buffer, security.hasMacros);
      wordResult.diagnostics = [...security.warnings, ...wordResult.diagnostics];
      if (cancelled()) {
        disposeOfficePreview(wordResult);
        return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');
      }
      setCachedPreview(cacheKey, wordResult);
      return wordResult;
    }

    if (signal?.aborted) return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');

    if (family === 'excel') {
      const startedAt = performance.now();
      const workbookKey = cacheKey;
      const parsed = await parseSpreadsheetWithWorker(
        buffer,
        format,
        meta.filename,
        0,
        signal,
        workbookKey
      );
      const excelResult: ExcelWorkbookPreview = {
        kind: 'excel',
        engine:
          format === 'csv'
            ? 'csv-virtualized'
            : parsed.usedWorker
              ? 'xlsx-worker-virtualized'
              : 'xlsx-main-virtualized',
        fidelity: 'office_compatible',
        sheetMetas: parsed.sheetMetas,
        activeSheetIndex: 0,
        loadedSheets: { 0: parsed.activeSheet },
        hasMacros: security.hasMacros,
        fileSizeBytes: buffer.byteLength,
        parseTimeMs: Math.round(performance.now() - startedAt),
        diagnostics: [...security.warnings, ...parsed.diagnostics],
        sourceBuffer: buffer,
        sourceExt: format,
        sourceCacheKey: cacheKey,
      };
      if (cancelled()) {
        disposeOfficePreview(excelResult);
        return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');
      }
      setCachedPreview(cacheKey, excelResult);
      return excelResult;
    }

    if (family === 'powerpoint') {
      const pptxResult = await parsePptxBuffer(buffer, security.hasMacros);
      pptxResult.diagnostics = [...security.warnings, ...pptxResult.diagnostics];
      if (cancelled()) {
        disposeOfficePreview(pptxResult);
        return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');
      }
      setCachedPreview(cacheKey, pptxResult);
      return pptxResult;
    }

    return buildErrorPayload(
      'UNSUPPORTED_FORMAT',
      'Định dạng tệp chưa được hỗ trợ xem trước.'
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return buildErrorPayload('ABORTED', 'Đã hủy nạp bản xem trước.');
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'SECURITY_BLOCKED_XXE') {
      return buildErrorPayload(
        'SECURITY_BLOCKED_XXE',
        'Phát hiện khai báo XML không an toàn (DOCTYPE/ENTITY) bên trong tài liệu. Đã chặn xem trước.'
      );
    }
    if (msg === 'CORRUPT_ARCHIVE') {
      return buildErrorPayload(
        'CORRUPT_ARCHIVE',
        'Tệp OOXML thiếu thành phần lõi hoặc bị hỏng cấu trúc.'
      );
    }
    return buildErrorPayload(
      'PARSE_FAILED',
      'Không thể đọc cấu trúc tài liệu này trên trình duyệt. Vui lòng tải tệp gốc để mở bằng Microsoft Office.'
    );
  }
}

export { isOfficePreviewableExtension } from './officeSecurity';
