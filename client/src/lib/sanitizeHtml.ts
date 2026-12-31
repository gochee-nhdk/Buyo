/**
 * Shared XSS HTML sanitizer and strict URL protocol validator.
 * Extracted as a zero-cycle leaf module so noteService and UI components
 * never pull backupService into the initial app bundle.
 */

import DOMPurify from 'dompurify';
import { logRecoveredError } from '@/lib/logger';

/**
 * Sanitize external URLs to prevent javascript:, vbscript:, data:, file:, blob:, or malicious protocol execution.
 * Only allows http:, https:, mailto:, and tel: protocols.
 * Defends against whitespace evasion, control character insertion, HTML entity encoding, and malformed schemes.
 */
export function sanitizeUrl(url: string | null | undefined): string {
  if (!url || typeof url !== 'string') return '';

  // Strip invisible ASCII control characters, null bytes, backspaces, and zero-width spaces
  const clean = url
    // oxlint-disable-next-line no-control-regex -- security sanitizer stripping control chars before scheme check
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '')
    .trim();

  if (!clean) return '';

  // Decode common HTML numeric entities in the scheme portion to prevent bypasses like &#x6a;avascript: or &#106;avascript:
  const normalized = clean.replace(/&#([xX][0-9a-fA-F]+|[0-9]+);?/g, (_, hexOrDec: string) => {
    try {
      const code = hexOrDec.startsWith('x') || hexOrDec.startsWith('X')
        ? parseInt(hexOrDec.slice(1), 16)
        : parseInt(hexOrDec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    } catch {
      return '';
    }
  });

  const lower = normalized.toLowerCase().replace(/\s+/g, '');

  // Explicitly block dangerous schemes
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('file:')
  ) {
    return '';
  }

  // Safe explicitly allowed protocols
  if (/^https?:\/\//i.test(clean) || /^mailto:/i.test(clean) || /^tel:/i.test(clean)) {
    return clean;
  }

  // If protocol-relative url starts with //, ensure https:
  if (clean.startsWith('//')) {
    return `https:${clean}`;
  }

  return `https://${clean}`;
}

/**
 * Strictly validates and normalizes an HTTP/HTTPS URL using the browser URL parser.
 * Breaks DOM-to-DOM XSS taint chains (CodeQL js/xss-through-dom) by returning only
 * a freshly serialized `parsed.href` with an explicit `http:` or `https:` protocol,
 * or an empty string for any dangerous/invalid scheme.
 */
