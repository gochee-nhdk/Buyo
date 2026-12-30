/**
 * Buyo Office Preview Security Gate
 * Validates magic bytes, ZIP central directory bounds (ZIP Bomb & ZIP Slip),
 * encryption/password protection, VBA macro presence, and XXE/DOCTYPE payloads
 * BEFORE any parser or renderer touches untrusted document bytes.
 */

import type {
  OfficeDocumentFamily,
  OfficeFormat,
  PreviewDiagnostic,
  SecurityValidationResult,
  ZipInspectionStats,
} from './types';

// Safe limits calibrated for real procurement & sales workbooks (including 41.4 MB+ Excel files)
export const OFFICE_MAX_BYTES: Record<OfficeDocumentFamily, number> = {
  word: 40 * 1024 * 1024, // 40 MiB
  excel: 100 * 1024 * 1024, // 100 MiB (supports 41.4 MB+ sales/procurement catalogs safely via Worker)
  powerpoint: 55 * 1024 * 1024, // 55 MiB
  pdf: 80 * 1024 * 1024, // 80 MiB
  unsupported: 25 * 1024 * 1024,
};

export const ZIP_LIMITS = {
  maxEntries: 4096,
  maxSingleEntryUncompressedBytes: 90 * 1024 * 1024, // 90 MiB for Word/PPTX
  maxSingleEntryUncompressedBytesExcel: 512 * 1024 * 1024, // 512 MiB for large Excel worksheet XML
  maxTotalUncompressedBytesWordPptx: 150 * 1024 * 1024, // 150 MiB
  maxTotalUncompressedBytesExcel: 640 * 1024 * 1024, // 640 MiB (large sharedStrings + sheet XML)
  maxCompressionRatio: 140,
  ratioCheckMinUncompressedBytes: 4 * 1024 * 1024, // only flag ratio bombs on >4 MiB entries
} as const;

const ZIP_EXTENSIONS = new Set<OfficeFormat>([
  'docx',
  'docm',
  'dotx',
  'dotm',
  'xlsx',
  'xlsm',
  'xlsb',
  'pptx',
  'pptm',
  'ppsx',
  'potx',
]);

const OLE2_LEGACY_EXTENSIONS = new Set<OfficeFormat>(['doc', 'xls', 'ppt']);

export function normalizeOfficeFormat(extOrFilename: string): OfficeFormat {
  const cleaned = extOrFilename.trim().toLowerCase();
  const dotIdx = cleaned.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleaned.slice(dotIdx + 1) : cleaned;
  switch (ext) {
    case 'tsv':
      return 'csv';
    case 'docx':
    case 'docm':
    case 'dotx':
    case 'dotm':
    case 'doc':
    case 'rtf':
    case 'xlsx':
    case 'xlsm':
    case 'xls':
    case 'xlsb':
    case 'csv':
    case 'pptx':
    case 'pptm':
    case 'ppsx':
    case 'potx':
    case 'ppt':
    case 'pdf':
      return ext;
    default:
      return 'unknown';
  }
}

/** The single source of truth for file-card dispatch and Office preview validation. PDF uses its own viewer. */
export function isOfficePreviewableExtension(ext: string): boolean {
  const format = normalizeOfficeFormat(ext);
  return format !== 'unknown' && format !== 'pdf';
}

export function getOfficeFamily(format: OfficeFormat): OfficeDocumentFamily {
  if (['docx', 'docm', 'dotx', 'dotm', 'doc', 'rtf'].includes(format)) return 'word';
  if (['xlsx', 'xlsm', 'xls', 'xlsb', 'csv'].includes(format)) return 'excel';
  if (['pptx', 'pptm', 'ppsx', 'potx', 'ppt'].includes(format)) return 'powerpoint';
  if (format === 'pdf') return 'pdf';
  return 'unsupported';
}

export function detectMagicKind(
  bytes: Uint8Array
): SecurityValidationResult['detectedKind'] {
  if (bytes.length >= 4) {
    // ZIP local file header (PK\x03\x04) or empty archive (PK\x05\x06)
    if (
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
        (bytes[2] === 0x05 && bytes[3] === 0x06))
    ) {
      return 'zip_ooxml';
    }
    // PDF (%PDF-)
    if (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    ) {
      return 'pdf';
    }
    // RTF ({\rtf)
    if (
      bytes[0] === 0x7b &&
      bytes[1] === 0x5c &&
      bytes[2] === 0x72 &&
      bytes[3] === 0x74
    ) {
      return 'rtf';
    }
  }
  if (bytes.length >= 8) {
    // OLE2 Compound Binary File (D0 CF 11 E0 A1 B1 1A E1)
    if (
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0 &&
      bytes[4] === 0xa1 &&
      bytes[5] === 0xb1 &&
      bytes[6] === 0x1a &&
      bytes[7] === 0xe1
    ) {
      return 'ole2_compound';
    }
  }
  return 'unknown';
}

