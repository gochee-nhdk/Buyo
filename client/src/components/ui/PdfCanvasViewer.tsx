import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  SFMinus,
  SFPlus,
  SFArrowClockwise,
  SFArrowDownToLine,
  SFArrowUpRightSquare,
  SFExclamationmarkTriangleFill,
} from '@/components/ui/AppleIcon';
import { toSafeMediaUrl } from '@/lib/htmlText';
import { cn } from '@/lib/utils';

export interface PdfCanvasViewerProps {
  src: string;
  fileName: string;
  onDownload: () => void;
}

type PdfJsModule = typeof import('pdfjs-dist');
type PdfDocumentProxy = Awaited<ReturnType<PdfJsModule['getDocument']>['promise']>;
type PdfRenderTask = ReturnType<Awaited<ReturnType<PdfDocumentProxy['getPage']>>['render']>;

let pdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const pdfjs = await import('pdfjs-dist');
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
      }
      return pdfjs;
    })().catch((err) => {
      pdfJsPromise = null;
      throw err;
    });
  }
  return pdfJsPromise;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.25;

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  src,
  fileName,
  onDownload,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderTasksRef = useRef<Map<number, PdfRenderTask>>(new Map());
  const pdfDocRef = useRef<PdfDocumentProxy | null>(null);

  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [fitWidthMode, setFitWidthMode] = useState(true);
  const [containerWidth, setContainerWidth] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Track container width for Fit Width mode (synchronous initial measure, 300ms debounced on resize so fullscreen FLIP never stalls)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const updateWidth = () => {
      const next = Math.max(240, Math.floor(el.clientWidth - 24));
      setContainerWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        updateWidth();
      }, 300);
    });
    ro.observe(el);
    return () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      ro.disconnect();
    };
  }, []);

  // Load PDF document and guarantee deterministic cleanup on unmount/src change
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setErrorMessage(null);
    setNumPages(0);
    setCurrentPage(1);

    const cancelAllTasks = () => {
      renderTasksRef.current.forEach((task) => {
        try {
          task.cancel();
        } catch {
          // Ignore already-finished tasks
        }
      });
      renderTasksRef.current.clear();
    };

    const destroyCurrentDoc = () => {
      const existing = pdfDocRef.current as (PdfDocumentProxy & { destroy?: () => Promise<void> }) | null;
      pdfDocRef.current = null;
      if (existing) {
        if (typeof existing.destroy === 'function') {
          void existing.destroy().catch(() => {});
        } else if (typeof existing.cleanup === 'function') {
          void existing.cleanup().catch(() => {});
        }
      }
    };

    cancelAllTasks();
    destroyCurrentDoc();

    if (!src) {
      setIsLoading(false);
      setErrorMessage('Không tìm thấy đường dẫn tài liệu PDF.');
      return;
    }

    let loadingTask: ReturnType<PdfJsModule['getDocument']> | null = null;

    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        if (cancelled) return;
        loadingTask = pdfjs.getDocument({ url: src });
        const doc = await loadingTask.promise;
        if (cancelled) {
          const disposable = doc as PdfDocumentProxy & { destroy?: () => Promise<void> };
          if (typeof disposable.destroy === 'function') {
            void disposable.destroy().catch(() => {});
          } else if (typeof disposable.cleanup === 'function') {
            void disposable.cleanup().catch(() => {});
          }
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setCurrentPage(1);
        setIsLoading(false);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Không thể hiển thị tài liệu PDF này.';
        setErrorMessage(msg);
        setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      cancelAllTasks();
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
      destroyCurrentDoc();
    };
  }, [src]);

  // Render all pages onto HiDPI canvases whenever doc, numPages, scale, fitWidthMode, or containerWidth changes
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || numPages <= 0) return;
    let cancelled = false;

    const cancelAllTasks = () => {
      renderTasksRef.current.forEach((task) => {
        try {
          task.cancel();
        } catch {
          // Ignore completed render tasks
        }
      });
      renderTasksRef.current.clear();
    };

    cancelAllTasks();

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2.5) : 1;

    (async () => {
      for (let pageNum = 1; pageNum <= numPages; pageNum += 1) {
        if (cancelled) return;
        const canvas = canvasRefs.current.get(pageNum);
        if (!canvas) continue;
        try {
          const page = await doc.getPage(pageNum);
          if (cancelled) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const effectiveScale =
            fitWidthMode && containerWidth > 0
              ? Math.max(MIN_SCALE, Math.min(MAX_SCALE, containerWidth / baseViewport.width))
              : scale;
          const viewport = page.getViewport({ scale: effectiveScale });
          const outputViewport = page.getViewport({ scale: effectiveScale * dpr });

          canvas.width = Math.floor(outputViewport.width);
          canvas.height = Math.floor(outputViewport.height);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          const renderTask = page.render({
            canvasContext: ctx,
            canvas,
            viewport: outputViewport,
          });
          renderTasksRef.current.set(pageNum, renderTask);
          await renderTask.promise;
          renderTasksRef.current.delete(pageNum);
          if (pageNum < numPages && !cancelled && typeof requestAnimationFrame === 'function') {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          }
        } catch (err) {
          const name = err instanceof Error ? err.name : '';
          if (name === 'RenderingCancelledException' || cancelled) {
            return;
          }
        }
      }
    })();

    return () => {
      cancelled = true;
      cancelAllTasks();
    };
  }, [numPages, scale, fitWidthMode, containerWidth]);

  // Track visible page while scrolling
  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages <= 1) return;
    const containerTop = container.getBoundingClientRect().top;
    const containerMid = containerTop + container.clientHeight * 0.35;
    let bestPage = 1;
    let bestDist = Number.POSITIVE_INFINITY;

    canvasRefs.current.forEach((canvas, pageNum) => {
      const rect = canvas.getBoundingClientRect();
      const dist = Math.abs(rect.top - containerMid);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = pageNum;
      }
    });
    setCurrentPage((prev) => (prev !== bestPage ? bestPage : prev));
  }, [numPages]);

  const handleZoomOut = () => {
    setFitWidthMode(false);
    setScale((prev) => Math.max(MIN_SCALE, Math.round((prev - SCALE_STEP) * 100) / 100));
  };

  const handleZoomIn = () => {
    setFitWidthMode(false);
    setScale((prev) => Math.min(MAX_SCALE, Math.round((prev + SCALE_STEP) * 100) / 100));
  };

  const handleResetZoom = () => {
    setFitWidthMode(false);
    setScale(1);
  };

  const handleFitWidth = () => {
    setFitWidthMode(true);
  };

  const handleOpenInBrowser = () => {
    const safeSrc = toSafeMediaUrl(src);
    if (safeSrc) {
      const opened = window.open(safeSrc, '_blank', 'noopener,noreferrer');
      if (opened) return;
    }
    onDownload();
  };

  const zoomPercent = fitWidthMode ? 'Vừa rộng' : `${Math.round(scale * 100)}%`;

  return (
    <div className="flex flex-col w-full h-full min-h-0 bg-[#eceef2] dark:bg-[#111114]">
      {/* Compact Apple PDF Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-black/[0.06] dark:border-white/[0.08] bg-[#f7f7f9] dark:bg-[#1c1c20] shrink-0">
        {/* Page Counter */}
        <div className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
          <span className="px-2.5 py-1 rounded-full bg-black/[0.05] dark:bg-white/[0.08]">
            {numPages > 0 ? `Trang ${currentPage} / ${numPages}` : 'PDF'}
          </span>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={!fitWidthMode && scale <= MIN_SCALE}
            aria-label="Thu nhỏ PDF"
            title="Thu nhỏ"
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f2f2f7] dark:hover:bg-[#3a3a3c] disabled:opacity-40 active:scale-95 transition-[transform,background-color] duration-micro ease-spring touch-manipulation cursor-pointer"
          >
            <SFMinus size={12} />
          </button>

          <button
            type="button"
            onClick={handleResetZoom}
            title="Đặt tỷ lệ 100%"
            className="h-10 sm:h-8 px-3 sm:px-2.5 rounded-full bg-white dark:bg-[#2c2c2e] text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f2f2f7] dark:hover:bg-[#3a3a3c] tabular-nums active:scale-95 transition-[transform,background-color] duration-micro ease-spring touch-manipulation cursor-pointer"
          >
            {zoomPercent}
          </button>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={!fitWidthMode && scale >= MAX_SCALE}
            aria-label="Phóng to PDF"
            title="Phóng to"
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f2f2f7] dark:hover:bg-[#3a3a3c] disabled:opacity-40 active:scale-95 transition-[transform,background-color] duration-micro ease-spring touch-manipulation cursor-pointer"
          >
            <SFPlus size={12} />
          </button>

          <button
            type="button"
            onClick={handleFitWidth}
            className={cn(
              'h-10 sm:h-8 px-3 sm:px-2.5 rounded-full text-[11.5px] font-semibold transition-[transform,background-color,color,border-color] duration-micro ease-spring active:scale-95 touch-manipulation cursor-pointer',
              fitWidthMode
                ? 'bg-[#0071e3] text-white border-[#0071e3] dark:bg-[#0a84ff] dark:border-[#0a84ff]'
                : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] border-black/[0.08] dark:border-white/[0.1] hover:bg-[#f2f2f7] dark:hover:bg-[#3a3a3c]'
            )}
          >
            Vừa chiều rộng
          </button>
        </div>

        {/* Fallback Open / Download Button */}
        <button
          type="button"
          onClick={handleOpenInBrowser}
          className="inline-flex items-center gap-1.5 h-10 sm:h-8 px-3.5 sm:px-3 rounded-full bg-white dark:bg-[#2c2c2e] hover:bg-[#f2f2f7] dark:hover:bg-[#3a3a3c] text-[11.5px] font-semibold text-[#0071e3] dark:text-[#409cff] active:scale-95 transition-[transform,background-color] duration-micro ease-spring touch-manipulation cursor-pointer"
          title="Mở bằng trình duyệt hoặc tải xuống"
        >
          <SFArrowUpRightSquare size={12} />
          <span className="hidden sm:inline">Mở bằng trình duyệt / Tải xuống</span>
          <span className="sm:hidden">Mở / Tải</span>
        </button>
      </div>

      {/* Scrollable HiDPI Canvas Pages */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="buyo-pinch-zoom flex-1 min-h-0 overflow-auto apple-thin-scrollbar p-3 sm:p-4"
      >
        {isLoading ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-3 text-[#636366] dark:text-[#a1a1a6]">
            <SFArrowClockwise className="w-7 h-7 animate-spin text-[#0071e3]" />
            <span className="text-[13px] font-medium">Đang kết xuất trang PDF...</span>
          </div>
        ) : errorMessage ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center p-6 text-center">
            <div className="w-full max-w-[380px] rounded-[20px] bg-white dark:bg-[#1c1c1e] p-6 flex flex-col items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-amber-500/15 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <SFExclamationmarkTriangleFill size={20} />
              </div>
              <p className="text-[14px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Không thể hiển thị trực tiếp tệp PDF này
              </p>
              <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
                {fileName}: {errorMessage}
              </p>
              <button
                type="button"
                onClick={onDownload}
                className="mt-1 inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] text-white text-[13px] font-semibold active:scale-95 transition-[transform,background-color] duration-hover ease-spring cursor-pointer"
              >
                <SFArrowDownToLine size={14} />
                <span>Mở bằng trình duyệt / Tải xuống</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 sm:gap-4 pb-4">
            {Array.from({ length: numPages }, (_, idx) => {
              const pageNum = idx + 1;
              return (
                <div
                  key={pageNum}
                  className="bg-white rounded-[10px] shadow-[0_6px_22px_rgba(0,0,0,0.12)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.45)] overflow-hidden shrink-0 transition-transform duration-popover ease-fluid transform-gpu"
                >
                  <canvas
                    ref={(node) => {
                      if (node) {
                        canvasRefs.current.set(pageNum, node);
                      } else {
                        canvasRefs.current.delete(pageNum);
                      }
                    }}
                    aria-label={`${fileName} - Trang ${pageNum}`}
                    className="block max-w-full h-auto"
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
