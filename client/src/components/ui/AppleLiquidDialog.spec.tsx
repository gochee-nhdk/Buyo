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
    expect(full.panelClass.split(/\s+/)).toContain('ease-fluid');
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