/**
 * Checks if a ZIP entry filename attempts path traversal (ZIP Slip).
 */
export function isZipSlipPath(entryName: string): boolean {
  if (!entryName) return true;
  if (entryName.includes('\0')) return true;
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return true;
  const segments = normalized.split('/');
  return segments.some((seg) => seg === '..');
}

/**
 * Scans ZIP Central Directory without inflating payload data.
 * Detects ZIP Slip, ZIP Bombs, EncryptedPackage, and vbaProject.bin macros.
 */
export function inspectZipCentralDirectory(
  bytes: Uint8Array,
  family: OfficeDocumentFamily
): {
  ok: boolean;
  errorCode?: SecurityValidationResult['errorCode'];
  errorMessage?: string;
  hasMacros: boolean;
  isEncrypted: boolean;
  stats?: ZipInspectionStats;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD: 0x06054b50) scanning backward up to 65 KiB
  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return {
      ok: false,
      errorCode: 'CORRUPT_ARCHIVE',
      errorMessage: 'Cấu trúc tệp nén OOXML bị hỏng hoặc chưa tải hoàn tất.',
      hasMacros: false,
      isEncrypted: false,
    };
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);

  if (totalEntries > ZIP_LIMITS.maxEntries) {
    return {
      ok: false,
      errorCode: 'SECURITY_BLOCKED_ZIP_BOMB',
      errorMessage: `Tệp chứa quá nhiều thành phần nội bộ (${totalEntries} > ${ZIP_LIMITS.maxEntries}) và đã bị chặn để bảo vệ trình duyệt.`,
      hasMacros: false,
      isEncrypted: false,
    };
  }

  if (cdOffset >= bytes.length || cdOffset + cdSize > bytes.length) {
    return {
      ok: false,
      errorCode: 'CORRUPT_ARCHIVE',
      errorMessage: 'Bảng chỉ mục tệp OOXML không hợp lệ hoặc bị cắt cụt.',
      hasMacros: false,
      isEncrypted: false,
    };
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const maxTotalUncompressed =
    family === 'excel'
      ? ZIP_LIMITS.maxTotalUncompressedBytesExcel
      : ZIP_LIMITS.maxTotalUncompressedBytesWordPptx;

  let ptr = cdOffset;
  let totalCompressed = 0;
  let totalUncompressed = 0;
  let maxRatio = 1;
  let hasMacros = false;
  let isEncrypted = false;
  let parsedCount = 0;

  while (ptr + 46 <= bytes.length && parsedCount < totalEntries) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;

    const flags = view.getUint16(ptr + 8, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);

    if (ptr + 46 + nameLen > bytes.length) {
      return {
        ok: false,
        errorCode: 'CORRUPT_ARCHIVE',
        errorMessage: 'Tiêu đề thành phần trong tệp OOXML bị lỗi.',
        hasMacros: false,
        isEncrypted: false,
      };
    }

    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    if (isZipSlipPath(name)) {
      return {
        ok: false,
        errorCode: 'SECURITY_BLOCKED_ZIP_SLIP',
        errorMessage: 'Phát hiện đường dẫn không an toàn (ZIP Slip) bên trong tệp. Đã chặn xem trước.',
        hasMacros: false,
        isEncrypted: false,
      };
    }

    // Bit 0 of general purpose flag indicates ZIP encryption
    if ((flags & 0x01) !== 0) {
      isEncrypted = true;
    }

    const lowerName = name.toLowerCase();
    if (lowerName.includes('vbaproject.bin') || lowerName.endsWith('.vba')) {
      hasMacros = true;
    }
    if (lowerName === 'encryptedpackage' || lowerName === 'encryptioninfo') {
      isEncrypted = true;
    }

    const maxSingleEntryBytes =
      family === 'excel'
        ? ZIP_LIMITS.maxSingleEntryUncompressedBytesExcel
        : ZIP_LIMITS.maxSingleEntryUncompressedBytes;
    if (uncompSize > maxSingleEntryBytes) {
      return {
        ok: false,
        errorCode: 'SECURITY_BLOCKED_ZIP_BOMB',
        errorMessage:
          'Phát hiện thành phần giải nén vượt ngưỡng an toàn (nguy cơ ZIP Bomb). Đã chặn xem trước.',
        hasMacros,
        isEncrypted,
      };
    }

    totalCompressed += compSize;
    totalUncompressed += uncompSize;

    if (compSize > 0 && uncompSize >= ZIP_LIMITS.ratioCheckMinUncompressedBytes) {
      const ratio = uncompSize / compSize;
      if (ratio > maxRatio) maxRatio = ratio;
      if (ratio > ZIP_LIMITS.maxCompressionRatio) {
        return {
          ok: false,
          errorCode: 'SECURITY_BLOCKED_ZIP_BOMB',
          errorMessage: `Tỷ lệ nén bất thường (${Math.round(ratio)}:1) vượt ngưỡng bảo vệ bộ nhớ. Đã chặn xem trước.`,
          hasMacros,
          isEncrypted,
        };
      }
    }

    if (totalUncompressed > maxTotalUncompressed) {
      return {
        ok: false,
        errorCode: 'SECURITY_BLOCKED_ZIP_BOMB',
        errorMessage:
          'Tổng dung lượng giải nén vượt quá giới hạn an toàn trình duyệt. Vui lòng tải tệp về để mở bằng Microsoft Office.',
        hasMacros,
        isEncrypted,
      };
    }

    ptr += 46 + nameLen + extraLen + commentLen;
    parsedCount += 1;
  }

  return {
    ok: true,
    hasMacros,
    isEncrypted,
    stats: {
      entryCount: parsedCount,
      totalCompressedBytes: totalCompressed,
      totalUncompressedBytes: totalUncompressed,
      maxCompressionRatio: Number(maxRatio.toFixed(1)),
    },
  };
}