export function toSafeHttpHref(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw
    // oxlint-disable-next-line no-control-regex -- security sanitizer stripping control chars before URL parsing
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (!cleaned) return '';

  // Reject any explicit non-http(s) scheme (e.g. javascript:, data:, vbscript:, file:, blob:)
  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return '';
    }
  }

  const candidate = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : cleaned.startsWith('//')
      ? `https:${cleaned}`
      : `https://${cleaned}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    // Require a valid hostname with at least one dot or localhost
    if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

function decodeHtmlEntitiesForSchemeCheck(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    // oxlint-disable-next-line no-control-regex -- security sanitizer stripping control chars before URI scheme check
    .replace(/[\u0000-\u0020\u007F-\u009F\u200B-\u200D\uFEFF]+/g, '')
    .toLowerCase();
}

function isDangerousUriValue(rawVal: string): boolean {
  const normalized = decodeHtmlEntitiesForSchemeCheck(rawVal);
  if (!normalized) return false;
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('file:') ||
    normalized.startsWith('blob:')
  ) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    // Only allow safe raster image data URIs (explicitly disallow data:image/svg+xml and data:text/html)
    return !/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,/i.test(normalized);
  }
  return false;
}

function isDangerousDataFileUrl(rawVal: string): boolean {
  const normalized = decodeHtmlEntitiesForSchemeCheck(rawVal);
  if (!normalized || normalized === '#') return false;
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('file:')
  ) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    if (
      /^data:(?:text\/html|image\/svg\+xml|application\/xhtml\+xml|text\/javascript|application\/(?:x-)?javascript|text\/xml|application\/xml)\b/i.test(
        normalized
      )
    ) {
      return true;
    }
    return !/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*;base64,/i.test(normalized);
  }
  return false;
}

const FORBIDDEN_BLOCK_TAGS = new Set([
  'script', 'style', 'math', 'foreignobject', 'noscript', 'template', 'iframe', 'object', 'applet',
]);

const FORBIDDEN_HTML_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'select', 'textarea',
  'base', 'meta', 'link', 'frame', 'frameset', 'applet', 'template', 'noscript', 'marquee',
  'math', 'mtext', 'mglyph', 'malignmark', 'annotation-xml',
  'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set', 'use', 'handler', 'discard', 'feimage',
]);

const FORBIDDEN_HTML_ATTRS = new Set([
  'srcdoc', 'xlink:href', 'formaction', 'dynsrc', 'lowsrc',
]);

// Allowlist of safe inline CSS properties for rich note content (blocks position:fixed/absolute/sticky, z-index, inset, url(), expression())
const SAFE_CSS_PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'font',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-decoration',
  'text-decoration-line',
  'text-decoration-color',
  'text-indent',
  'text-transform',
  'white-space',
  'word-break',
  'overflow-wrap',
  'vertical-align',
  'display',
  'position',
  'width',
  'height',
  'max-width',
  'max-height',
  'min-width',
  'min-height',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  '',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-color',
  'border-width',
  'border-style',
  'border-radius',
  'border-collapse',
  'box-shadow',
  'box-sizing',
  'overflow',
  'overflow-x',
  'overflow-y',
  'object-fit',
  'opacity',
  'cursor',
  'list-style',
  'list-style-type',
  'gap',
  'align-items',
  'justify-content',
]);

const ALLOWED_POSITION_VALUES = new Set(['static', 'relative']);
const BLOCKED_DISPLAY_VALUES = new Set(['none']);

/**
 * Decodes CSS backslash escapes (e.g. `\75 rl(...)`, `\0070 osition`) and strips CSS comments
 * before checking against dangerous CSS patterns or property allowlists.
 */
function decodeCssEscapes(raw: string): string {
  // First decode HTML numeric entities in case style attribute came from raw HTML
  const entityDecoded = raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });

  // Strip CSS comments and decode CSS hex / single-char escapes
  return entityDecoded
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\([0-9a-fA-F]{1,6})[ \t\r\n\f]?/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, '$1')
    // oxlint-disable-next-line no-control-regex -- strips control chars from CSS values before security inspection
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function isDangerousCssFragment(decoded: string): boolean {
  const lower = decoded.toLowerCase();
  const compact = lower.replace(/\s+/g, '');
  return (
    compact.includes('expression(') ||
    compact.includes('url(') ||
    compact.includes('image-set(') ||
    compact.includes('-moz-binding') ||
    compact.includes('behavior:') ||
    compact.includes('@import') ||
    compact.includes('javascript:') ||
    compact.includes('vbscript:') ||
    compact.includes('data:') ||
    compact.includes('var(--') && compact.includes('url')
  );
}

/**
 * Sanitizes an inline `style="..."` attribute value using escape decoding
 * and a strict CSS property allowlist (blocks UI-redressing overlays like
 * `position: fixed/absolute/sticky`, `z-index`, `inset`, and CSS `url()`/`expression()`).
 */
export function sanitizeInlineStyle(styleVal: string): string {
  if (!styleVal || typeof styleVal !== 'string') return '';
  const decodedFull = decodeCssEscapes(styleVal);

  const safeDecls: string[] = [];
  const declarations = decodedFull.split(';');
  for (const decl of declarations) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawProp = decl.slice(0, colonIdx).trim().toLowerCase();
    const rawVal = decl.slice(colonIdx + 1).trim();
    if (!rawProp || !rawVal) continue;
    if (!SAFE_CSS_PROPERTIES.has(rawProp)) continue;
    if (isDangerousCssFragment(rawVal)) continue;

    const valLower = rawVal.toLowerCase().replace(/\s*!important\s*$/i, '').trim();
    if (rawProp === 'position' && !ALLOWED_POSITION_VALUES.has(valLower)) {
      continue;
    }
    if (rawProp === 'display' && BLOCKED_DISPLAY_VALUES.has(valLower)) {
      continue;
    }
    // Reject angle brackets, quotes, or ampersands that could break HTML attribute serialization
    if (/[<>"'&]/.test(rawVal)) continue;

    safeDecls.push(`${rawProp}: ${rawVal}`);
  }

  return safeDecls.join('; ');
}

function escapeHtmlAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttrDelimiters(value: string): string {
  return value
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeTagAttributes(rawAttrs: string): string {
  const out: string[] = [];
  const len = rawAttrs.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(rawAttrs[i])) i += 1;
    if (i >= len || rawAttrs[i] === '/') break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(rawAttrs[i])) i += 1;
    const attrName = rawAttrs.slice(nameStart, i);
    if (!attrName) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(rawAttrs[i])) i += 1;
    let hasValue = false;
    let quoteChar = '';
    let attrVal = '';

    if (i < len && rawAttrs[i] === '=') {
      hasValue = true;
      i += 1;
      while (i < len && /\s/.test(rawAttrs[i])) i += 1;
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        quoteChar = rawAttrs[i];
        i += 1;
        const valStart = i;
        while (i < len && rawAttrs[i] !== quoteChar) i += 1;
        attrVal = rawAttrs.slice(valStart, i);
        if (i < len && rawAttrs[i] === quoteChar) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(rawAttrs[i])) i += 1;
        attrVal = rawAttrs.slice(valStart, i);
      }
    }

    const lowerName = attrName.toLowerCase();
    if (lowerName.startsWith('on') || FORBIDDEN_HTML_ATTRS.has(lowerName)) {
      continue;
    }

    // Native image hints are enumerated, non-executable attributes. Keep
    // only valid values so sanitizer and browser behavior stay predictable.
    if (lowerName === 'loading' || lowerName === 'decoding') {
      const value = attrVal.trim().toLowerCase();
      if (hasValue && (lowerName === 'loading' ? /^(lazy|eager)$/.test(value) : /^(async|sync|auto)$/.test(value))) {
        out.push(`${lowerName}="${value}"`);
      }
      continue;
    }

    if (hasValue && (lowerName === 'href' || lowerName === 'src' || lowerName === 'action')) {
      if (isDangerousUriValue(attrVal)) {
        out.push(`${attrName}=""`);
        continue;
      }
    }

    if (hasValue && lowerName === 'data-file-url') {
      if (isDangerousDataFileUrl(attrVal)) {
        out.push(`${attrName}=""`);
        continue;
      }
    }

    if (hasValue && lowerName === 'style') {
      const cleanedStyle = sanitizeInlineStyle(attrVal);
      if (cleanedStyle) {
        out.push(`style="${escapeHtmlAttrValue(cleanedStyle)}"`);
      } else {
        out.push('style=""');
      }
      continue;
    }

    if (hasValue) {
      out.push(`${attrName}="${escapeHtmlAttrDelimiters(attrVal)}"`);
    } else {
      out.push(attrName);
    }
  }

  return out.length > 0 ? ` ${out.join(' ')}` : '';
}

function sanitizeHtmlLinear(input: string): string {
  const out: string[] = [];
  const len = input.length;
  let i = 0;
  let skipBlockTag: string | null = null;

  while (i < len) {
    if (input[i] === '<') {
      let quote: string | null = null;
      let closeIdx = -1;
      for (let j = i + 1; j < len; j += 1) {
        const c = input[j];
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

      const inner = input.slice(i + 1, closeIdx).trim();
      if (!inner || inner.startsWith('!--')) {
        i = closeIdx + 1;
        continue;
      }

      const isClosing = inner.startsWith('/');
      const isSelfClosing = !isClosing && inner.endsWith('/');
      const body = (isClosing ? inner.slice(1) : isSelfClosing ? inner.slice(0, -1) : inner).trim();
      let nameEnd = 0;
      while (nameEnd < body.length && !/[\s/]/.test(body[nameEnd])) nameEnd += 1;
      const tagName = body.slice(0, nameEnd);
      const lowerTag = tagName.toLowerCase();

      if (skipBlockTag) {
        if (isClosing && lowerTag === skipBlockTag) {
          skipBlockTag = null;
        }
        i = closeIdx + 1;
        continue;
      }

      if (!tagName || FORBIDDEN_HTML_TAGS.has(lowerTag)) {
        if (!isClosing && !isSelfClosing && FORBIDDEN_BLOCK_TAGS.has(lowerTag)) {
          skipBlockTag = lowerTag;
        }
        i = closeIdx + 1;
        continue;
      }

      if (isClosing) {
        out.push(`</${tagName}>`);
      } else {
        const rest = body.slice(nameEnd);
        const cleanAttrs = sanitizeTagAttributes(rest);
        out.push(`<${tagName}${cleanAttrs}${isSelfClosing ? ' /' : ''}>`);
      }

      i = closeIdx + 1;
      continue;
    }

    // Copy a whole text span at once, not one array element per character.
    // The next iteration still parses every tag and all its attributes.
    const nextTag = input.indexOf('<', i);
    const end = nextTag === -1 ? len : nextTag;
    if (!skipBlockTag) out.push(input.slice(i, end));
    i = end;
  }

  return out.join('');
}

/**
 * Sanitizes rich note HTML using DOMPurify (when DOM is present) followed by
 * a linear-time defense-in-depth sanitizer enforcing safe URIs and strict inline CSS allowlists.
 */
export function sanitizeNoteHTML(dirty: string): string {
  if (!dirty || typeof dirty !== 'string') return '';

  let clean = dirty;

  // 1. First pass through DOMPurify if in DOM environment (Browser / jsdom)
  if (typeof window !== 'undefined') {
    try {
      interface DOMPurifyLike {
        sanitize: (source: string, config?: Record<string, unknown>) => string;
      }
      const domPurifyCandidate: unknown = DOMPurify;
      let purifier: DOMPurifyLike | null = null;
      if (
        domPurifyCandidate &&
        typeof domPurifyCandidate === 'object' &&
        'sanitize' in domPurifyCandidate &&
        typeof (domPurifyCandidate as DOMPurifyLike).sanitize === 'function'
      ) {
        purifier = domPurifyCandidate as DOMPurifyLike;
      } else if (typeof domPurifyCandidate === 'function') {
        const factory = domPurifyCandidate as (win: Window) => DOMPurifyLike;
        const created = factory(window);
        if (created && typeof created.sanitize === 'function') {
          purifier = created;
        }
      }

      if (purifier) {
        clean = purifier.sanitize(clean, {
          ALLOWED_TAGS: [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins',
            'sub', 'sup', 'small', 'font', 'mark', 'code', 'pre', 'kbd',
            'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'details', 'summary', 'figure', 'figcaption',
            'span', 'div', 'br', 'hr', 'a', 'img',
            'table', 'caption', 'tr', 'td', 'th', 'tbody', 'thead', 'tfoot', 'colgroup', 'col',
            'svg', 'line', 'path', 'circle', 'rect', 'polyline', 'polygon', 'text', 'button',
          ],
          ALLOWED_ATTR: [
            'href', 'target', 'rel', 'src', 'alt', 'title', 'class', 'style', 'width', 'height', 'loading', 'decoding',
            'color', 'face', 'size', 'colspan', 'rowspan', 'align', 'valign', 'start', 'reversed', 'dir', 'open',
            'role', 'aria-label', 'aria-checked', 'aria-hidden',
            'contenteditable', 'data-media-type', 'data-image-id', 'data-checked', 'data-id', 'data-url', 'data-name', 'data-size',
            'data-file-id', 'data-file-url', 'data-file-name', 'data-file-ext', 'data-file-size', 'data-note-format', 'download',
            'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill', 'viewBox', 'type',
            'x1', 'y1', 'x2', 'y2', 'd', 'cx', 'cy', 'r', 'x', 'y', 'rx', 'ry', 'points',
            'text-anchor', 'dominant-baseline', 'font-size', 'font-weight', 'font-family', 'letter-spacing',
            'textLength', 'lengthAdjust', 'textlength', 'lengthadjust',
          ],
          ALLOW_DATA_ATTR: true,
          FORBID_TAGS: [
            'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'select', 'textarea',
            'base', 'meta', 'link', 'frame', 'frameset', 'applet', 'template', 'noscript', 'marquee',
            'math', 'mtext', 'mglyph', 'malignmark', 'annotation-xml',
            'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set', 'use', 'handler', 'discard', 'feimage',
          ],
          FORBID_ATTR: [
            'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onbegin', 'onend',
            'onanimationstart', 'ontoggle', 'formaction', 'srcdoc', 'xlink:href', 'dynsrc', 'lowsrc',
          ],
        });
      }
    } catch (err) { logRecoveredError('sanitizeHtml', err); }
  }

  // 2. Headless/Defense-in-depth linear-time HTML + strict CSS allowlist pass
  return sanitizeHtmlLinear(clean);
}
