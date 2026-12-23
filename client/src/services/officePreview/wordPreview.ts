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

/**
 * Renders a validated DOCX ArrayBuffer into a DOM container using docx-preview.
 * Returns the detected page count.
 */
export async function renderDocxBufferToDom(
  buffer: ArrayBuffer,
  bodyContainer: HTMLElement,
  styleContainer?: HTMLElement
): Promise<{ pageCount: number }> {
  const docxPreview = await import('docx-preview');
  bodyContainer.innerHTML = '';
  if (styleContainer) styleContainer.innerHTML = '';

  await docxPreview.renderAsync(buffer, bodyContainer, styleContainer, {
    className: 'buyo-docx',
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    ignoreFonts: false,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    experimental: false,
    trimXmlDeclaration: true,
    useBase64URL: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderComments: false,
    debug: false,
  });

  hardenRenderedDocxDom(bodyContainer);

  const sections = bodyContainer.querySelectorAll('section.buyo-docx');
  return { pageCount: Math.max(1, sections.length) };
}
