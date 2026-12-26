import { sanitizeUrl } from '@/lib/utils';
import { extractSmartChipsFromText, type SmartOcrChip } from '@/services/smartChips';

// ─────────────────────────────────────────────────────────────────────────────
// 1. ADAPTIVE APPLE NOTE TEXT COLOR PALETTE (Light & Dark Mode WCAG AA)
// ─────────────────────────────────────────────────────────────────────────────

export type NoteTextColorId =
  | 'default'
  | 'red'
  | 'orange'
  | 'amber'
  | 'green'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'gray';

export interface NoteTextColorSpec {
  id: NoteTextColorId;
  label: string;
  lightHex: string;
  darkHex: string;
  swatchHex: string;
}

export const NOTE_TEXT_COLORS: readonly NoteTextColorSpec[] = [
  { id: 'default', label: 'Mặc định', lightHex: '', darkHex: '', swatchHex: '#1d1d1f' },
  { id: 'red', label: 'Đỏ', lightHex: '#e02424', darkHex: '#ff453a', swatchHex: '#ff3b30' },
  { id: 'orange', label: 'Cam', lightHex: '#ea580c', darkHex: '#ff9f0a', swatchHex: '#ff9500' },
  { id: 'amber', label: 'Vàng', lightHex: '#ca8a04', darkHex: '#ffd60a', swatchHex: '#f5b800' },
  { id: 'green', label: 'Xanh lá', lightHex: '#16a34a', darkHex: '#30d158', swatchHex: '#34c759' },
  { id: 'teal', label: 'Xanh ngọc', lightHex: '#0891b2', darkHex: '#40c8e0', swatchHex: '#00b4d8' },
  { id: 'blue', label: 'Xanh dương', lightHex: '#0071e3', darkHex: '#4da6ff', swatchHex: '#007aff' },
  { id: 'purple', label: 'Tím', lightHex: '#9333ea', darkHex: '#bf5af2', swatchHex: '#af52de' },
  { id: 'pink', label: 'Hồng', lightHex: '#e11d48', darkHex: '#ff375f', swatchHex: '#ff2d55' },
] as const;

const LEGACY_TEXT_COLORS: readonly NoteTextColorSpec[] = [
  { id: 'gray', label: 'Xám ghi', lightHex: '#6e6e73', darkHex: '#98989f', swatchHex: '#8e8e93' },
] as const;

export const NOTE_TEXT_COLOR_MAP: Record<NoteTextColorId, NoteTextColorSpec> = [
  ...NOTE_TEXT_COLORS,
  ...LEGACY_TEXT_COLORS,
].reduce((acc, item) => {
  acc[item.id] = item;
  return acc;
}, {} as Record<NoteTextColorId, NoteTextColorSpec>);

const normalizeCssColorToHex = (raw: string | null | undefined): string => {
  if (!raw) return '';
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  const rgb = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
  if (rgb) {
    const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
  }
  return '';
};

const HEX_TO_COLOR_ID = new Map<string, NoteTextColorId>();
for (const c of [...NOTE_TEXT_COLORS, ...LEGACY_TEXT_COLORS]) {
  if (c.lightHex) HEX_TO_COLOR_ID.set(c.lightHex.toLowerCase(), c.id);
  if (c.darkHex) HEX_TO_COLOR_ID.set(c.darkHex.toLowerCase(), c.id);
  if (c.id !== 'default') HEX_TO_COLOR_ID.set(c.swatchHex.toLowerCase(), c.id);
}

export function resolveColorIdFromValue(rawColor: string | null | undefined): NoteTextColorId {
  if (!rawColor) return 'default';
  const trimmed = rawColor.trim().toLowerCase() as NoteTextColorId;
  if (trimmed in NOTE_TEXT_COLOR_MAP) return trimmed;
  const hex = normalizeCssColorToHex(rawColor);
  if (hex && HEX_TO_COLOR_ID.has(hex)) {
    return HEX_TO_COLOR_ID.get(hex)!;
  }
  return 'default';
}

const INLINE_FORMAT_TAGS = new Set([
  'span',
  'font',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'del',
  'a',
  'code',
  'mark',
]);

function findFirstInlineOrTextElement(node: Node | null, editorEl: HTMLElement): HTMLElement | null {
  if (!node) return null;
  if (node.nodeType === 3) {
    if ((node.textContent ?? '').length === 0) return null;
    const parent = node.parentElement;
    return parent && (parent === editorEl || editorEl.contains(parent)) ? parent : null;
  }
  if (node.nodeType !== 1) return null;
  const el = node as HTMLElement;
  if (el !== editorEl && !editorEl.contains(el)) return null;

  const children = el.childNodes;
  if (children && children.length > 0) {
    for (let i = 0; i < children.length; i++) {
      const found = findFirstInlineOrTextElement(children[i], editorEl);
      if (found) return found;
    }
  }

  const tag = el.tagName?.toLowerCase?.() || '';
  if (el.getAttribute?.('data-note-color') || INLINE_FORMAT_TAGS.has(tag)) {
    return el;
  }
  return null;
}

