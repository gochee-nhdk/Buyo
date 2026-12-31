/**
 * Buyo Word High-Fidelity Preview Adapter (docx-preview + OOXML Security & Font Diagnostics)
 * Renders DOCX / DOCM / DOTX / DOTM into paginated, read-only document pages
 * with real page geometry, margins, headers/footers, tables, and embedded images.
 */

import JSZip from 'jszip';
import { containsDangerousXmlConstructs, isSafeDocumentHref } from './officeSecurity';
import type { PreviewDiagnostic, WordPreviewPayload } from './types';

const LEGACY_VI_FONT_PREFIXES = ['vni-', '.vn', 'vnarial', 'vntimes', 'abc'];

export async function inspectDocxMetadata(
  buffer: ArrayBuffer,
  hasMacros: boolean
): Promise<WordPreviewPayload> {
  const startedAt = performance.now();
  const zip = await JSZip.loadAsync(buffer);
  const diagnostics: PreviewDiagnostic[] = [];
  const fontNames: string[] = [];

  // Security XXE pre-check on core XML parts before docx-preview parses them
  const criticalParts = ['word/document.xml', 'word/styles.xml', 'word/fontTable.xml'];
  for (const part of criticalParts) {
    const file = zip.file(part);
    if (!file) continue;
    const xml = await file.async('string');
    if (containsDangerousXmlConstructs(xml)) {
      throw new Error('SECURITY_BLOCKED_XXE');
    }
    if (part === 'word/fontTable.xml') {
      // Linear extraction of w:name="..." attributes without backtracking regex
      let cursor = 0;
      while (cursor < xml.length && fontNames.length < 40) {
        const idx = xml.indexOf('w:name="', cursor);
        if (idx === -1) break;
        const start = idx + 8;
        const end = xml.indexOf('"', start);
        if (end === -1) break;
        const name = xml.slice(start, end).trim();
        if (name && !fontNames.includes(name)) fontNames.push(name);
        cursor = end + 1;
      }
    }
  }

  if (!zip.file('word/document.xml')) {
    throw new Error('CORRUPT_ARCHIVE');
  }

  const legacyFonts = fontNames.filter((name) => {
    const lower = name.toLowerCase();
    return LEGACY_VI_FONT_PREFIXES.some((prefix) => lower.startsWith(prefix));
  });

  if (legacyFonts.length > 0) {
    diagnostics.push({
      code: 'WORD_LEGACY_VI_FONT',
      severity: 'warning',
      message: `Tài liệu sử dụng phông chữ cũ (${legacyFonts.slice(0, 3).join(', ')}). Trình duyệt có thể thay thế bằng phông Unicode hệ thống.`,
    });
  }

  return {
    kind: 'word',
    engine: 'docx-preview',
    fidelity: 'office_compatible',
    arrayBuffer: buffer,
    hasMacros,
    fileSizeBytes: buffer.byteLength,
    parseTimeMs: Math.round(performance.now() - startedAt),
    fontNames,
    diagnostics,
  };
}

/**
 * Post-render hardening: enforces strictly read-only DOM, neutralizes unsafe hrefs,
 * and ensures safe external links open in a new tab with noopener noreferrer.
 */
function hardenRenderedDocxDom(container: HTMLElement): void {
  container.setAttribute('contenteditable', 'false');

  const anchors = container.querySelectorAll('a');
  anchors.forEach((anchor) => {
    const href = anchor.getAttribute('href');
    if (!isSafeDocumentHref(href)) {
      anchor.removeAttribute('href');
      anchor.style.pointerEvents = 'none';
    } else if (href && !href.startsWith('#')) {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  });

  // Strip any unexpected script/iframe/object/embed tags as defense-in-depth
  const forbidden = container.querySelectorAll('script, iframe, object, embed, form');
  forbidden.forEach((node) => node.remove());
}

// Render templates are detached, hardened DOM, not HTML inserted from a file.
// Bound by estimated DOM/source weight; never retain large documents beyond budget.
const WORD_CACHE_BUDGET = 36 * 1024 * 1024;
const WORD_CACHE_MAX = 3;
const wordRenderCache = new Map<ArrayBuffer, { body: HTMLElement; styles: HTMLElement; pageCount: number; weight: number }>();
let wordCacheGeneration = 0;

export function clearWordRenderCache(): void {
  wordCacheGeneration++;
  wordRenderCache.clear();
}

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

function estimateTemplateWeight(container: HTMLElement): number {
  let bytes = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    bytes += 160;
    if (node.nodeType === Node.TEXT_NODE) bytes += 2 * (node.nodeValue?.length || 0);
    if (node instanceof Element) for (const attr of node.attributes) bytes += 2 * (attr.name.length + attr.value.length);
    if (bytes > WORD_CACHE_BUDGET) break;
  }
  return bytes;
}

