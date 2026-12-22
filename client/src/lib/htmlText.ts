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
    /&(nbsp|amp|lt|gt|quot|#39|apos);/gi,
    (match, name: string) => SINGLE_PASS_HTML_ENTITIES[name.toLowerCase()] ?? match
  );
}

/**
 * Linear-time HTML tag stripper for headless/Node environments (zero polynomial regexes,
 * immune to nested-tag bypasses like `<scr<script>ipt>`).
 */
function stripHtmlTagsLinear(
  html: string,
  options: { blockSeparator: string; preserveListBullets?: boolean }
): string {
  const { blockSeparator, preserveListBullets = false } = options;
  const out: string[] = [];
  const len = html.length;
  let i = 0;
  let skipUntilCloseTag: string | null = null;

  while (i < len) {
    const ch = html[i];
    if (ch === '<') {
      const closeIdx = html.indexOf('>', i + 1);
      if (closeIdx === -1) {
        // Unclosed tag fragment at end of string: drop safely
        break;
      }
      const rawTag = html.slice(i + 1, closeIdx).trim();
      const lowerTag = rawTag.toLowerCase();
      const isClosing = lowerTag.startsWith('/');
      const namePart = (isClosing ? lowerTag.slice(1) : lowerTag).split(/[\s/]/, 1)[0] || '';

      if (skipUntilCloseTag) {
        if (isClosing && namePart === skipUntilCloseTag) {
          skipUntilCloseTag = null;
        }
        i = closeIdx + 1;
        continue;
      }

      if (!isClosing && (namePart === 'script' || namePart === 'style')) {
        if (!lowerTag.endsWith('/')) {
          skipUntilCloseTag = namePart;
        }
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

    if (!skipUntilCloseTag) {
      out.push(ch);
    }
    i += 1;
  }

  return decodeHtmlEntitiesOnce(out.join(''));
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
 * Safely converts an HTML string into plain text using DOMParser in browsers
 * and a linear-time character scanner + single-pass entity decoder in Node/tests.
 */
export function htmlToPlainText(
  html?: string | null,
  options: HtmlToPlainTextOptions = {}
): string {
  if (!html) return '';
  const blockSeparator = options.blockSeparator ?? ' ';

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style').forEach((el) => el.remove());
      if (options.stripAttachments) {
        doc
          .querySelectorAll('.apple-file-attachment, .apple-img-wrapper, img')
          .forEach((el) => el.remove());
      }
      if (options.preserveListBullets) {
        doc.querySelectorAll('li').forEach((li) => {
          li.insertBefore(doc.createTextNode('• '), li.firstChild);
        });
      }
      doc.querySelectorAll('br').forEach((br) => {
        br.replaceWith(doc.createTextNode(blockSeparator));
      });
      doc.querySelectorAll('p, div, li, blockquote, h1, h2, h3, h4, h5, h6').forEach((el) => {
        el.appendChild(doc.createTextNode(blockSeparator));
      });
      return (doc.body.textContent || '').replace(/\u00a0/g, ' ');
    } catch {
      // Fallback to linear scanner below
    }
  }

  return stripHtmlTagsLinear(html, {
    blockSeparator,
    preserveListBullets: options.preserveListBullets,
  });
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
  } catch {}
}