/**
 * Resolves the deepest inline/text-bearing HTMLElement inside the current selection.
 * Fixes browsers setting `selection.anchorNode` to a parent block element (`<div>`, `<h1>`)
 * with `anchorOffset = 0` when selecting a whole line, triple-clicking, or dragging from block start,
 * where `<span data-note-color="red">` or `<b>`/`<i>` is a child node rather than an ancestor.
 */
export function resolveSelectionTargetElement(
  selection: Selection | null,
  editorEl: HTMLElement | null
): HTMLElement | null {
  if (!selection || !editorEl) return null;

  const isInsideEditor = (node: Node | null): boolean =>
    Boolean(node && (node === editorEl || editorEl.contains(node)));

  if (
    typeof selection.rangeCount === 'number' &&
    selection.rangeCount > 0 &&
    typeof selection.getRangeAt === 'function'
  ) {
    try {
      const range = selection.getRangeAt(0);
      const startContainer = range.startContainer;
      if (isInsideEditor(startContainer)) {
        if (startContainer.nodeType === 3) {
          const textLen = startContainer.textContent?.length ?? 0;
          if (range.collapsed || range.startOffset < textLen) {
            const parent = startContainer.parentElement;
            if (parent && isInsideEditor(parent)) return parent;
          }
        } else if (startContainer.nodeType === 1) {
          const startEl = startContainer as HTMLElement;
          const childAtOffset =
            startEl.childNodes?.[range.startOffset] ??
            (range.collapsed && range.startOffset > 0 ? startEl.childNodes?.[range.startOffset - 1] : null) ??
            null;
          if (childAtOffset) {
            const descended = findFirstInlineOrTextElement(childAtOffset, editorEl);
            if (descended) return descended;
            if (childAtOffset.nodeType === 1 && isInsideEditor(childAtOffset)) {
              return childAtOffset as HTMLElement;
            }
          }
        }

        if (!range.collapsed) {
          const root = range.commonAncestorContainer;
          if (root && isInsideEditor(root)) {
            if (typeof document !== 'undefined' && typeof document.createTreeWalker === 'function') {
              const walker = document.createTreeWalker(root, 4); // NodeFilter.SHOW_TEXT = 4
              let current: Node | null = walker.nextNode();
              while (current) {
                const hasText = (current.textContent ?? '').length > 0;
                const intersects =
                  typeof range.intersectsNode === 'function' ? range.intersectsNode(current) : true;
                if (hasText && intersects) {
                  const parent = current.parentElement;
                  if (parent && isInsideEditor(parent)) return parent;
                }
                current = walker.nextNode();
              }
            }
            const fallbackDescended = findFirstInlineOrTextElement(root, editorEl);
            if (fallbackDescended) return fallbackDescended;
          }
        }
      }
    } catch {
      // Fall through to anchorNode resolution
    }
  }

  const anchor = selection.anchorNode;
  if (!anchor || !isInsideEditor(anchor)) return null;

  if (anchor.nodeType === 3) {
    const parent = anchor.parentElement;
    return parent && isInsideEditor(parent) ? parent : null;
  }

  if (anchor.nodeType === 1) {
    const anchorEl = anchor as HTMLElement;
    const offset = typeof selection.anchorOffset === 'number' ? selection.anchorOffset : 0;
    const childAtOffset =
      anchorEl.childNodes?.[offset] ??
      (offset > 0 ? anchorEl.childNodes?.[offset - 1] : null) ??
      null;
    if (childAtOffset) {
      const descended = findFirstInlineOrTextElement(childAtOffset, editorEl);
      if (descended) return descended;
    }
    const firstInAnchor = findFirstInlineOrTextElement(anchorEl, editorEl);
    if (firstInAnchor) return firstInAnchor;
    return anchorEl;
  }

  return null;
}

/**
 * Detects the active NoteTextColorId at the current Selection inside editorEl.
 */
export function detectActiveTextColorId(
  selection: Selection | null,
  editorEl: HTMLElement | null
): NoteTextColorId {
  if (!selection || !editorEl) return 'default';

  let node: HTMLElement | null = resolveSelectionTargetElement(selection, editorEl);
  if (!node) return 'default';

  while (node && node !== editorEl) {
    const attrColor = node.getAttribute('data-note-color');
    if (attrColor) {
      return resolveColorIdFromValue(attrColor);
    }
    const inlineColor = node.style?.color || node.getAttribute('color');
    if (inlineColor) {
      const resolved = resolveColorIdFromValue(inlineColor);
      if (resolved !== 'default') return resolved;
    }
    node = node.parentElement;
  }
  return 'default';
}

export interface EditorActiveFormats {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  headingLevel: 0 | 1 | 2 | 3;
  bullet: boolean;
  number: boolean;
  textColor: NoteTextColorId;
}

