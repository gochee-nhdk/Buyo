import React, { useEffect, useState } from 'react';

const ChevronLeft = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m15 18-6-6 6-6" />
  </svg>
);
const ChevronRight = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 18 6-6-6-6" />
  </svg>
);
const PanelLeft = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="18" height="18" x="3" y="3" rx="2" /><path d="M9 3v18" />
  </svg>
);
const StickyNote = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z" /><path d="M15 3v4a2 2 0 0 0 2 2h4" />
  </svg>
);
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
const Presentation = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 3h20" /><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3" /><path d="m7 21 5-5 5 5" />
  </svg>
);
import type {
  PptxDeckPreview,
  PptxSlideCanvas,
  PptxSlideElement,
} from '../../../../services/officePreview/types';
import { PreviewDiagnosticsStrip, PreviewFidelityBadge } from './PreviewStatusBanner';

interface PowerPointSlideViewerProps {
  deck: PptxDeckPreview;
}

const SLIDE_ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.3];

const SlideElementView: React.FC<{ el: PptxSlideElement; scaleFactor: number }> = React.memo(
  ({ el, scaleFactor }) => {
    const baseStyle: React.CSSProperties = {
      position: 'absolute',
      left: `${el.xPct}%`,
      top: `${el.yPct}%`,
      width: `${el.wPct}%`,
      height: `${el.hPct}%`,
      zIndex: el.zIndex,
      transform: el.rotDeg ? `rotate(${el.rotDeg}deg)` : undefined,
      backgroundColor: el.fillColor,
      border: el.strokeColor ? `${el.strokeWidthPx || 1}px solid ${el.strokeColor}` : undefined,
      borderRadius: el.borderRadiusPx ? `${el.borderRadiusPx}px` : undefined,
      overflow: 'hidden',
      boxSizing: 'border-box',
    };

    if (el.kind === 'image' && el.imageUrl) {
      return (
        <div style={baseStyle}>
          <img
            src={el.imageUrl}
            alt={el.imageAlt || 'Hình ảnh slide'}
            className="w-full h-full object-contain select-none"
            draggable={false}
          />
        </div>
      );
    }

    if (el.kind === 'table' && el.tableRows) {
      return (
        <div style={{ ...baseStyle, overflow: 'auto' }}>
          <table className="w-full h-full border-collapse text-[#111827]">
            <tbody>
              {el.tableRows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      colSpan={cell.colSpan}
                      rowSpan={cell.rowSpan}
                      style={{
                        backgroundColor: cell.bgColor || (rIdx === 0 ? '#E5E7EB' : '#FFFFFF'),
                        color: cell.color || '#111827',
                        fontWeight: cell.bold || rIdx === 0 ? 600 : 400,
                        textAlign: cell.align || 'left',
                        fontSize: `${Math.max(9, Math.round(11 * scaleFactor))}px`,
                      }}
                      className="px-1.5 py-1 align-middle"
                    >
                      {cell.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    return (
      <div style={{ ...baseStyle, padding: `${Math.max(2, Math.round(4 * scaleFactor))}px` }}>
        {el.paragraphs?.map((p, pIdx) => (
          <p
            key={pIdx}
            style={{
              textAlign: p.align || 'left',
              paddingLeft: p.level ? `${p.level * 12 * scaleFactor}px` : undefined,
              margin: '0 0 2px 0',
              lineHeight: 1.28,
            }}
          >
            {p.bullet ? <span className="mr-1.5">•</span> : null}
            {p.runs.map((run, rIdx) => (
              <span
                key={rIdx}
                style={{
                  fontWeight: run.bold ? 700 : 400,
                  fontStyle: run.italic ? 'italic' : undefined,
                  textDecoration: run.underline ? 'underline' : undefined,
                  color: run.color || '#111827',
                  fontSize: `${Math.max(8, Math.round((run.fontSizePt || 16) * 0.92 * scaleFactor))}px`,
                  fontFamily: run.fontFamily
                    ? `'${run.fontFamily}', 'Segoe UI', -apple-system, sans-serif`
                    : undefined,
                }}
              >
                {run.text}
              </span>
            ))}
          </p>
        ))}
      </div>
    );
  }
);

SlideElementView.displayName = 'SlideElementView';

const SlideCanvasFrame: React.FC<{ slide: PptxSlideCanvas; scaleFactor: number }> = React.memo(
  ({ slide, scaleFactor }) => (
    <div
      className="relative w-full overflow-hidden rounded-[6px] shadow-[0_6px_24px_rgba(0,0,0,0.14)]"
      style={{
        contain: 'layout paint',
        aspectRatio: `${slide.widthPt} / ${slide.heightPt}`,
        backgroundColor: slide.backgroundColor || '#FFFFFF',
        backgroundImage: slide.backgroundImageUrl
          ? `url(${slide.backgroundImageUrl})`
          : undefined,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      {slide.elements.map((el) => (
        <SlideElementView key={el.id} el={el} scaleFactor={scaleFactor} />
      ))}
    </div>
  )
);

SlideCanvasFrame.displayName = 'SlideCanvasFrame';

export const PowerPointSlideViewer: React.FC<PowerPointSlideViewerProps> = React.memo(({ deck }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [showNotes, setShowNotes] = useState(false);
  const [zoom, setZoom] = useState(1);

  const total = deck.slides.length;
  const currentSlide = deck.slides[activeIndex] || deck.slides[0];

  useEffect(() => {
    setActiveIndex(0);
  }, [deck]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        setActiveIndex((prev) => Math.min(total - 1, prev + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setActiveIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setActiveIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setActiveIndex(Math.max(0, total - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [total]);

  if (!currentSlide) {
    return (
      <div className="w-full h-full flex items-center justify-center text-[13px] text-[#6B7280] dark:text-[#9CA3AF]">
        Tệp trình chiếu không có slide nào để hiển thị.
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col bg-[#E9ECEF] dark:bg-[#141519] overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-[#1C1D22] border-b border-black/[0.08] dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setShowThumbnails((v) => !v)}
            className={`px-2 py-1 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              showThumbnails
                ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E2E4A] dark:text-[#93C5FD]'
                : 'text-[#4B5563] dark:text-[#9CA3AF] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
            }`}
            title="Ẩn/hiện danh sách slide thu nhỏ"
          >
            <PanelLeft className="w-3.5 h-3.5" />
            Slide
          </button>

          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#111827] dark:text-[#F3F4F6] tabular-nums">
            <Presentation className="w-3.5 h-3.5 text-[#EA580C]" />
            {activeIndex + 1} / {total}
          </span>

          <PreviewFidelityBadge
            fidelity={deck.fidelity}
            hasMacros={deck.hasMacros}
            parseTimeMs={deck.parseTimeMs}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveIndex((p) => Math.max(0, p - 1))}
            disabled={activeIndex === 0}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer"
            title="Slide trước (←)"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveIndex((p) => Math.min(total - 1, p + 1))}
            disabled={activeIndex >= total - 1}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer"
            title="Slide tiếp theo (→)"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <span className="w-px h-4 bg-black/[0.1] dark:bg-white/[0.12] mx-1" />

          <button
            type="button"
            onClick={() =>
              setZoom((z) => [...SLIDE_ZOOM_STEPS].reverse().find((v) => v < z - 0.01) ?? SLIDE_ZOOM_STEPS[0])
            }
            disabled={zoom <= SLIDE_ZOOM_STEPS[0]}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-[transform,background-color] duration-hover ease-spring active:scale-95 cursor-pointer"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[40px] text-center text-[11px] font-medium tabular-nums text-[#111827] dark:text-[#F3F4F6]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setZoom((z) => SLIDE_ZOOM_STEPS.find((v) => v > z + 0.01) ?? SLIDE_ZOOM_STEPS[SLIDE_ZOOM_STEPS.length - 1])
            }
            disabled={zoom >= SLIDE_ZOOM_STEPS[SLIDE_ZOOM_STEPS.length - 1]}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-[transform,background-color] duration-hover ease-spring active:scale-95 cursor-pointer"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          {currentSlide.notesText ? (
            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              className={`ml-1 px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                showNotes
                  ? 'bg-[#FEF3C7] text-[#B45309] dark:bg-[#3A2812] dark:text-[#FBBF24]'
                  : 'text-[#4B5563] dark:text-[#9CA3AF] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
              }`}
              title="Xem ghi chú diễn giả"
            >
              <StickyNote className="w-3.5 h-3.5" />
              Ghi chú
            </button>
          ) : null}
        </div>
      </div>

      <PreviewDiagnosticsStrip diagnostics={deck.diagnostics} />

      {/* Main Split: Thumbnail Rail (Desktop Left Rail + Mobile Horizontal Strip) + Slide Canvas Stage */}
      <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
        {showThumbnails ? (
          <>
            {/* Mobile Horizontal Slide Thumbnail Strip (100% Desktop Parity) */}
            <div
              role="region"
              aria-label="Danh sách slide trình chiếu"
              className="flex sm:hidden items-center gap-2 px-2.5 py-2 bg-[#F8FAFC] dark:bg-[#191B20] border-b border-black/[0.08] dark:border-white/[0.08] overflow-x-auto scrollbar-none snap-x snap-mandatory shrink-0"
            >
              {deck.slides.map((slide, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={`mobile-${slide.slideNum}`}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`snap-start shrink-0 w-[108px] flex flex-col gap-1 p-1.5 rounded-xl text-left transition-[transform,background-color,color] duration-micro ease-spring active:scale-[0.96] touch-manipulation cursor-pointer ${
                      isActive
                        ? 'bg-[#E8F2FF] dark:bg-[#1E2E4A] ring-2 ring-[#0071e3] dark:ring-[#2997ff]'
                        : 'bg-white/70 dark:bg-white/[0.04] hover:bg-black/[0.04] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="pointer-events-none">
                      <SlideCanvasFrame slide={slide} scaleFactor={0.14} />
                    </div>
                    <span className="text-[10.5px] font-semibold text-[#4B5563] dark:text-[#9CA3AF] tabular-nums">
                      Slide {slide.slideNum}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Desktop Vertical Thumbnail Rail */}
            <aside className="hidden sm:flex flex-col w-[168px] shrink-0 bg-[#F8FAFC] dark:bg-[#191B20] border-r border-black/[0.08] dark:border-white/[0.08] overflow-y-auto p-2.5 gap-2.5">
              {deck.slides.map((slide, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={slide.slideNum}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`group flex flex-col gap-1 p-1.5 rounded-lg text-left transition-[transform,background-color,color] duration-micro ease-spring active:scale-[0.97] cursor-pointer ${
                      isActive
                        ? 'bg-[#E8F2FF] dark:bg-[#1E2E4A] ring-2 ring-[#0071e3] dark:ring-[#2997ff]'
                        : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="pointer-events-none">
                      <SlideCanvasFrame slide={slide} scaleFactor={0.22} />
                    </div>
                    <span className="text-[11px] font-medium text-[#4B5563] dark:text-[#9CA3AF] tabular-nums">
                      Slide {slide.slideNum}
                    </span>
                  </button>
                );
              })}
            </aside>
          </>
        ) : null}

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-4 sm:p-8">
            <div
              className="w-full origin-top transition-transform duration-popover ease-fluid transform-gpu"
              style={{
                maxWidth: '920px',
                transform: `scale(${zoom})`,
                willChange: zoom !== 1 ? 'transform' : undefined,
              }}
            >
              <SlideCanvasFrame slide={currentSlide} scaleFactor={1} />
            </div>
          </div>

          {showNotes && currentSlide.notesText ? (
            <div className="px-4 py-2.5 bg-white dark:bg-[#1C1D22] border-t border-black/[0.08] dark:border-white/[0.08] max-h-[110px] overflow-y-auto shrink-0">
              <p className="text-[11px] font-semibold text-[#6B7280] dark:text-[#9CA3AF] mb-1">
                Ghi chú diễn giả (Slide {currentSlide.slideNum})
              </p>
              <p className="text-[12px] text-[#111827] dark:text-[#E5E7EB] leading-relaxed">
                {currentSlide.notesText}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
});

PowerPointSlideViewer.displayName = 'PowerPointSlideViewer';
