import React, { useEffect, useRef, useState } from 'react';

const ZoomIn = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="11" x2="11" y1="8" y2="14" /><line x1="8" x2="14" y1="11" y2="11" />
  </svg>
);
const ZoomOut = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="8" x2="14" y1="11" y2="11" />
  </svg>
);
const RotateCcw = ({ className = 'w-3 h-3' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" />
  </svg>
);
const FileText = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" /><line x1="16" x2="8" y1="13" y2="13" /><line x1="16" x2="8" y1="17" y2="17" />
  </svg>
);
import { renderDocxBufferToDom } from '../../../../services/officePreview/wordPreview';
import type { WordPreviewPayload } from '../../../../services/officePreview/types';
import { PreviewDiagnosticsStrip, PreviewFidelityBadge } from './PreviewStatusBanner';

interface WordDocumentViewerProps {
  payload: WordPreviewPayload;
}

const ZOOM_STEPS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75];

export const WordDocumentViewer: React.FC<WordDocumentViewerProps> = React.memo(({ payload }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const styleHostRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [pageCount, setPageCount] = useState<number>(1);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState<boolean>(true);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const bodyEl = hostRef.current;
    const styleEl = styleHostRef.current;
    if (!bodyEl) return;

    setIsRendering(true);
    setRenderError(null);

    void renderDocxBufferToDom(payload.arrayBuffer, bodyEl, styleEl || undefined, controller.signal)
      .then(({ pageCount: pages }) => {
        if (cancelled) return;
        setPageCount(pages);
        setIsRendering(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setRenderError(
          err instanceof Error
            ? err.message
            : 'Không thể dựng bố cục trang Word. Vui lòng tải xuống để mở trong Microsoft Word.'
        );
        setIsRendering(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
      if (bodyEl) bodyEl.innerHTML = '';
      if (styleEl) styleEl.innerHTML = '';
    };
  }, [payload]);

  const handleZoomOut = () => {
    setZoom((prev) => {
      const lower = [...ZOOM_STEPS].reverse().find((s) => s < prev - 0.01);
      return lower ?? ZOOM_STEPS[0];
    });
  };

  const handleZoomIn = () => {
    setZoom((prev) => {
      const higher = ZOOM_STEPS.find((s) => s > prev + 0.01);
      return higher ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
    });
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#ECEEF2] dark:bg-[#141519] overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-[#1C1D22] border-b border-black/[0.08] dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
            <FileText className="w-3.5 h-3.5 text-[#2563EB]" />
            {pageCount} trang
          </span>
          <PreviewFidelityBadge
            fidelity={payload.fidelity}
            hasMacros={payload.hasMacros}
            parseTimeMs={payload.parseTimeMs}
          />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= ZOOM_STEPS[0]}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-[transform,background-color] duration-hover ease-spring active:scale-95 cursor-pointer"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[46px] text-center text-[12px] font-medium tabular-nums text-[#111827] dark:text-[#F3F4F6]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-[transform,background-color] duration-hover ease-spring active:scale-95 cursor-pointer"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          {zoom !== 1 ? (
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="ml-1 px-2 h-7 rounded-md flex items-center gap-1 text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-[transform,background-color] duration-hover ease-spring active:scale-95 cursor-pointer"
              title="Đặt lại 100%"
            >
              <RotateCcw className="w-3 h-3" />
              100%
            </button>
          ) : null}
        </div>
      </div>

      <PreviewDiagnosticsStrip diagnostics={payload.diagnostics} />

      {/* Paginated Paper Viewport: preserves authentic light paper canvas in both Light & Dark UI */}
      <div className="flex-1 min-h-0 overflow-auto overscroll-contain p-4 sm:p-6">
        <style>{`
          .buyo-docx-wrapper {
            background: transparent !important;
            padding: 0 !important;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 20px;
          }
          .buyo-docx-wrapper > section.buyo-docx {
            background: #ffffff !important;
            color: #111827;
            box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.06) !important;
            margin-bottom: 0 !important;
            font-family: 'Times New Roman', 'Noto Serif', 'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif;
            overflow-wrap: break-word;
            contain: layout paint;
            content-visibility: auto;
            contain-intrinsic-size: auto 1050px;
          }
          .buyo-docx-wrapper img {
            max-width: 100%;
            height: auto;
          }
          .buyo-docx-wrapper table {
            border-collapse: collapse;
          }
        `}</style>
        <div ref={styleHostRef} className="hidden" aria-hidden="true" />

        {isRendering ? (
          <div className="py-12 text-center text-[13px] text-[#4B5563] dark:text-[#9CA3AF]">
            Đang dựng bố cục trang Word...
          </div>
        ) : null}

        {renderError ? (
          <div className="max-w-[520px] mx-auto my-8 rounded-xl bg-white dark:bg-[#1C1D22] p-5 text-center">
            <p className="text-[13px] font-medium text-[#DC2626] dark:text-[#F87171] mb-1">
              Không thể dựng trang Word cục bộ
            </p>
            <p className="text-[12px] text-[#4B5563] dark:text-[#9CA3AF]">{renderError}</p>
          </div>
        ) : null}

        <div
          className="w-full origin-top mx-auto transition-transform duration-popover ease-fluid transform-gpu"
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'top center',
            willChange: zoom !== 1 ? 'transform' : undefined,
          }}
        >
          <div ref={hostRef} className="w-full" />
        </div>
      </div>
    </div>
  );
});

WordDocumentViewer.displayName = 'WordDocumentViewer';