export const DEFAULT_EDITOR_ACTIVE_FORMATS: EditorActiveFormats = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  headingLevel: 0,
  bullet: false,
  number: false,
  textColor: 'default',
};

export function areEditorFormatsEqual(
  a: EditorActiveFormats,
  b: EditorActiveFormats
): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.headingLevel === b.headingLevel &&
    a.bullet === b.bullet &&
    a.number === b.number &&
    a.textColor === b.textColor
  );
}

function safeQueryCommandState(cmd: string): boolean {
  try {
    return typeof document !== 'undefined' && typeof document.queryCommandState === 'function'
      ? Boolean(document.queryCommandState(cmd))
      : false;
  } catch {
    return false;
  }
}

/**
 * Pure detector for active formatting states at the current Selection inside editorEl.
 * Combines DOM ancestor inspection (descending from block-level anchors into child inline nodes)
 * with `document.queryCommandState` so collapsed carets and full-line selections sync reliably
 * across Chrome, Edge, Safari, and Firefox without falsely flagging `bold` solely because
 * an H1/H2/H3 heading applies CSS `font-weight: bold`.
 */
export function syncActiveFormatsFromSelection(
  sel: Selection | null,
  editorEl: HTMLElement | null
): EditorActiveFormats {
  if (!sel || !editorEl || sel.rangeCount === 0) {
    return DEFAULT_EDITOR_ACTIVE_FORMATS;
  }

  const startEl: HTMLElement | null = resolveSelectionTargetElement(sel, editorEl);
  if (!startEl) {
    return DEFAULT_EDITOR_ACTIVE_FORMATS;
  }

  let headingLevel: 0 | 1 | 2 | 3 = 0;
  let hasBoldDom = false;
  let hasItalicDom = false;
  let hasUnderlineDom = false;
  let hasStrikeDom = false;
  let hasBulletDom = false;
  let hasNumberDom = false;

  let cur: HTMLElement | null = startEl;
  while (cur && cur !== editorEl) {
    const tag = cur.tagName.toLowerCase();
    if (headingLevel === 0) {
      if (tag === 'h1') headingLevel = 1;
      else if (tag === 'h2') headingLevel = 2;
      else if (tag === 'h3') headingLevel = 3;
    }

    if (tag === 'b' || tag === 'strong') {
      hasBoldDom = true;
    } else if (tag !== 'h1' && tag !== 'h2' && tag !== 'h3') {
      const fw = cur.style?.fontWeight?.trim().toLowerCase();
      if (fw === 'bold' || fw === 'bolder' || (fw && Number(fw) >= 600)) {
        hasBoldDom = true;
      }
    }

    if (tag === 'i' || tag === 'em' || cur.style?.fontStyle?.trim().toLowerCase() === 'italic') {
      hasItalicDom = true;
    }

    const textDec = `${cur.style?.textDecoration || ''} ${cur.style?.textDecorationLine || ''}`.toLowerCase();
    if (tag === 'u' || textDec.includes('underline')) {
      hasUnderlineDom = true;
    }
    if (tag === 's' || tag === 'strike' || tag === 'del' || textDec.includes('line-through')) {
      hasStrikeDom = true;
    }

    if (tag === 'ul') hasBulletDom = true;
    if (tag === 'ol') hasNumberDom = true;

    cur = cur.parentElement;
  }

  // Inside H1/H2/H3, browsers report queryCommandState('bold') === true due to heading CSS font-weight.
  // Only highlight Bold when an explicit <b>/<strong> or inline bold span is present inside the heading.
  const bold = headingLevel > 0 ? hasBoldDom : hasBoldDom || safeQueryCommandState('bold');
  const italic = hasItalicDom || safeQueryCommandState('italic');
  const underline = hasUnderlineDom || safeQueryCommandState('underline');
  const strike = hasStrikeDom || safeQueryCommandState('strikeThrough');
  const bullet = hasBulletDom || safeQueryCommandState('insertUnorderedList');
  const number = hasNumberDom || safeQueryCommandState('insertOrderedList');
  const textColor = detectActiveTextColorId(sel, editorEl);

  return {
    bold,
    italic,
    underline,
    strike,
    headingLevel,
    bullet,
    number,
    textColor,
  };
}

const unwrapIfEmptySpan = (el: HTMLElement) => {
  const tag = el.tagName.toLowerCase();
  if (tag !== 'span' && tag !== 'font') return;
  const hasStyle = Boolean(el.getAttribute('style')?.trim());
  const hasClass = Boolean(el.getAttribute('class')?.trim());
  const hasData = Array.from(el.attributes).some((a) => a.name.startsWith('data-'));
  if (!hasStyle && !hasClass && !hasData) {
    el.replaceWith(...Array.from(el.childNodes));
  }
};

/**
 * Applies a curated adaptive text color (or resets to 'default') inside a contentEditable editor
 * while preserving Bold/Italic/Underline/Heading formatting and browser undo history.
 */