function mountTemplate(
  body: HTMLElement,
  styles: HTMLElement,
  bodyContainer: HTMLElement,
  styleContainer?: HTMLElement
): void {
  // Cache references to rendered nodes survive normal viewer unmount. Move
  // detached nodes rather than cloning thousands of paragraphs on every open.
  // Concurrent viewers of one document receive a clone, never steal live DOM.
  const bodyNode = body.isConnected && body.parentNode !== bodyContainer
    ? body.cloneNode(true) : body;
  const styleOwner = styleContainer || bodyContainer;
  const styleNode = styles.isConnected && styles.parentNode !== styleOwner
    ? styles.cloneNode(true) : styles;
  bodyContainer.setAttribute('contenteditable', 'false');
  if (styleContainer) {
    bodyContainer.replaceChildren(bodyNode);
    styleContainer.replaceChildren(styleNode);
  } else {
    bodyContainer.replaceChildren(styleNode, bodyNode);
  }
}

/** Renders validated bytes into detached DOM; only the current viewer may
 * publish the result. Reopening the same cached payload reuses detached nodes. */
export async function renderDocxBufferToDom(
  buffer: ArrayBuffer,
  bodyContainer: HTMLElement,
  styleContainer?: HTMLElement,
  signal?: AbortSignal
): Promise<{ pageCount: number }> {
  abortIfNeeded(signal);
  const cached = wordRenderCache.get(buffer);
  if (cached) {
    wordRenderCache.delete(buffer);
    wordRenderCache.set(buffer, cached);
    mountTemplate(cached.body, cached.styles, bodyContainer, styleContainer);
    return { pageCount: cached.pageCount };
  }
  const generation = wordCacheGeneration;
  const docxPreview = await import('docx-preview');
  // Paint the loading shell/enter animation before the uncached Word parse.
  if (typeof requestAnimationFrame !== 'undefined') {
    await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }
  abortIfNeeded(signal);
  const body = document.createElement('div');
  const styles = document.createElement('div');
  await docxPreview.renderAsync(buffer, body, styles, {
    className: 'buyo-docx',
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    ignoreFonts: false,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    experimental: false,
    trimXmlDeclaration: true,
    // Detached templates must not retain unreleased object URLs. Embedded
    // content is local; data URLs are bounded along with template attributes.
    useBase64URL: true,
    renderAltChunks: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderComments: false,
    debug: false,
  });
  abortIfNeeded(signal);
  hardenRenderedDocxDom(body);
  const pageCount = Math.max(1, body.querySelectorAll('section.buyo-docx').length);
  const weight = buffer.byteLength + estimateTemplateWeight(body) + estimateTemplateWeight(styles);
  if (generation === wordCacheGeneration && weight <= WORD_CACHE_BUDGET) {
    wordRenderCache.set(buffer, { body, styles, pageCount, weight });
    while (wordRenderCache.size > WORD_CACHE_MAX ||
        [...wordRenderCache.values()].reduce((sum, entry) => sum + entry.weight, 0) > WORD_CACHE_BUDGET) {
      wordRenderCache.delete(wordRenderCache.keys().next().value!);
    }
  }
  mountTemplate(body, styles, bodyContainer, styleContainer);
  return { pageCount };
}
