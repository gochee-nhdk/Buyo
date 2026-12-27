import { logRecoveredError } from '@/lib/logger';
/**
 * Shared safe HTML-to-plain-text extraction and strict URL protocol validation helpers.
 * - Uses browser DOMParser (non-executing) or a linear-time character scanner (zero regex tag filters)
 * - Uses single-pass HTML entity decoding (eliminates double-unescaping vulnerabilities)
 * - Enforces strict protocol allowlists for media/preview/download URLs (eliminates DOM-to-HTML XSS sinks)
 */

const SINGLE_PASS_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
};

function decodeHtmlEntitiesOnce(input: string): string {
  return input.replace(
    /&(nbsp|amp|lt|gt|quot|#39|apos|#x[0-9a-f]+|#[0-9]+);/gi,
    (match, name: string) => {
      const lower = name.toLowerCase();
      if (lower in SINGLE_PASS_HTML_ENTITIES) {
        return SINGLE_PASS_HTML_ENTITIES[lower];
      }
      if (lower.startsWith('#x')) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (lower.startsWith('#')) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return match;
    }
  );
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/**
 * Linear-time HTML tag stripper with zero DOM parsing and zero regex tag filters.
 * Immune to nested-tag bypasses (`<scr<script>ipt>`), ReDoS, and DOMParser XSS sinks.
 */
function stripHtmlTagsLinear(
  html: string,
  options: { blockSeparator: string; preserveListBullets?: boolean; stripAttachments?: boolean }
): string {
  const { blockSeparator, preserveListBullets = false, stripAttachments = false } = options;
  const out: string[] = [];
  const len = html.length;
  let i = 0;
  let skipUntilCloseTag: string | null = null;
  let skipAttachmentTag: string | null = null;
  let skipAttachmentDepth = 0;

  while (i < len) {
    const ch = html[i];
    if (ch === '<') {
      let quote: string | null = null;
      let closeIdx = -1;
      for (let j = i + 1; j < len; j += 1) {
        const c = html[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '>') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx === -1) {
        break;
      }

      const rawTag = html.slice(i + 1, closeIdx).trim();
      const lowerTag = rawTag.toLowerCase();
      const isClosing = lowerTag.startsWith('/');
      const isSelfClosing = lowerTag.endsWith('/');
      const namePart = (isClosing ? lowerTag.slice(1) : lowerTag).split(/[\s/]/, 1)[0] || '';

      if (skipUntilCloseTag) {
        if (isClosing && namePart === skipUntilCloseTag) {
          skipUntilCloseTag = null;
        }
        i = closeIdx + 1;
        continue;
      }

      if (skipAttachmentTag) {
        if (namePart === skipAttachmentTag) {
          if (isClosing) {
            skipAttachmentDepth -= 1;
            if (skipAttachmentDepth <= 0) {
              skipAttachmentTag = null;
              skipAttachmentDepth = 0;
            }
          } else if (!isSelfClosing && !VOID_HTML_TAGS.has(namePart)) {
            skipAttachmentDepth += 1;
          }
        }
        i = closeIdx + 1;
        continue;
      }

      if (!isClosing && (namePart === 'script' || namePart === 'style')) {
        if (!isSelfClosing) {
          skipUntilCloseTag = namePart;
        }
        i = closeIdx + 1;
        continue;
      }

      if (
        stripAttachments &&
        !isClosing &&
        !isSelfClosing &&
        !VOID_HTML_TAGS.has(namePart) &&
        (lowerTag.includes('apple-file-attachment') || lowerTag.includes('apple-img-wrapper'))
      ) {
        skipAttachmentTag = namePart;
        skipAttachmentDepth = 1;
        i = closeIdx + 1;
        continue;
      }

      if (namePart === 'br') {
        out.push(blockSeparator);
      } else if (
        isClosing &&
        (namePart === 'p' ||
          namePart === 'div' ||
          namePart === 'li' ||
          namePart === 'blockquote' ||
          /^h[1-6]$/.test(namePart))
      ) {
        out.push(blockSeparator);
      } else if (!isClosing && preserveListBullets && namePart === 'li') {
        out.push('• ');
      } else if (blockSeparator === ' ') {
        out.push(' ');
      }

      i = closeIdx + 1;
      continue;
    }

    if (!skipUntilCloseTag && !skipAttachmentTag) {
      out.push(ch);
    }
    i += 1;
  }

  return decodeHtmlEntitiesOnce(out.join('')).replace(/\u00a0/g, ' ');
}

export interface HtmlToPlainTextOptions {
  /** Separator inserted for <br> and closing block tags (default: ' '). */
  blockSeparator?: ' ' | '\n';
  /** Insert `• ` before <li> elements (used for Zalo/work note formatting). */
  preserveListBullets?: boolean;
  /** Remove embedded attachment/image wrapper nodes before extracting text (used for checklists). */
  stripAttachments?: boolean;
}

/**
 * Safely converts an HTML string into plain text using a linear-time character scanner
 * and single-pass entity decoder (zero DOMParser HTML parsing, zero regex tag filters).
 */
export function htmlToPlainText(
  html?: string | null,
  options: HtmlToPlainTextOptions = {}
): string {
  if (!html) return '';
  return stripHtmlTagsLinear(html, {
    blockSeparator: options.blockSeparator ?? ' ',
    preserveListBullets: options.preserveListBullets,
    stripAttachments: options.stripAttachments,
  });
}

/**
 * Sanitizes checklist markdown/HTML lines while preserving trailing spaces on each line
 * so in-progress typing (e.g. "Đem HĐ ") is never stripped during autosave or sync.
 */
export function sanitizeChecklistContent(raw?: string | null): string {
  if (!raw || !raw.trim()) return '- [ ] ';
  const plain = htmlToPlainText(raw, {
    blockSeparator: '\n',
    stripAttachments: true,
  }).replace(/\r\n/g, '\n');

  const lines = plain
    .split('\n')
    .map((line) => line.replace(/^\s+/, ''))
    .filter((line) => Boolean(line && line.trim()));

  const validLines = lines.filter((line) => /^(?:-\s*)?\[([ xX])\]/.test(line));
  return validLines.length > 0 ? validLines.join('\n') : '- [ ] ';
}

const SAFE_RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_PDF_DATA_URL_RE = /^data:application\/pdf;base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_GENERIC_DOWNLOAD_DATA_URL_RE =
  /^data:(?!text\/html\b|image\/svg\+xml\b|application\/xhtml\+xml\b)[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*;base64,[A-Za-z0-9+/=\s]+$/i;

/**
 * Validates a URL for safe rendering inside <img src> or <iframe src>.
 * Blocks javascript:, vbscript:, data:text/html, and scriptable data:image/svg+xml URIs.
 */
export function toSafeMediaUrl(
  rawUrl?: string | null,
  options: { allowPdf?: boolean } = {}
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith('data:')) {
    if (SAFE_RASTER_DATA_URL_RE.test(trimmed)) return trimmed;
    if (options.allowPdf && SAFE_PDF_DATA_URL_RE.test(trimmed)) return trimmed;
    return undefined;
  }

  try {
    const base = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://buyo-studio.vercel.app';
    const parsed = new URL(trimmed, base);
    if (parsed.protocol === 'blob:' || parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Validates a URL for safe <a download> programmatic file download handoffs.
 */
export function toSafeDownloadUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith('data:')) {
    return SAFE_GENERIC_DOWNLOAD_DATA_URL_RE.test(trimmed) ? trimmed : undefined;
  }

  try {
    const base = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://buyo-studio.vercel.app';
    const parsed = new URL(trimmed, base);
    if (parsed.protocol === 'blob:' || parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

const KNOWN_PUBLIC_GEMINI_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
] as const;

/**
 * Persists a public, non-sensitive Gemini model identifier from a static allowlist
 * (guarantees zero API key or credential taint can ever reach localStorage).
 */
export function persistPreferredGeminiModel(modelName: string): void {
  if (typeof localStorage === 'undefined') return;
  const matched = KNOWN_PUBLIC_GEMINI_MODELS.find((m) => m === modelName);
  if (!matched) return;
  try {
    localStorage.setItem('gemini_preferred_model', matched);
  } catch (err) { logRecoveredError('htmlText', err); }
}