export function applyNoteTextColor(editorEl: HTMLElement, colorId: NoteTextColorId): boolean {
  const spec = NOTE_TEXT_COLOR_MAP[colorId];
  if (!spec) return false;

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !editorEl.contains(sel.anchorNode)) {
    return false;
  }

  if (colorId === 'default') {
    const range = sel.getRangeAt(0);
    if (range.collapsed) {
      // If caret is inside a colored span, split out cleanly or clear style if empty
      const startEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement;
      const coloredAncestor = startEl?.closest('[data-note-color], font[color], span[style*="color"]') as HTMLElement | null;
      if (coloredAncestor && editorEl.contains(coloredAncestor)) {
        const afterRange = document.createRange();
        afterRange.setStart(range.endContainer, range.endOffset);
        afterRange.setEndAfter(coloredAncestor);
        const trailingFrag = afterRange.extractContents();
        const resetSpan = document.createElement('span');
        const zwsp = document.createTextNode('\u200B');
        resetSpan.appendChild(zwsp);
        coloredAncestor.parentNode?.insertBefore(resetSpan, coloredAncestor.nextSibling);
        if (trailingFrag.textContent && trailingFrag.textContent.length > 0) {
          resetSpan.parentNode?.insertBefore(trailingFrag, resetSpan.nextSibling);
        }
        const nextRange = document.createRange();
        nextRange.setStart(zwsp, 1);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        return true;
      }
      return false;
    }

    // Non-collapsed selection: use a sentinel color via execCommand so browser splits spans cleanly
    // while preserving <b>/<i>/<u>/<s>/<h1>..<h3> AND keeping native Ctrl+Z undo!
    const sentinelHex = '#010203';
    try {
      document.execCommand('styleWithCSS', false, 'true');
      document.execCommand('foreColor', false, sentinelHex);
    } catch {
      return false;
    }

    const candidates = Array.from(
      editorEl.querySelectorAll<HTMLElement>('[data-note-color], span[style*="color"], font[color]')
    );
    for (const el of candidates) {
      const hex = normalizeCssColorToHex(el.style?.color || el.getAttribute('color'));
      if (hex === sentinelHex) {
        el.style.removeProperty('color');
        el.removeAttribute('color');
        el.removeAttribute('data-note-color');
        if (!el.getAttribute('style')?.trim()) el.removeAttribute('style');
        unwrapIfEmptySpan(el);
      }
    }
    return true;
  }

  // Apply chosen adaptive palette color
  try {
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand('foreColor', false, spec.lightHex);
  } catch {
    return false;
  }

  // Stamp data-note-color on newly colored spans/fonts so Dark Mode CSS adapts automatically
  const targetHex = spec.lightHex.toLowerCase();
  const coloredNodes = Array.from(
    editorEl.querySelectorAll<HTMLElement>('span[style*="color"], font[color]')
  );
  for (const el of coloredNodes) {
    const hex = normalizeCssColorToHex(el.style?.color || el.getAttribute('color'));
    if (hex === targetHex) {
      if (el.tagName.toLowerCase() === 'font') {
        const span = document.createElement('span');
        span.setAttribute('data-note-color', spec.id);
        span.style.color = spec.lightHex;
        while (el.firstChild) span.appendChild(el.firstChild);
        el.replaceWith(span);
      } else {
        el.setAttribute('data-note-color', spec.id);
      }
    }
  }

  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. SMART ENTITY RECOGNITION (PHONE, EMAIL, LINK) FOR NOTE TEXT & DOM
// ─────────────────────────────────────────────────────────────────────────────

export type NoteSmartEntityType = 'url' | 'email' | 'phone';

export interface InlineSmartEntityMatch {
  type: NoteSmartEntityType;
  start: number;
  end: number;
  raw: string;
  value: string;
  label: string;
  href: string;
}

const AMBIGUOUS_CODE_EXTS = new Set(['sh', 'cc', 'so', 'pl', 'to', 'in', 'me', 'be', 'it', 'es', 'id', 'ms']);
const KNOWN_SHORT_DOMAINS = new Set(['youtu.be', 'zalo.me', 't.me', 'bit.ly', 'forms.gle', 'goo.gl', 'fb.me', 'wa.me', 'aka.ms', 'amzn.to']);