/**
 * Checks XML text for XXE / DOCTYPE / ENTITY injection payloads before DOMParser.
 * Uses linear indexOf/substring scans (zero ReDoS risk).
 */
export function containsDangerousXmlConstructs(xmlText: string): boolean {
  const sample = xmlText.slice(0, 16384).toUpperCase();
  return (
    sample.includes('<!DOCTYPE') ||
    sample.includes('<!ENTITY') ||
    sample.includes('SYSTEM "FILE:') ||
    sample.includes("SYSTEM 'FILE:")
  );
}

/**
 * Validates that a URL is safe for read-only clickable links inside rendered documents.
 */
export function isSafeDocumentHref(rawHref: string | null | undefined): boolean {
  if (!rawHref) return false;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed, 'https://buyo.local');
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

/**
 * Comprehensive security & integrity pre-flight validation before any Office rendering.
 */
export function validateOfficeBuffer(
  buffer: ArrayBuffer,
  format: OfficeFormat
): SecurityValidationResult {
  const bytes = new Uint8Array(buffer);
  const family = getOfficeFamily(format);
  const warnings: PreviewDiagnostic[] = [];

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      detectedKind: 'unknown',
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
      errorCode: 'CORRUPT_ARCHIVE',
      errorMessage: 'Tệp trống (0 byte) nên không thể xem trước.',
    };
  }

  const maxBytes = OFFICE_MAX_BYTES[family];
  if (bytes.byteLength > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    const actualMb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      detectedKind: detectMagicKind(bytes),
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
      errorCode: 'FILE_TOO_LARGE',
      errorMessage: `Tệp có dung lượng ${actualMb} MB vượt ngưỡng xem trước an toàn trên trình duyệt (${limitMb} MB). Vui lòng tải xuống để mở bằng Microsoft Office.`,
    };
  }

  if (format === 'csv') {
    return {
      ok: true,
      detectedKind: 'csv_text',
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
    };
  }

  const detectedKind = detectMagicKind(bytes);

  // Encrypted OOXML files (.docx/.xlsx/.pptx with password) are wrapped in an OLE2 container
  // containing EncryptedPackage + EncryptionInfo.
  if (ZIP_EXTENSIONS.has(format) && detectedKind === 'ole2_compound') {
    return {
      ok: false,
      detectedKind,
      hasMacros: false,
      isEncrypted: true,
      hasExternalLinks: false,
      warnings,
      errorCode: 'ENCRYPTED_PASSWORD_PROTECTED',
      errorMessage:
        'Tệp Office này được đặt mật khẩu bảo vệ (mã hóa OLE2/EncryptedPackage). Buyo không thể mở xem trước tệp mã hóa, vui lòng tải về và mở bằng Microsoft Office.',
    };
  }

  // Legacy binary Word (.doc) and PowerPoint (.ppt)
  if (format === 'doc' || format === 'ppt') {
    return {
      ok: false,
      detectedKind,
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
      errorCode: 'UNSUPPORTED_LEGACY_BINARY',
      errorMessage: `Định dạng nhị phân cũ (.${format.toUpperCase()}) không hỗ trợ dựng trang chuẩn cục bộ trên trình duyệt. Hãy tải tệp xuống hoặc chuyển sang .${format}x để xem trước độ trung thực cao.`,
    };
  }

  if (format === 'rtf') {
    if (detectedKind !== 'rtf') {
      return {
        ok: false,
        detectedKind,
        hasMacros: false,
        isEncrypted: false,
        hasExternalLinks: false,
        warnings,
        errorCode: 'MAGIC_BYTE_MISMATCH',
        errorMessage: 'Nội dung tệp không khớp chữ ký định dạng RTF hợp lệ.',
      };
    }
    return {
      ok: false,
      detectedKind,
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
      errorCode: 'UNSUPPORTED_LEGACY_BINARY',
      errorMessage:
        'Định dạng RTF chưa hỗ trợ dựng trang chuẩn Office cục bộ. Vui lòng tải xuống để mở bằng Microsoft Word.',
    };
  }

  // Legacy .xls (OLE2 binary) is supported by SheetJS / xlsx-js-style
  if (format === 'xls') {
    if (detectedKind !== 'ole2_compound' && detectedKind !== 'zip_ooxml') {
      return {
        ok: false,
        detectedKind,
        hasMacros: false,
        isEncrypted: false,
        hasExternalLinks: false,
        warnings,
        errorCode: 'MAGIC_BYTE_MISMATCH',
        errorMessage: 'Chữ ký tệp không khớp định dạng Excel (.xls) hợp lệ.',
      };
    }
    warnings.push({
      code: 'LEGACY_XLS_FORMAT',
      severity: 'info',
      message:
        'Tệp Excel nhị phân đời cũ (.xls): một số định dạng ô nâng cao có thể khác nhẹ so với bản gốc.',
    });
    return {
      ok: true,
      detectedKind,
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
    };
  }

  if (ZIP_EXTENSIONS.has(format)) {
    if (detectedKind !== 'zip_ooxml') {
      return {
        ok: false,
        detectedKind,
        hasMacros: false,
        isEncrypted: false,
        hasExternalLinks: false,
        warnings,
        errorCode: 'MAGIC_BYTE_MISMATCH',
        errorMessage: `Tệp .${format.toUpperCase()} không có chữ ký cấu trúc OOXML (ZIP) hợp lệ hoặc đã bị đổi đuôi sai định dạng.`,
      };
    }

    const zipCheck = inspectZipCentralDirectory(bytes, family);
    if (!zipCheck.ok) {
      return {
        ok: false,
        detectedKind,
        hasMacros: zipCheck.hasMacros,
        isEncrypted: zipCheck.isEncrypted,
        hasExternalLinks: false,
        warnings,
        errorCode: zipCheck.errorCode,
        errorMessage: zipCheck.errorMessage,
      };
    }

    if (zipCheck.isEncrypted) {
      return {
        ok: false,
        detectedKind,
        hasMacros: zipCheck.hasMacros,
        isEncrypted: true,
        hasExternalLinks: false,
        warnings,
        errorCode: 'ENCRYPTED_PASSWORD_PROTECTED',
        errorMessage:
          'Tệp được bảo vệ bằng mật khẩu. Vui lòng tải tệp về máy để mở bằng Microsoft Office.',
        zipStats: zipCheck.stats,
      };
    }

    if (zipCheck.hasMacros || format === 'docm' || format === 'xlsm' || format === 'pptm') {
      warnings.push({
        code: 'MACRO_DISABLED_READONLY',
        severity: 'warning',
        message:
          'Tệp chứa Macro (VBA). Chế độ xem trước của Buyo chỉ đọc và tuyệt đối không thực thi macro.',
      });
    }

    return {
      ok: true,
      detectedKind,
      hasMacros: zipCheck.hasMacros || format === 'docm' || format === 'xlsm' || format === 'pptm',
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
      zipStats: zipCheck.stats,
    };
  }

  if (OLE2_LEGACY_EXTENSIONS.has(format)) {
    return {
      ok: false,
      detectedKind,
      hasMacros: false,
      isEncrypted: false,
      hasExternalLinks: false,
      warnings,
      errorCode: 'UNSUPPORTED_LEGACY_BINARY',
      errorMessage: 'Định dạng Office cũ không hỗ trợ xem trước trực tiếp.',
    };
  }

  return {
    ok: false,
    detectedKind,
    hasMacros: false,
    isEncrypted: false,
    hasExternalLinks: false,
    warnings,
    errorCode: 'UNSUPPORTED_FORMAT',
    errorMessage: 'Định dạng tệp chưa được hỗ trợ bởi bộ xem trước Office.',
  };
}
