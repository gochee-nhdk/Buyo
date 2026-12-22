/**
 * Optional Enterprise / Company Profile Service
 * Stores optional company identity (logo PNG, name, tax code, tax address,
 * representative, phone) in localStorage, triggers Buyo auto-backup sync on changes,
 * and supplies Excel export branding with automatic fallback to Buyo default branding.
 */

import type { CompanyProfile } from '@/types/workspace';
import { autoBackupManager } from './autoBackupManager';

export const COMPANY_PROFILE_STORAGE_KEY = 'fm_company_profile_v1';
export const COMPANY_PROFILE_UPDATED_EVENT = 'buyo:company-profile-updated';

const MAX_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB raw upload guard
const MAX_LOGO_DATA_URL_CHARS = 400_000; // ~300 KB base64 PNG guard
const TARGET_LOGO_CANVAS_PX = 256;
const SAFE_LOGO_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/i;

function sanitizeTextField(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  // oxlint-disable-next-line no-control-regex -- intentionally strips ASCII control chars from profile metadata
  return val.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function sanitizeCompanyProfile(raw: unknown): CompanyProfile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const src = raw as Record<string, unknown>;
  const logoRaw = typeof src.logoDataUrl === 'string' ? src.logoDataUrl.trim() : '';
  const logoDataUrl =
    logoRaw && logoRaw.length <= MAX_LOGO_DATA_URL_CHARS && SAFE_LOGO_DATA_URL_RE.test(logoRaw)
      ? logoRaw
      : '';

  const companyName = sanitizeTextField(src.companyName, 160);
  const taxCode = sanitizeTextField(src.taxCode, 40);
  const taxAddress = sanitizeTextField(src.taxAddress, 260);
  const representative = sanitizeTextField(src.representative, 120);
  const phone = sanitizeTextField(src.phone, 40);
  const updatedAt = typeof src.updatedAt === 'string' && src.updatedAt.trim() ? src.updatedAt.trim() : undefined;

  const clean: CompanyProfile = {};
  if (logoDataUrl) clean.logoDataUrl = logoDataUrl;
  if (companyName) clean.companyName = companyName;
  if (taxCode) clean.taxCode = taxCode;
  if (taxAddress) clean.taxAddress = taxAddress;
  if (representative) clean.representative = representative;
  if (phone) clean.phone = phone;
  if (updatedAt) clean.updatedAt = updatedAt;
  return clean;
}

export function hasCompanyProfile(profile?: CompanyProfile | null): boolean {
  if (!profile || typeof profile !== 'object') return false;
  return Boolean(
    profile.logoDataUrl?.trim() ||
      profile.companyName?.trim() ||
      profile.taxCode?.trim() ||
      profile.taxAddress?.trim() ||
      profile.representative?.trim() ||
      profile.phone?.trim()
  );
}

export function getCompanyProfile(): CompanyProfile {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(COMPANY_PROFILE_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeCompanyProfile(JSON.parse(raw));
  } catch {
    return {};
  }
}

function notifyCompanyProfileChanged(profile: CompanyProfile): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(COMPANY_PROFILE_UPDATED_EVENT, { detail: profile }));
    }
  } catch {
    // Ignore in non-DOM environments
  }
}

export function saveCompanyProfile(
  next: Partial<CompanyProfile>,
  options: { triggerSync?: boolean } = { triggerSync: true }
): CompanyProfile {
  const sanitized = sanitizeCompanyProfile({
    ...next,
    updatedAt: new Date().toISOString(),
  });

  const isPopulated = hasCompanyProfile(sanitized);
  try {
    if (typeof localStorage !== 'undefined') {
      if (isPopulated) {
        localStorage.setItem(COMPANY_PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
      } else {
        localStorage.removeItem(COMPANY_PROFILE_STORAGE_KEY);
      }
    }
  } catch (err: any) {
    throw new Error(
      err?.name === 'QuotaExceededError'
        ? 'Bộ nhớ trình duyệt đã đầy, không thể lưu logo doanh nghiệp. Hãy thử ảnh nhỏ hơn.'
        : 'Không thể lưu thông tin doanh nghiệp vào trình duyệt.'
    );
  }

  const finalProfile = isPopulated ? sanitized : {};
  notifyCompanyProfileChanged(finalProfile);

  if (options.triggerSync !== false) {
    try {
      autoBackupManager.scheduleSync();
    } catch {
      // Ignore if autoBackupManager not ready in test environment
    }
  }

  return finalProfile;
}

export function clearCompanyProfile(options: { triggerSync?: boolean } = { triggerSync: true }): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(COMPANY_PROFILE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  notifyCompanyProfileChanged({});
  if (options.triggerSync !== false) {
    try {
      autoBackupManager.scheduleSync();
    } catch {
      // Ignore
    }
  }
}

/**
 * Decodes a sanitized PNG data URL (`data:image/png;base64,...`) into raw PNG bytes
 * and verifies the 8-byte PNG signature so Excel DrawingML never receives corrupt images.
 */
export function decodeCompanyLogoPng(logoDataUrl?: string | null): Uint8Array | null {
  if (!logoDataUrl || typeof logoDataUrl !== 'string') return null;
  const trimmed = logoDataUrl.trim();
  if (!SAFE_LOGO_DATA_URL_RE.test(trimmed)) return null;

  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) return null;
  const base64 = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!base64) return null;

  try {
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const binary = atob(base64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    } else {
      return null;
    }

    // Verify PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes.length < 24 ||
      bytes[0] !== 0x89 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x4e ||
      bytes[3] !== 0x47
    ) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Converts any uploaded logo image (PNG, JPG, WebP, SVG) into a crisp,
 * circular-masked 256x256 transparent PNG data URL (cover-fit + subtle hairline ring)
 * suitable for both UI display and proportionally scaled Excel DrawingML logos.
 */