const NON_PHONE_PREFIX_RE =
  /(?:STK|Tài\s*khoản|TK|MST|Mã\s*số\s*thuế|CCCD|CMND|Passport|Hộ\s*chiếu|PO|Đơn\s*hàng|HĐ|Hóa\s*đơn|Mã\s*đơn|Barcode|SKU|EAN|VNĐ|VND|₫)\s*[:.#-]?\s*$/i;

const URL_END_PUNCT = new Set(['.', ',', ';', ':', '!', '?', "'", '"', '\u201C', '\u201D', '\u2018', '\u2019', '…']);
const EMAIL_END_PUNCT = new Set(['.', ',', ';', ':', '!', '?', ')', '"', "'"]);

const stripTrailingCharSet = (input: string, chars: Set<string>): string => {
  let end = input.length;
  while (end > 0 && chars.has(input[end - 1])) {
    end -= 1;
  }
  return end === input.length ? input : input.slice(0, end);
};

const trimBalancedUrlEnd = (raw: string): string => {
  let out = stripTrailingCharSet(raw, URL_END_PUNCT);
  while (out.endsWith(')') || out.endsWith(']') || out.endsWith('}')) {
    const closeCh = out[out.length - 1];
    const openCh = closeCh === ')' ? '(' : closeCh === ']' ? '[' : '{';
    let opens = 0;
    let closes = 0;
    for (let i = 0; i < out.length; i += 1) {
      if (out[i] === openCh) opens += 1;
      else if (out[i] === closeCh) closes += 1;
    }
    if (closes > opens) {
      out = stripTrailingCharSet(out.slice(0, -1), URL_END_PUNCT);
    } else {
      break;
    }
  }
  return out;
};

const isValidDnsHostname = (host: string): boolean => {
  if (!host || !host.includes('.') || host.startsWith('-') || host.endsWith('-')) return false;
  const labels = host.split('.');
  return labels.every((lbl) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(lbl));
};

export const formatPhoneDisplay = (digits: string): string => {
  const clean = (digits || '').replace(/[\u200B-\u200D\uFEFF\s./()_-]/g, '');
  if (clean.startsWith('+') && !clean.startsWith('+84')) {
    return clean.replace(/^(\+\d{1,3})(\d{3})(\d{3})(\d+)$/, '$1 $2 $3 $4');
  }
  let local = clean;
  if (local.startsWith('+840')) local = `0${local.slice(4)}`;
  else if (local.startsWith('+84')) local = `0${local.slice(3)}`;
  else if (local.startsWith('00840')) local = `0${local.slice(5)}`;
  else if (local.startsWith('0084')) local = `0${local.slice(4)}`;
  else if (local.startsWith('840') && local.length >= 12) local = `0${local.slice(3)}`;
  else if (local.startsWith('84') && local.length >= 11) local = `0${local.slice(2)}`;
  if (/^(?:1800|1900)\d{4,6}$/.test(local)) {
    return local.length === 8
      ? `${local.slice(0, 4)} ${local.slice(4)}`
      : `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`.trim();
  }
  if (local.length === 10) {
    return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
  }
  if (local.length === 11 && local.startsWith('02')) {
    const isMetro = local.startsWith('024') || local.startsWith('028');
    return isMetro
      ? `${local.slice(0, 3)} ${local.slice(3, 7)} ${local.slice(7)}`
      : `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
  }
  return local;
};

/**
 * Checks whether a phone string is eligible for a Zalo button.
 * Excludes VN landlines (02x...), hotlines (1800/1900), and short service codes.
 * Only VN mobile prefixes (03x, 05x, 07x, 08x, 09x / +84 3/5/7/8/9) and valid
 * international mobile numbers are eligible.
 */
export const normalizePhoneKey = (phone: string): string => {
  const cleaned = (phone || '').replace(/[^\d+]/g, '');
  if (cleaned.startsWith('+84')) return `0${cleaned.slice(3)}`;
  if (cleaned.startsWith('0084')) return `0${cleaned.slice(4)}`;
  if (cleaned.startsWith('84') && cleaned.length === 11) return `0${cleaned.slice(2)}`;
  return cleaned;
};

export const isZaloEligiblePhone = (phone: string): boolean => {
  const normalized = normalizePhoneKey(phone);
  if (!normalized) return false;
  if (/^(?:1800|1900)\d*/.test(normalized)) return false;
  if (/^02\d{8,9}$/.test(normalized)) return false;
  if (/^0[35789]\d{8}$/.test(normalized)) return true;
  if (/^\+(?!84)\d{8,14}$/.test(normalized)) return true;
  return false;
};

/**
 * Finds all non-overlapping Email, URL, and Phone matches in a plain text string.
 * Designed for safe inline DOM linkification with zero false positives on prices, dates, or bank numbers.
 */
export function findSmartEntitiesInText(text: string): InlineSmartEntityMatch[] {
  if (!text || text.length < 4) return [];

  const matches: InlineSmartEntityMatch[] = [];
  const occupied: Array<[number, number]> = [];

  const overlaps = (s: number, e: number): boolean =>
    occupied.some(([os, oe]) => s < oe && e > os);

  const claim = (match: InlineSmartEntityMatch) => {
    if (match.end <= match.start || overlaps(match.start, match.end)) return;
    occupied.push([match.start, match.end]);
    matches.push(match);
  };

  // 1. Emails first (so email domains are never matched as bare URLs)
  const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+/g;
  let m: RegExpExecArray | null;
  while ((m = emailRe.exec(text)) !== null) {
    const raw = m[0];
    if (raw.includes('..')) continue;
    const trimmed = stripTrailingCharSet(raw, EMAIL_END_PUNCT);
    const cleaned = trimmed.toLowerCase();
    const parts = cleaned.split('@');
    const tld = parts[1]?.split('.').pop() ?? '';
    if (
      parts.length === 2 &&
      parts[0].length >= 1 &&
      !parts[0].endsWith('.') &&
      parts[1].includes('.') &&
      /^[a-z]{2,14}$/.test(tld)
    ) {
      claim({
        type: 'email',
        start: m.index,
        end: m.index + trimmed.length,
        raw: trimmed,
        value: cleaned,
        label: cleaned,
        href: `mailto:${encodeURIComponent(cleaned)}`,
      });
    }
  }

  // 2. Full URLs (http:// or https://)
  const fullUrlRe = /https?:\/\/[^\s<>"'\u201C\u201D\u2018\u2019]+/gi;
  while ((m = fullUrlRe.exec(text)) !== null) {
    const cleaned = trimBalancedUrlEnd(m[0]);
    const safeUrl = sanitizeUrl(cleaned);
    if (!safeUrl) continue;
    try {
      const parsed = new URL(safeUrl);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!isValidDnsHostname(host)) continue;
      const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      const label = `${host}${pathPart.length > 26 ? `${pathPart.slice(0, 26)}…` : pathPart}`;
      claim({
        type: 'url',
        start: m.index,
        end: m.index + cleaned.length,
        raw: cleaned,
        value: safeUrl,
        label,
        href: safeUrl,
      });
    } catch {
      // Ignore invalid URL
    }
  }

  // 3. Bare domains (www.example.com, buyo-studio.vercel.app, zalo.me/g/abc, maps.app.goo.gl/...)
  const bareDomainRe =
    /(?<![@/\w.-])(?:www\.)?[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.(?:com|vn|net|org|app|io|me|co|edu|gov|gg|ly|gle|dev|ai|gl|be|to|sh|tv|cc|info|biz|site|store|shop|cloud|tech|page|link|xyz|pro|online|digital|agency|studio|design|news|blog|media|live|vip|top|asia|us|uk|jp|kr|sg|au|ca|de|fr|tw|hk|cn|th|my|id|ph|eu|in|ee|ms|so|fm|im|it|es|nl|ch|se|pl|br|nz)(?:\.(?:vn|uk|au|sg|tw|jp|kr|hk|cn|th|my|id|ph|in|nz|br|mx|za))?(?:\/[^\s<>"'\u201C\u201D\u2018\u2019]*)?/gi;
  while ((m = bareDomainRe.exec(text)) !== null) {
    const cleaned = trimBalancedUrlEnd(m[0]);
    if (cleaned.length < 4 || cleaned.includes('..')) continue;
    const lowerClean = cleaned.toLowerCase();
    const hasPath = lowerClean.includes('/');
    const hostOnly = (hasPath ? lowerClean.slice(0, lowerClean.indexOf('/')) : lowerClean).replace(/^www\./, '');
    if (!isValidDnsHostname(hostOnly)) continue;
    const hostLabels = hostOnly.split('.');
    const ext = hostLabels[hostLabels.length - 1] ?? '';
    if (
      !lowerClean.startsWith('www.') &&
      !hasPath &&
      hostLabels.length === 2 &&
      AMBIGUOUS_CODE_EXTS.has(ext) &&
      !KNOWN_SHORT_DOMAINS.has(hostOnly)
    ) {
      continue;
    }
    const withProto = sanitizeUrl(`https://${cleaned}`);
    if (!withProto) continue;
    try {
      const parsed = new URL(withProto);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!isValidDnsHostname(host)) continue;
      const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      const label = `${host}${pathPart.length > 26 ? `${pathPart.slice(0, 26)}…` : pathPart}`;
      claim({
        type: 'url',
        start: m.index,
        end: m.index + cleaned.length,
        raw: cleaned,
        value: withProto,
        label,
        href: withProto,
      });
    } catch {
      // Ignore invalid domain
    }
  }

  // 4. Vietnamese & International Phone Numbers
  const isNonPhoneContext = (idx: number): boolean => {
    const lineStart = text.lastIndexOf('\n', idx - 1) + 1;
    const before = text.slice(Math.max(lineStart, idx - 32), idx);
    return NON_PHONE_PREFIX_RE.test(before);
  };

  const vnPhoneRe =
    /(?<![\d.])(?:(?:\(?(?:\+84|0084|84)\)?[\s\u200B-\u200D\uFEFF./_-]*0?|\(?0)(?:3|5|7|8|9)\)?(?:[\s\u200B-\u200D\uFEFF./_-]?\d){8}|(?:\(?(?:\+84|0084|84)\)?[\s\u200B-\u200D\uFEFF./_-]*0?|\(?0)2\d{1,2}\)?(?:[\s\u200B-\u200D\uFEFF./_-]?\d){7,8}|(?:1800|1900)(?:[\s\u200B-\u200D\uFEFF./_-]?\d){4,6})(?!\d)/g;
  while ((m = vnPhoneRe.exec(text)) !== null) {
    if (isNonPhoneContext(m.index)) continue;
    const raw = m[0];
    const rawDigits = raw.replace(/[\s\u200B-\u200D\uFEFF./()_-]/g, '');
    let normalizedLocal = rawDigits;
    if (normalizedLocal.startsWith('+840')) normalizedLocal = `0${normalizedLocal.slice(4)}`;
    else if (normalizedLocal.startsWith('+84')) normalizedLocal = `0${normalizedLocal.slice(3)}`;
    else if (normalizedLocal.startsWith('00840')) normalizedLocal = `0${normalizedLocal.slice(5)}`;
    else if (normalizedLocal.startsWith('0084')) normalizedLocal = `0${normalizedLocal.slice(4)}`;
    else if (normalizedLocal.startsWith('840') && normalizedLocal.length >= 12) normalizedLocal = `0${normalizedLocal.slice(3)}`;
    else if (normalizedLocal.startsWith('84') && normalizedLocal.length >= 11) normalizedLocal = `0${normalizedLocal.slice(2)}`;

    const isValid =
      /^0(?:3|5|7|8|9)\d{8}$/.test(normalizedLocal) ||
      /^02\d{9}$/.test(normalizedLocal) ||
      /^(?:1800|1900)\d{4,6}$/.test(normalizedLocal);
    if (!isValid) continue;

    claim({
      type: 'phone',
      start: m.index,
      end: m.index + raw.length,
      raw,
      value: normalizedLocal,
      label: formatPhoneDisplay(normalizedLocal),
      href: `tel:${normalizedLocal}`,
    });
  }

  const intlPhoneRe = /(?<![\d.])\+(?!84\b)(?:[1-9]\d{0,2})(?:[\s./_-]*\(?\d{1,4}\)?){2,5}(?!\d)/g;
  while ((m = intlPhoneRe.exec(text)) !== null) {
    if (isNonPhoneContext(m.index)) continue;
    const raw = m[0];
    const e164 = `+${raw.replace(/[^\d]/g, '')}`;
    const digitCount = e164.length - 1;
    if (digitCount >= 9 && digitCount <= 15) {
      claim({
        type: 'phone',
        start: m.index,
        end: m.index + raw.length,
        raw,
        value: e164,
        label: formatPhoneDisplay(e164),
        href: `tel:${e164}`,
      });
    }
  }

  matches.sort((a, b) => a.start - b.start);
  return matches;
}

