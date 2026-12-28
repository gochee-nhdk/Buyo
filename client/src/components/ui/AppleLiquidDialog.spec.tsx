import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    createPortal: (node: React.ReactNode) => node,
  };
});

import { AppleLiquidDialog } from './AppleLiquidDialog';
import { FilePreviewLightbox } from '@/components/notes/quick-note/FilePreviewLightbox';

function extractOverlayAndPanelClasses(html: string): { overlayClass: string; panelClass: string } {
  const match = html.match(/<div role="dialog"[^>]*class="([^"]+)"[^>]*><div tabindex="-1" class="([^"]+)"/);
  if (!match) {
    throw new Error(`Unexpected AppleLiquidDialog markup: ${html}`);
  }
  return { overlayClass: match[1], panelClass: match[2] };
}

describe('AppleLiquidDialog fullscreen layout', () => {
  it('renders true edge-to-edge fullscreen without outer padding or sm:max-h-[90dvh] cap', () => {
    // Provide minimal document.body so createPortal(..., document.body) resolves cleanly in node env
    if (typeof globalThis.document === 'undefined') {
      (globalThis as unknown as { document: { body: object } }).document = { body: {} };
    }

    const html = renderToStaticMarkup(
      <AppleLiquidDialog isOpen onClose={() => {}} fullscreen>
        <span>Fullscreen Content</span>
      </AppleLiquidDialog>
    );

    const { overlayClass, panelClass } = extractOverlayAndPanelClasses(html);
    const overlayTokens = overlayClass.split(/\s+/);
    const panelTokens = panelClass.split(/\s+/);

    expect(overlayTokens).toContain('p-0');
    expect(overlayTokens).not.toContain('sm:p-4');
    expect(overlayClass).not.toContain('pt-[max(');
    expect(overlayClass).not.toContain('pb-[max(');
    expect(overlayClass).not.toContain('pl-[max(');
    expect(overlayClass).not.toContain('pr-[max(');

    expect(panelTokens).toContain('w-full');
    expect(panelTokens).toContain('h-full');
    expect(panelTokens).toContain('max-w-none');
    expect(panelTokens).toContain('max-h-none');
    expect(panelTokens).toContain('sm:max-h-none');
    expect(panelTokens).not.toContain('sm:max-h-[90dvh]');
    expect(panelClass).not.toContain('max-h-[calc(100%-');
  });

  it('preserves default padded overlay and sm:max-h-[90dvh] cap when fullscreen is omitted or false', () => {
    if (typeof globalThis.document === 'undefined') {
      (globalThis as unknown as { document: { body: object } }).document = { body: {} };
    }

    for (const fullscreenProp of [undefined, false] as const) {
      const html = renderToStaticMarkup(
        <AppleLiquidDialog isOpen onClose={() => {}} fullscreen={fullscreenProp}>
          <span>Standard Modal</span>
        </AppleLiquidDialog>
      );

      const { overlayClass, panelClass } = extractOverlayAndPanelClasses(html);
      const overlayTokens = overlayClass.split(/\s+/);
      const panelTokens = panelClass.split(/\s+/);

      expect(overlayTokens).toContain('sm:p-4');
      expect(overlayClass).toContain('pt-[max(0.75rem,env(safe-area-inset-top,0px))]');
      expect(overlayClass).toContain('pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]');

      expect(panelTokens).toContain('sm:max-h-[90dvh]');
      expect(panelClass).toContain('max-h-[calc(100%-env(safe-area-inset-top,0px)-12px)]');
      expect(panelTokens).not.toContain('sm:max-h-none');
    }
  });

  it('wires FilePreviewLightbox fullscreen toggle to edge-to-edge dialog classes and restores modal classes when collapsed', () => {
    if (typeof globalThis.document === 'undefined') {
      (globalThis as unknown as { document: { body: object } }).document = { body: {} };
    }

    const baseProps = {
      isOpen: true,
      currentFilePreview: {
        url: 'blob:sample-pdf',
        name: 'bao-cao.pdf',
        ext: 'pdf',
        size: '128 KB',
      },
      isPreviewLoading: false,
      previewBlobUrl: null,
      previewTextContent: null,
      officePreview: null,
      onClose: () => {},
      onToggleFullscreen: () => {},
      onSelectExcelSheet: () => {},
      onEditImage: () => {},
      onDeleteFile: () => {},
    };

    const fullscreenHtml = renderToStaticMarkup(
      <FilePreviewLightbox {...baseProps} isPreviewFullscreen />
    );
    const full = extractOverlayAndPanelClasses(fullscreenHtml);
    expect(full.overlayClass.split(/\s+/)).toContain('p-0');
    expect(full.overlayClass.split(/\s+/)).toContain('ease-fluid');
    expect(full.overlayClass).not.toContain('sm:p-4');
    expect(full.overlayClass).not.toContain('pt-[max(');
    expect(full.panelClass.split(/\s+/)).toContain('w-full');
    expect(full.panelClass.split(/\s+/)).toContain('max-w-[100%]');
    expect(full.panelClass.split(/\s+/)).toContain('h-[100dvh]');
    expect(full.panelClass.split(/\s+/)).toContain('max-h-[100dvh]');
    expect(full.panelClass.split(/\s+/)).toContain('sm:max-h-[100dvh]');
    expect(full.panelClass.split(/\s+/)).toContain('rounded-none');
    expect(full.panelClass.split(/\s+/)).toContain('transform-gpu');
    expect(full.panelClass).not.toContain('transition-[transform,opacity]');
    expect(full.panelClass.split(/\s+/)).not.toContain('max-w-none');
    expect(full.panelClass.split(/\s+/)).not.toContain('max-h-none');
    expect(full.panelClass).not.toContain('sm:max-h-[90dvh]');

    const collapsedHtml = renderToStaticMarkup(
      <FilePreviewLightbox {...baseProps} isPreviewFullscreen={false} />
    );
    const collapsed = extractOverlayAndPanelClasses(collapsedHtml);
    expect(collapsed.panelClass.split(/\s+/)).toContain('max-w-[1080px]');
    expect(collapsed.panelClass.split(/\s+/)).toContain('h-[88dvh]');
    expect(collapsed.panelClass.split(/\s+/)).toContain('max-h-[880px]');
    expect(collapsed.panelClass.split(/\s+/)).toContain('sm:max-h-[880px]');
    expect(collapsed.panelClass.split(/\s+/)).toContain('rounded-[22px]');
    expect(collapsed.panelClass.split(/\s+/)).not.toContain('sm:max-h-[90dvh]');
  });
});

