export interface Point {
  /** Normalized X coordinate in [0..1] relative to image width */
  x: number;
  /** Normalized Y coordinate in [0..1] relative to image height */
  y: number;
}

/** Four corners in clockwise order: [topLeft, topRight, bottomRight, bottomLeft] */
export type Quad = [Point, Point, Point, Point];

export type ScanFilterId =
  | 'magic_color'
  | 'no_shadow'
  | 'lighten'
  | 'bw'
  | 'grayscale'
  | 'original';

export type ScanResolutionId = 'hd' | 'large' | 'standard' | 'small';

export type PdfCompressionTier = 'hd' | 'balanced' | 'zalo';

export type ScanRotation = 0 | 90 | 180 | 270;

export interface ScanAdjustments {
  /** -30..+30 */
  brightness: number;
  /** -30..+30 */
  contrast: number;
  /** 0..100 */
  sharpness: number;
}

export const DEFAULT_SCAN_ADJUSTMENTS: ScanAdjustments = {
  brightness: 0,
  contrast: 0,
  sharpness: 25,
};

export const DEFAULT_FALLBACK_QUAD: Quad = [
  { x: 0.08, y: 0.08 },
  { x: 0.92, y: 0.08 },
  { x: 0.92, y: 0.92 },
  { x: 0.08, y: 0.92 },
];

export const FULL_FRAME_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export interface ScannedDocument {
  id: string;
  title: string;
  tags: string[];
  pageIds: string[];
  pageCount: number;
  coverThumbBlob: Blob;
  totalSizeBytes: number;
  ocrSummary?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ScanOcrLine {
  text: string;
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface ScannedPage {
  id: string;
  docId: string;
  order: number;
  originalBlob: Blob;
  processedBlob: Blob;
  thumbBlob: Blob;
  quad: Quad;
  filter: ScanFilterId;
  rotation: ScanRotation;
  adjustments: ScanAdjustments;
  width: number;
  height: number;
  ocrText?: string;
  ocrLines?: ScanOcrLine[];
  createdAt: number;
}

export interface SerializedScannedDocument {
  id: string;
  title: string;
  tags: string[];
  pageIds: string[];
  pageCount: number;
  coverThumbBase64: string;
  coverThumbMimeType: string;
  totalSizeBytes: number;
  ocrSummary?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SerializedScannedPage {
  id: string;
  docId: string;
  order: number;
  originalBase64: string;
  originalMimeType: string;
  processedBase64: string;
  processedMimeType: string;
  thumbBase64: string;
  thumbMimeType: string;
  quad: Quad;
  filter: ScanFilterId;
  rotation: ScanRotation;
  adjustments: ScanAdjustments;
  width: number;
  height: number;
  ocrText?: string;
  ocrLines?: ScanOcrLine[];
  createdAt: number;
}

export interface ScanFilterMeta {
  id: ScanFilterId;
  label: string;
  description: string;
}

export const SCAN_FILTERS: readonly ScanFilterMeta[] = [
  {
    id: 'magic_color',
    label: 'Màu tự động',
    description: 'Làm trắng nền giấy, giữ rõ dấu đỏ và chữ ký xanh',
  },
  {
    id: 'no_shadow',
    label: 'Khử bóng',
    description: 'Loại bỏ bóng đổ điện thoại và đèn trần',
  },
  {
    id: 'lighten',
    label: 'Làm sáng',
    description: 'Tăng độ sáng và độ trong cho ảnh thiếu sáng',
  },
  {
    id: 'bw',
    label: 'Đen trắng',
    description: 'Tương phản cao như máy photocopy văn phòng',
  },
  {
    id: 'grayscale',
    label: 'Thang xám',
    description: 'Tông xám mịn dễ đọc cho tài liệu in',
  },
  {
    id: 'original',
    label: 'Bản gốc',
    description: 'Giữ nguyên màu sắc gốc sau khi căn phẳng',
  },
] as const;

export interface ScanResolutionMeta {
  id: ScanResolutionId;
  label: string;
  maxEdge: number;
}

export const SCAN_RESOLUTIONS: readonly ScanResolutionMeta[] = [
  { id: 'hd', label: 'HD', maxEdge: 2400 },
  { id: 'large', label: 'Lớn', maxEdge: 2000 },
  { id: 'standard', label: 'Chuẩn', maxEdge: 1600 },
  { id: 'small', label: 'Nhỏ', maxEdge: 1200 },
] as const;

export interface PdfCompressionTierMeta {
  id: PdfCompressionTier;
  label: string;
  subtitle: string;
  jpegQuality: number;
  maxEdge: number;
}

export const PDF_COMPRESSION_TIERS: readonly PdfCompressionTierMeta[] = [
  {
    id: 'hd',
    label: 'HD gốc',
    subtitle: 'Sắc nét tối đa để in ấn, lưu trữ pháp lý',
    jpegQuality: 0.92,
    maxEdge: 2200,
  },
  {
    id: 'balanced',
    label: 'Cân bằng',
    subtitle: 'Rõ nét chữ nhỏ và dấu đỏ, dung lượng tối ưu',
    jpegQuality: 0.8,
    maxEdge: 1650,
  },
  {
    id: 'zalo',
    label: 'Nhẹ gửi Zalo',
    subtitle: 'Tối ưu gửi nhanh qua Zalo và Email',
    jpegQuality: 0.65,
    maxEdge: 1240,
  },
] as const;

export const SCAN_LIBRARY_TAGS = [
  'Tất cả',
  'HĐMB',
  'ĐNTT',
  'Báo giá',
  'Hóa đơn',
  'Khác',
] as const;

export const SMART_RENAME_CHIPS = [
  'HĐMB',
  'ĐNTT',
  'HĐMB+ĐNTT',
  'Báo giá',
  'Hóa đơn',
] as const;

export function getResolutionMaxEdge(id: ScanResolutionId): number {
  const found = SCAN_RESOLUTIONS.find((r) => r.id === id);
  return found ? found.maxEdge : 1600;
}

export function getCompressionTierMeta(id: PdfCompressionTier): PdfCompressionTierMeta {
  return PDF_COMPRESSION_TIERS.find((t) => t.id === id) || PDF_COMPRESSION_TIERS[1];
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
