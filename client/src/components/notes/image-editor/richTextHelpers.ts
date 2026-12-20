import type { TextCaseMode, TextRun, TextRunStyle } from './types';

export interface BaseTextStyle {
  color: string;
  fontFamily: string;
  fontSize: number;
  isBold: boolean;
  isItalic: boolean;
  isUnderline: boolean;
  isStrikethrough: boolean;
}

export function applyTextCase(text: string, mode?: TextCaseMode): string {
  if (!mode || mode === 'none') return text;
  if (mode === 'uppercase') return text.toLocaleUpperCase('vi-VN');
  if (mode === 'capitalize') {
    return text.replace(/(^|[\s(\["'“‘-])(\p{L})/gu, (_, sep: string, ch: string) => {
      return sep + ch.toLocaleUpperCase('vi-VN');
    });
  }
  return text;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stylesEqual(a?: TextRunStyle, b?: TextRunStyle): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.color === b.color &&
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.isBold === b.isBold &&
    a.isItalic === b.isItalic &&
    a.isUnderline === b.isUnderline &&
    a.isStrikethrough === b.isStrikethrough
  );
}

function stripDefaultStyle(style: TextRunStyle | undefined, base: BaseTextStyle): TextRunStyle | undefined {
  if (!style) return undefined;
  const cleaned: TextRunStyle = {};
  if (style.color && style.color.toLowerCase() !== base.color.toLowerCase()) {
    cleaned.color = style.color;
  }
  if (style.fontFamily && style.fontFamily !== base.fontFamily) {
    cleaned.fontFamily = style.fontFamily;
  }
  if (typeof style.fontSize === 'number' && Math.round(style.fontSize) !== Math.round(base.fontSize)) {
    cleaned.fontSize = Math.round(style.fontSize);
  }
  if (typeof style.isBold === 'boolean' && style.isBold !== base.isBold) {
    cleaned.isBold = style.isBold;
  }
  if (typeof style.isItalic === 'boolean' && style.isItalic !== base.isItalic) {
    cleaned.isItalic = style.isItalic;
  }
  if (typeof style.isUnderline === 'boolean' && style.isUnderline !== base.isUnderline) {
    cleaned.isUnderline = style.isUnderline;
  }
  if (typeof style.isStrikethrough === 'boolean' && style.isStrikethrough !== base.isStrikethrough) {
    cleaned.isStrikethrough = style.isStrikethrough;
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function normalizeRuns(runs: TextRun[], base: BaseTextStyle): TextRun[] {
  const merged: TextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const cleanedStyle = stripDefaultStyle(run.style, base);
    const prev = merged[merged.length - 1];
    if (prev && stylesEqual(prev.style, cleanedStyle)) {
      prev.text += run.text;
    } else {
      merged.push(cleanedStyle ? { text: run.text, style: cleanedStyle } : { text: run.text });
    }
  }
  return merged;
}

export function hasCustomRunStyles(runs?: TextRun[]): boolean {
  if (!runs || runs.length === 0) return false;
  return runs.some((r) => Boolean(r.style && Object.keys(r.style).length > 0));
}

function buildSpanStyleAttr(style: TextRunStyle | undefined, canvasScale: number): string {
  if (!style) return '';
  const parts: string[] = [];
  if (style.color) parts.push(`color:${style.color}`);
  if (style.fontFamily) parts.push(`font-family:${style.fontFamily}`);
  if (typeof style.fontSize === 'number') {
    const px = Math.max(8, style.fontSize * canvasScale);
    parts.push(`font-size:${px}px`);
  }
  if (typeof style.isBold === 'boolean') parts.push(`font-weight:${style.isBold ? 700 : 500}`);
  if (typeof style.isItalic === 'boolean') parts.push(`font-style:${style.isItalic ? 'italic' : 'normal'}`);
  if (typeof style.isUnderline === 'boolean' || typeof style.isStrikethrough === 'boolean') {
    const decs: string[] = [];
    if (style.isUnderline) decs.push('underline');
    if (style.isStrikethrough) decs.push('line-through');
    parts.push(`text-decoration:${decs.length > 0 ? decs.join(' ') : 'none'}`);
  }
  return parts.join(';');
}

function buildDataAttrs(style: TextRunStyle | undefined): string {
  if (!style) return '';
  const attrs: string[] = [];
  if (style.color) attrs.push(`data-color="${escapeHtml(style.color)}"`);
  if (style.fontFamily) attrs.push(`data-font="${escapeHtml(style.fontFamily)}"`);
  if (typeof style.fontSize === 'number') attrs.push(`data-size="${Math.round(style.fontSize)}"`);
  if (typeof style.isBold === 'boolean') attrs.push(`data-bold="${style.isBold ? '1' : '0'}"`);
  if (typeof style.isItalic === 'boolean') attrs.push(`data-italic="${style.isItalic ? '1' : '0'}"`);
  if (typeof style.isUnderline === 'boolean') attrs.push(`data-underline="${style.isUnderline ? '1' : '0'}"`);
  if (typeof style.isStrikethrough === 'boolean') attrs.push(`data-strike="${style.isStrikethrough ? '1' : '0'}"`);
  return attrs.length > 0 ? ' ' + attrs.join(' ') : '';
}

export function runsToHtml(
  text: string,
  runs: TextRun[] | undefined,
  canvasScale: number
): string {
  const source: TextRun[] = runs && runs.length > 0 ? runs : text ? [{ text }] : [];
  if (source.length === 0) return '';

  return source
    .map((run) => {
      const escaped = escapeHtml(run.text).replace(/\n/g, '<br>');
      if (!run.style || Object.keys(run.style).length === 0) {
        return escaped;
      }
      const styleAttr = buildSpanStyleAttr(run.style, canvasScale);
      const dataAttrs = buildDataAttrs(run.style);
      return `<span data-rt="1"${dataAttrs} style="${escapeHtml(styleAttr)}">${escaped}</span>`;
    })
    .join('');
}

function rgbToHex(rgb: string): string | undefined {
  const trimmed = rgb.trim();
  if (!trimmed) return undefined;
  if (/^#[0-9a-f]{3,6}$/i.test(trimmed)) return trimmed.toUpperCase();
  const match = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!match) return undefined;
  const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`.toUpperCase();
}

function readElementStyle(el: HTMLElement, inherited: TextRunStyle, canvasScale: number): TextRunStyle {
  const next: TextRunStyle = { ...inherited };
  const tag = el.tagName.toUpperCase();

  if (tag === 'B' || tag === 'STRONG') next.isBold = true;
  if (tag === 'I' || tag === 'EM') next.isItalic = true;
  if (tag === 'U') next.isUnderline = true;
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') next.isStrikethrough = true;

  if (el.dataset.color) {
    next.color = el.dataset.color;
  } else if (el.style.color) {
    const hex = rgbToHex(el.style.color);
    if (hex) next.color = hex;
  }

  if (el.dataset.font) {
    next.fontFamily = el.dataset.font;
  } else if (el.style.fontFamily) {
    next.fontFamily = el.style.fontFamily;
  }

  if (el.dataset.size) {
    const parsed = Number(el.dataset.size);
    if (Number.isFinite(parsed) && parsed > 0) next.fontSize = Math.round(parsed);
  } else if (el.style.fontSize) {
    const px = parseFloat(el.style.fontSize);
    if (Number.isFinite(px) && px > 0 && canvasScale > 0) {
      next.fontSize = Math.round(px / canvasScale);
    }
  }

  if (el.dataset.bold === '1') next.isBold = true;
  else if (el.dataset.bold === '0') next.isBold = false;
  else if (el.style.fontWeight) {
    const w = parseInt(el.style.fontWeight, 10);
    if (el.style.fontWeight === 'bold' || (Number.isFinite(w) && w >= 600)) next.isBold = true;
    else if (el.style.fontWeight === 'normal' || (Number.isFinite(w) && w < 600)) next.isBold = false;
  }

  if (el.dataset.italic === '1') next.isItalic = true;
  else if (el.dataset.italic === '0') next.isItalic = false;
  else if (el.style.fontStyle) {
    if (el.style.fontStyle === 'italic') next.isItalic = true;
    else if (el.style.fontStyle === 'normal') next.isItalic = false;
  }

  if (el.dataset.underline === '1') next.isUnderline = true;
  else if (el.dataset.underline === '0') next.isUnderline = false;

  if (el.dataset.strike === '1') next.isStrikethrough = true;
  else if (el.dataset.strike === '0') next.isStrikethrough = false;

  if (!el.dataset.underline && !el.dataset.strike && el.style.textDecoration) {
    const td = el.style.textDecoration.toLowerCase();
    if (td.includes('underline')) next.isUnderline = true;
    if (td.includes('line-through')) next.isStrikethrough = true;
    if (td === 'none') {
      next.isUnderline = false;
      next.isStrikethrough = false;
    }
  }

  return next;
}

export function extractRunsFromElement(
  root: HTMLElement,
  base: BaseTextStyle,
  canvasScale: number
): { text: string; runs: TextRun[] } {
  const rawRuns: TextRun[] = [];

  const pushText = (txt: string, style: TextRunStyle) => {
    if (!txt) return;
    rawRuns.push({ text: txt, style: { ...style } });
  };

  const walk = (node: Node, inherited: TextRunStyle) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node.nodeValue || '').replace(/\u200B/g, '');
      if (value) pushText(value, inherited);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') {
      pushText('\n', inherited);
      return;
    }

    const isBlock = tag === 'DIV' || tag === 'P';
    if (isBlock && rawRuns.length > 0) {
      const last = rawRuns[rawRuns.length - 1];
      if (!last.text.endsWith('\n')) {
        pushText('\n', inherited);
      }
    }

    const nextStyle = readElementStyle(el, inherited, canvasScale);
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i], nextStyle);
    }
  };

  for (let i = 0; i < root.childNodes.length; i++) {
    walk(root.childNodes[i], {});
  }

  // Strip a single trailing synthetic newline from contentEditable <br>
  const combined = rawRuns.map((r) => r.text).join('');
  const normalized = normalizeRuns(rawRuns, base);
  return { text: combined, runs: normalized };
}

export function trimRichRuns(
  text: string,
  runs: TextRun[],
  base: BaseTextStyle
): { text: string; runs: TextRun[] } {
  const leadMatch = text.match(/^\s*/);
  const trailMatch = text.match(/\s*$/);
  const startTrim = leadMatch ? leadMatch[0].length : 0;
  const endTrim = trailMatch ? trailMatch[0].length : 0;
  const totalLen = text.length;
  if (startTrim + endTrim >= totalLen) {
    return { text: '', runs: [] };
  }
  const keepStart = startTrim;
  const keepEnd = totalLen - endTrim;

  const sliced: TextRun[] = [];
  let cursor = 0;
  for (const run of runs) {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    const overlapStart = Math.max(runStart, keepStart);
    const overlapEnd = Math.min(runEnd, keepEnd);
    if (overlapEnd > overlapStart) {
      const slice = run.text.slice(overlapStart - runStart, overlapEnd - runStart);
      sliced.push(run.style ? { text: slice, style: run.style } : { text: slice });
    }
  }

  const finalRuns = normalizeRuns(sliced, base);
  return {
    text: text.slice(keepStart, keepEnd),
    runs: finalRuns,
  };
}

export function inspectDomRangeStyle(
  container: HTMLElement,
  range: Range,
  base: BaseTextStyle,
  canvasScale: number
): BaseTextStyle {
  let node: Node | null = range.startContainer;
  if (node === container && container.childNodes.length > 0) {
    node = container.childNodes[Math.min(range.startOffset, container.childNodes.length - 1)] || container;
  }
  const chain: HTMLElement[] = [];
  let curr: Node | null = node;
  while (curr && curr !== container) {
    if (curr.nodeType === Node.ELEMENT_NODE) {
      chain.unshift(curr as HTMLElement);
    }
    curr = curr.parentNode;
  }

  let acc: TextRunStyle = {};
  for (const el of chain) {
    acc = readElementStyle(el, acc, canvasScale);
  }

  return {
    color: acc.color ?? base.color,
    fontFamily: acc.fontFamily ?? base.fontFamily,
    fontSize: acc.fontSize ?? base.fontSize,
    isBold: acc.isBold ?? base.isBold,
    isItalic: acc.isItalic ?? base.isItalic,
    isUnderline: acc.isUnderline ?? base.isUnderline,
    isStrikethrough: acc.isStrikethrough ?? base.isStrikethrough,
  };
}

function createStyledSpan(patch: Partial<TextRunStyle>, canvasScale: number): HTMLSpanElement {
  const span = document.createElement('span');
  span.dataset.rt = '1';
  if (patch.color !== undefined) {
    span.dataset.color = patch.color;
    span.style.color = patch.color;
  }
  if (patch.fontFamily !== undefined) {
    span.dataset.font = patch.fontFamily;
    span.style.fontFamily = patch.fontFamily;
  }
  if (patch.fontSize !== undefined) {
    const rounded = Math.round(patch.fontSize);
    span.dataset.size = String(rounded);
    span.style.fontSize = `${Math.max(8, rounded * canvasScale)}px`;
  }
  if (patch.isBold !== undefined) {
    span.dataset.bold = patch.isBold ? '1' : '0';
    span.style.fontWeight = patch.isBold ? '700' : '500';
  }
  if (patch.isItalic !== undefined) {
    span.dataset.italic = patch.isItalic ? '1' : '0';
    span.style.fontStyle = patch.isItalic ? 'italic' : 'normal';
  }
  if (patch.isUnderline !== undefined || patch.isStrikethrough !== undefined) {
    if (patch.isUnderline !== undefined) {
      span.dataset.underline = patch.isUnderline ? '1' : '0';
    }
    if (patch.isStrikethrough !== undefined) {
      span.dataset.strike = patch.isStrikethrough ? '1' : '0';
    }
    const decs: string[] = [];
    if (patch.isUnderline) decs.push('underline');
    if (patch.isStrikethrough) decs.push('line-through');
    span.style.textDecoration = decs.length > 0 ? decs.join(' ') : 'none';
  }
  return span;
}

function clearOverriddenPropertyInDescendants(root: HTMLElement, patch: Partial<TextRunStyle>): void {
  const spans = root.querySelectorAll<HTMLElement>('span[data-rt="1"]');
  spans.forEach((child) => {
    if (patch.color !== undefined) {
      delete child.dataset.color;
      child.style.removeProperty('color');
    }
    if (patch.fontFamily !== undefined) {
      delete child.dataset.font;
      child.style.removeProperty('font-family');
    }
    if (patch.fontSize !== undefined) {
      delete child.dataset.size;
      child.style.removeProperty('font-size');
    }
    if (patch.isBold !== undefined) {
      delete child.dataset.bold;
      child.style.removeProperty('font-weight');
    }
    if (patch.isItalic !== undefined) {
      delete child.dataset.italic;
      child.style.removeProperty('font-style');
    }
    if (patch.isUnderline !== undefined) {
      delete child.dataset.underline;
      child.style.removeProperty('text-decoration');
    }
    if (patch.isStrikethrough !== undefined) {
      delete child.dataset.strike;
      child.style.removeProperty('text-decoration');
    }
  });
}

/**
 * Applies a style patch strictly to the selected DOM Range inside `container`,
 * preserving the selection across chained formatting actions (e.g. Bold -> Red -> Underline).
 */
export function applyStylePatchToRange(
  container: HTMLElement,
  range: Range,
  patch: Partial<TextRunStyle>,
  base: BaseTextStyle,
  canvasScale: number
): Range | null {
  if (!container.contains(range.commonAncestorContainer) || range.collapsed) {
    return null;
  }

  // Resolve combined underline + strikethrough so toggling one preserves the other on the selected span
  const effectivePatch: Partial<TextRunStyle> = { ...patch };
  if (patch.isUnderline !== undefined || patch.isStrikethrough !== undefined) {
    const current = inspectDomRangeStyle(container, range, base, canvasScale);
    effectivePatch.isUnderline = patch.isUnderline ?? current.isUnderline;
    effectivePatch.isStrikethrough = patch.isStrikethrough ?? current.isStrikethrough;
  }

  const fragment = range.extractContents();
  const wrapper = createStyledSpan(effectivePatch, canvasScale);
  wrapper.appendChild(fragment);
  clearOverriddenPropertyInDescendants(wrapper, effectivePatch);

  range.insertNode(wrapper);

  const nextRange = document.createRange();
  nextRange.selectNodeContents(wrapper);

  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(nextRange);
  }
  return nextRange;
}

export function applyCaseTransformToRange(
  container: HTMLElement,
  range: Range,
  mode: TextCaseMode
): Range | null {
  if (!container.contains(range.commonAncestorContainer) || range.collapsed) {
    return null;
  }
  const fragment = range.extractContents();
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let curr = walker.nextNode();
  while (curr) {
    textNodes.push(curr as Text);
    curr = walker.nextNode();
  }
  for (const tn of textNodes) {
    const val = tn.nodeValue || '';
    tn.nodeValue = mode === 'none' ? val.toLocaleLowerCase('vi-VN') : applyTextCase(val, mode);
  }

  const marker = document.createElement('span');
  marker.appendChild(fragment);
  range.insertNode(marker);

  const nextRange = document.createRange();
  nextRange.selectNodeContents(marker);
  // Unwrap marker cleanly while keeping selection
  const firstChild = marker.firstChild;
  const lastChild = marker.lastChild;
  if (firstChild && lastChild && marker.parentNode) {
    while (marker.firstChild) {
      marker.parentNode.insertBefore(marker.firstChild, marker);
    }
    marker.parentNode.removeChild(marker);
    nextRange.setStartBefore(firstChild);
    nextRange.setEndAfter(lastChild);
  }

  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(nextRange);
  }
  return nextRange;
}

export function clearPropertyAcrossEditor(container: HTMLElement, patch: Partial<TextRunStyle>): void {
  clearOverriddenPropertyInDescendants(container, patch);
}

export function rescaleInlineEditorFontSizes(container: HTMLElement, canvasScale: number): void {
  const spans = container.querySelectorAll<HTMLElement>('span[data-size]');
  spans.forEach((span) => {
    const size = Number(span.dataset.size);
    if (Number.isFinite(size) && size > 0) {
      span.style.fontSize = `${Math.max(8, size * canvasScale)}px`;
    }
  });
}