describe('File Preview Lightbox 120 FPS Compositor-Thread FLIP & Zero-Jank Viewers', () => {
  const srcDir = path.resolve(import.meta.dirname, '..', '..');
  const read = (...parts: string[]) => fs.readFileSync(path.join(srcDir, ...parts), 'utf8');

  const dialogSrc = read('components', 'ui', 'AppleLiquidDialog.tsx');
  const lightboxSrc = read('components', 'notes', 'quick-note', 'FilePreviewLightbox.tsx');
  const pdfSrc = read('components', 'ui', 'PdfCanvasViewer.tsx');
  const wordSrc = read('components', 'notes', 'quick-note', 'viewers', 'WordDocumentViewer.tsx');
  const excelSrc = read('components', 'notes', 'quick-note', 'viewers', 'ExcelSpreadsheetViewer.tsx');
  const pptSrc = read('components', 'notes', 'quick-note', 'viewers', 'PowerPointSlideViewer.tsx');

  it('animates ONLY transform in AppleLiquidDialog FLIP with scoped will-change and data-dialog-flipping cleanup', () => {
    const animateBlock = dialogSrc.slice(dialogSrc.indexOf('panel.animate('), dialogSrc.indexOf('flipAnimRef.current = anim;'));
    expect(animateBlock).toContain('translate3d(');
    expect(animateBlock).toContain('scale(');
    expect(animateBlock).toContain('motionTokens.duration.spatial');
    expect(animateBlock).toContain('motionTokens.easing.spring');
    expect(animateBlock).not.toContain('borderRadius');
    expect(dialogSrc).toContain("panel.style.willChange = 'transform'");
    expect(dialogSrc).toContain("panel.setAttribute('data-dialog-flipping', 'true')");
    expect(dialogSrc).toContain("removeAttribute('data-dialog-flipping')");
    expect(dialogSrc).toContain("style.willChange = ''");
  });

  it('isolates FilePreviewLightbox preview body with CSS containment and removes conflicting panel transitions', () => {
    expect(lightboxSrc).toContain("contain: 'layout paint'");
    const contentClassSlice = lightboxSrc.slice(
      lightboxSrc.indexOf('contentClassName={cn('),
      lightboxSrc.indexOf('>', lightboxSrc.indexOf('contentClassName={cn('))
    );
    expect(contentClassSlice).toContain('transform-gpu');
    expect(contentClassSlice).not.toContain('transition-[transform,opacity]');
  });

  it('debounces PdfCanvasViewer ResizeObserver updates, yields between pages, and scales canvases fluidly', () => {
    expect(pdfSrc).toContain('setTimeout(');
    expect(pdfSrc).toContain('300');
    expect(pdfSrc).toContain('requestAnimationFrame');
    expect(pdfSrc).toContain('max-w-full h-auto');
  });

  it('optically centers PdfCanvasViewer zoom controls in a unified pill capsule with concise Mở tab mới action', () => {
    expect(pdfSrc).toContain('sm:grid-cols-[1fr_auto_1fr]');
    expect(pdfSrc).toContain('sm:justify-self-start');
    expect(pdfSrc).toContain('sm:justify-self-center');
    expect(pdfSrc).toContain('sm:justify-self-end');
    expect(pdfSrc).toContain('inline-flex items-center p-[3px] rounded-full bg-black/[0.06] dark:bg-white/[0.09] gap-0.5');
    expect(pdfSrc).toContain('<span>Mở tab mới</span>');
    expect(pdfSrc).not.toContain('Mở bằng trình duyệt / Tải xuống');
    expect(pdfSrc).not.toContain('border-[#0071e3]');
  });

  it('prevents WordDocumentViewer width reflow mutations during zoom and debounces ExcelSpreadsheetViewer resize', () => {
    expect(wordSrc).not.toContain('100 / zoom');
    expect(wordSrc).toContain('transform: `scale(${zoom})`');
    expect(excelSrc).toContain('ResizeObserver');
    expect(excelSrc).toContain('240');
    expect(pptSrc).toContain("contain: 'layout paint'");
  });

  it('introduces zero prefers-reduced-motion or motion-reduce directives across preview modules', () => {
    const motionReduceRe = new RegExp(`\\bmotion-${'reduce'}:`);
    for (const src of [dialogSrc, lightboxSrc, pdfSrc, wordSrc, excelSrc, pptSrc]) {
      expect(src).not.toMatch(/prefers-reduced-motion/i);
      expect(src).not.toMatch(motionReduceRe);
    }
  });
});