export async function processCompanyLogoFile(file: File): Promise<string> {
  if (!file) throw new Error('Chưa chọn tệp logo.');
  if (file.size > MAX_LOGO_UPLOAD_BYTES) {
    throw new Error('Ảnh logo quá lớn (tối đa 5 MB). Hãy chọn ảnh nhẹ hơn.');
  }
  if (!file.type.startsWith('image/')) {
    throw new Error('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, WebP hoặc SVG).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc hình ảnh này. Vui lòng thử ảnh khác.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || TARGET_LOGO_CANVAS_PX;
    const srcH = img.naturalHeight || img.height || TARGET_LOGO_CANVAS_PX;

    const canvas = document.createElement('canvas');
    canvas.width = TARGET_LOGO_CANVAS_PX;
    canvas.height = TARGET_LOGO_CANVAS_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh Canvas.');

    ctx.clearRect(0, 0, TARGET_LOGO_CANVAS_PX, TARGET_LOGO_CANVAS_PX);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const center = TARGET_LOGO_CANVAS_PX / 2;
    const radius = center - 4; // 4px anti-aliased edge breathing room
    const diameter = radius * 2;

    // Circular mask + centered cover-fit so square/rectangular logos fill cleanly with no raw corners
    ctx.save();
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const scale = Math.max(diameter / srcW, diameter / srcH);
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));
    const offsetX = Math.round((TARGET_LOGO_CANVAS_PX - drawW) / 2);
    const offsetY = Math.round((TARGET_LOGO_CANVAS_PX - drawH) / 2);

    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
    ctx.restore();

    // Subtle Apple hairline border so white/light logos remain crisp on white Excel sheets
    ctx.beginPath();
    ctx.arc(center, center, radius - 1, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.length > MAX_LOGO_DATA_URL_CHARS) {
      throw new Error('Ảnh logo sau xử lý vẫn quá lớn. Hãy chọn logo đơn giản hơn.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface ResolvedExcelBranding {
  isCustomCompany: boolean;
  appName: string;
  subtitle: string;
  companyMetaLine: string;
  detailLines: string[];
  logoPng: Uint8Array | null;
}

/**
 * Returns individual formatted Vietnamese company detail rows (one line per configured field)
 * for clean multi-row rendering in Excel headers and Settings live preview.
 */
export function getCompanyDetailLines(profile?: CompanyProfile | null): string[] {
  if (!profile) return [];
  const lines: string[] = [];
  if (profile.taxCode?.trim()) lines.push(`Mã số thuế: ${profile.taxCode.trim()}`);
  if (profile.representative?.trim()) lines.push(`Người đại diện: ${profile.representative.trim()}`);
  if (profile.phone?.trim()) lines.push(`Số điện thoại: ${profile.phone.trim()}`);
  if (profile.taxAddress?.trim()) lines.push(`Địa chỉ thuế: ${profile.taxAddress.trim()}`);
  return lines;
}

/**
 * Formats company metadata fields into a single concise Vietnamese metadata string.
 */
export function formatCompanyMetaLine(profile?: CompanyProfile | null): string {
  if (!profile) return '';
  const parts: string[] = [];
  if (profile.taxCode?.trim()) parts.push(`MST: ${profile.taxCode.trim()}`);
  if (profile.representative?.trim()) parts.push(`Đại diện: ${profile.representative.trim()}`);
  if (profile.phone?.trim()) parts.push(`SĐT: ${profile.phone.trim()}`);
  if (profile.taxAddress?.trim()) parts.push(`Đ/c thuế: ${profile.taxAddress.trim()}`);
  return parts.join(' • ');
}

/**
 * Resolves Excel header branding for any worksheet/workbook export:
 * - If Company Profile is configured: uses companyName (fallback 'Buyo'), clean report subtitle,
 *   row-by-row detailLines (MST / Người đại diện / Số điện thoại / Địa chỉ thuế), and circular company logo PNG.
 * - If Company Profile is empty: preserves 100% default Buyo branding.
 */
export function resolveExcelBranding(
  defaultSubtitle: string,
  profileOverride?: CompanyProfile | null
): ResolvedExcelBranding {
  const profile = profileOverride !== undefined ? profileOverride : getCompanyProfile();
  const isCustomCompany = hasCompanyProfile(profile);

  if (!isCustomCompany || !profile) {
    return {
      isCustomCompany: false,
      appName: 'Buyo',
      subtitle: defaultSubtitle,
      companyMetaLine: '',
      detailLines: [],
      logoPng: null,
    };
  }

  const cleanBaseSubtitle = defaultSubtitle.replace(/\s*•\s*Buyo\s*$/i, '').trim();
  const companyMetaLine = formatCompanyMetaLine(profile);
  const detailLines = getCompanyDetailLines(profile);
  const appName = profile.companyName?.trim() || 'Buyo';
  const logoPng = decodeCompanyLogoPng(profile.logoDataUrl);

  return {
    isCustomCompany: true,
    appName,
    subtitle: cleanBaseSubtitle,
    companyMetaLine,
    detailLines,
    logoPng,
  };
}