const SKIP_LINKIFY_TAGS = new Set(['A', 'CODE', 'PRE', 'SCRIPT', 'STYLE', 'BUTTON', 'SVG', 'TEXTAREA', 'INPUT']);

const isInsideSkippedContainer = (node: Node, root: HTMLElement): boolean => {
  let cur: Node | null = node.parentNode;
  while (cur && cur !== root) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement;
      if (
        SKIP_LINKIFY_TAGS.has(el.tagName) ||
        el.getAttribute('contenteditable') === 'false' ||
        el.classList.contains('apple-img-wrapper') ||
        el.classList.contains('apple-file-attachment') ||
        el.classList.contains('apple-math-result-text')
      ) {
        return true;
      }
    }
    cur = cur.parentNode;
  }
  return false;
};

const createEntityAnchor = (doc: Document, match: InlineSmartEntityMatch): HTMLAnchorElement => {
  const a = doc.createElement('a');
  a.setAttribute('href', match.href);
  a.setAttribute('data-smart-entity', match.type);
  a.setAttribute('data-entity-value', match.value);
  a.setAttribute('data-entity-label', match.label);
  a.className = `apple-note-entity apple-note-entity-${match.type}`;
  if (match.type === 'url') {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.setAttribute('title', `Nhấp để thao tác hoặc Ctrl+Click mở ${match.label}`);
  } else if (match.type === 'phone') {
    a.setAttribute('title', `Nhấp để gọi / nhắn Zalo ${match.label}`);
  } else {
    a.setAttribute('title', `Nhấp để gửi email tới ${match.label}`);
  }
  a.textContent = match.raw;
  return a;
};

