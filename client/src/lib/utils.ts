import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind CSS class names, resolving conflicts correctly */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format bytes into a human-readable string.
 * @example formatBytes(1536) → "1.5 KB"
 */
export function formatBytes(bytes: number, decimals: number = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  const value = parseFloat((bytes / Math.pow(k, i)).toFixed(decimals));
  return `${value} ${sizes[i]}`;
}

export { sanitizeUrl } from './sanitizeHtml';

/**
 * Normalize Vietnamese / international phone numbers and build a safe Zalo web URL (`https://zalo.me/<digits>`).
 * Converts `+84...` or `84...` (11 digits) to domestic `0...` format and never emits `%2B`.
 * Returns an empty string for invalid or non-phone inputs.
 */
export function buildSafeZaloUrl(rawPhone: string | null | undefined): string {
  if (!rawPhone || typeof rawPhone !== 'string') return '';
  let digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0084') && digits.length === 13) {
    digits = `0${digits.slice(4)}`;
  } else if (digits.startsWith('84') && digits.length === 11) {
    digits = `0${digits.slice(2)}`;
  }
  if (digits.length < 9 || digits.length > 15 || !/^\d+$/.test(digits)) {
    return '';
  }
  return `https://zalo.me/${digits}`;
}