/**
 * Linkifies phone numbers, emails, and links inside a DOM container in-place.
 * Also heals/unwraps stale <a data-smart-entity> elements if their text was edited.
 * Returns true if any DOM mutations were made.
 */
export function linkifyContainerDom(root: HTMLElement): boolean {
  const doc = root.ownerDocument || document;
  let mutated = false;

  // 1. Validate existing smart-entity anchors (heal updated value or unwrap if edited into non-entity)
  const existingAnchors = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-smart-entity]'));
  for (const anchor of existingAnchors) {
    const text = anchor.textContent || '';
    const found = findSmartEntitiesInText(text);
    if (found.length === 1 && found[0].start === 0 && found[0].end === text.length) {
      const m = found[0];
      const expectedClass = `apple-note-entity apple-note-entity-${m.type}`;
      if (
        anchor.getAttribute('href') !== m.href ||
        anchor.getAttribute('data-smart-entity') !== m.type ||
        anchor.getAttribute('data-entity-value') !== m.value ||
        anchor.className !== expectedClass
      ) {
        anchor.setAttribute('href', m.href);
        anchor.setAttribute('data-smart-entity', m.type);
        anchor.setAttribute('data-entity-value', m.value);
        anchor.setAttribute('data-entity-label', m.label);
        anchor.className = expectedClass;
        if (m.type === 'url') {
          anchor.setAttribute('target', '_blank');
          anchor.setAttribute('rel', 'noopener noreferrer');
        } else {
          anchor.removeAttribute('target');
          anchor.removeAttribute('rel');
        }
        mutated = true;
      }
    } else {
      // User edited the text inside the anchor (e.g. added spaces or deleted digits) -> unwrap safely
      anchor.replaceWith(...Array.from(anchor.childNodes));
      mutated = true;
    }
  }

  // 2. Walk text nodes and wrap newly detected entities
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let curNode: Node | null;
  while ((curNode = walker.nextNode())) {
    if (curNode.nodeType === Node.TEXT_NODE && curNode.nodeValue && curNode.nodeValue.length >= 4) {
      if (!isInsideSkippedContainer(curNode, root)) {
        textNodes.push(curNode as Text);
      }
    }
  }

  for (const textNode of textNodes) {
    const text = textNode.nodeValue || '';
    const found = findSmartEntitiesInText(text);
    if (found.length === 0) continue;

    const frag = doc.createDocumentFragment();
    let cursor = 0;
    for (const match of found) {
      if (match.start > cursor) {
        frag.appendChild(doc.createTextNode(text.slice(cursor, match.start)));
      }
      frag.appendChild(createEntityAnchor(doc, match));
      cursor = match.end;
    }
    if (cursor < text.length) {
      frag.appendChild(doc.createTextNode(text.slice(cursor)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
    mutated = true;
  }

  return mutated;
}

/**
 * Pure HTML string linkifier (used inside ensureHtml on load/hydrate).
 */
export function linkifyNoteHtml(html: string): string {
  if (!html || typeof document === 'undefined') return html;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const changed = linkifyContainerDom(doc.body);
    return changed ? doc.body.innerHTML : html;
  } catch {
    return html;
  }
}

const getSelectionCharOffsets = (
  root: HTMLElement,
  sel: Selection
): { start: number; end: number } | null => {
  if (sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;

  const preStart = document.createRange();
  preStart.selectNodeContents(root);
  preStart.setEnd(range.startContainer, range.startOffset);
  const start = preStart.toString().length;

  const preEnd = document.createRange();
  preEnd.selectNodeContents(root);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const end = preEnd.toString().length;

  return { start, end };
};

const restoreSelectionCharOffsets = (
  root: HTMLElement,
  offsets: { start: number; end: number }
) => {
  const sel = window.getSelection();
  if (!sel) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let charIndex = 0;
  let startNode: Node | null = null;
  let startOff = 0;
  let endNode: Node | null = null;
  let endOff = 0;

  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    const len = cur.nodeValue?.length ?? 0;
    if (!startNode && charIndex + len >= offsets.start) {
      startNode = cur;
      startOff = Math.max(0, offsets.start - charIndex);
    }
    if (!endNode && charIndex + len >= offsets.end) {
      endNode = cur;
      endOff = Math.max(0, offsets.end - charIndex);
      break;
    }
    charIndex += len;
  }

  if (startNode && endNode) {
    const range = document.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, endOff);
    sel.removeAllRanges();
    sel.addRange(range);
  }
};

/**
 * Linkifies a live contentEditable editor in-place while preserving exact caret/selection offsets.
 */
export function linkifyEditorDomPreservingSelection(editorEl: HTMLElement): boolean {
  const sel = window.getSelection();
  const savedOffsets = sel && document.activeElement === editorEl ? getSelectionCharOffsets(editorEl, sel) : null;
  const mutated = linkifyContainerDom(editorEl);
  if (mutated && savedOffsets) {
    restoreSelectionCharOffsets(editorEl, savedOffsets);
  }
  return mutated;
}

/**
 * Extracts unique Phone, Email, and Link smart chips for the Note Smart Entities action bar.
 * Reuses the battle-tested `extractSmartChipsFromText` from liveTextService.
 */
export function extractNoteActionEntities(plainText: string): SmartOcrChip[] {
  if (!plainText || !plainText.trim()) return [];
  const all = extractSmartChipsFromText(plainText);
  return all.filter((c) => c.type === 'phone' || c.type === 'email' || c.type === 'url');
}
