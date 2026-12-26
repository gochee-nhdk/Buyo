import React from 'react';
import { createPortal } from 'react-dom';
import { toSafeMediaUrl } from '@/lib/htmlText';
import { buildSafeZaloUrl, cn } from '@/lib/utils';
import { toSafeHttpHref } from '@/lib/sanitizeHtml';
import { downloadImage, formatFileSize } from '@/services/noteImageService';
import type { NoteImageAttachment } from '@/types/workspace';
import type { LiveTextStatus } from '@/components/notes/LiveTextOverlay';
import {
  SFArrowClockwise,
  SFArrowDownToLine,
  SFCheckmark,
  SFChevronLeft,
  SFChevronRight,
  SFDocumentBadgePlus,
  SFDocumentOnDocument,
  SFEnvelope,
  SFListBullet,
  SFMinus,
  SFPencil,
  SFPhoto,
  SFPlus,
  SFSquareOnSquare,
  SFTextBelowPhoto,
  SFTrash,
  SFXmark,
  ZaloLogo,
} from '@/components/ui/AppleIcon';
import {
  SFArrowUpRight,
  SFBuilding2,
  SFLink,
  SFPhone,
} from 'sf-symbols-lib';
import { isZaloEligiblePhone, normalizePhoneKey } from './noteRichEntities';

const LiveTextOverlay = React.lazy(() =>
  import('@/components/notes/LiveTextOverlay').then((m) => ({ default: m.LiveTextOverlay }))
);

const OcrSideInspector = React.lazy(() =>
  import('./OcrSideInspector').then((m) => ({ default: m.OcrSideInspector }))
);

export interface QuickNoteImageLightboxProps {
  isExiting: boolean;
  activeImg: NoteImageAttachment;
  noteImages: NoteImageAttachment[];
  currentImageIndex: number;
  hasActiveNote: boolean;
  isEditingImage: boolean;
  lightboxZoom: number;
  lightboxPan: { x: number; y: number };
  isLightboxPanning: boolean;
  lightboxImgRef: React.RefObject<HTMLImageElement | null>;
  onStartPan: (e: React.MouseEvent<HTMLDivElement>) => void;
  onZoomWheel: (delta: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onToggleDoubleZoom: () => void;
  onPrevImage: () => void;
  onNextImage: () => void;
  onClose: () => void;
  onOpenEditor: () => void;
  onPreloadEditor: () => void;
  onCopyImage: (img: NoteImageAttachment) => void;
  onDeleteImage: (id: string, url: string) => void;
  liveTextEnabled: boolean;
  liveTextHighlightAll: boolean;
  liveTextRetryToken: number;
  liveTextStatus: LiveTextStatus;
  liveTextCopied: boolean;
  onSetLiveTextEnabled: (enabled: boolean) => void;
  onToggleLiveTextHighlightAll: () => void;
  onRetryLiveText: () => void;
  onLiveTextStatusChange: (status: LiveTextStatus) => void;
  onCopyAllText: (overrideText?: string) => Promise<void>;
  onCopyTabularText: () => Promise<void>;
  onInsertOcrIntoActiveNote: (overrideText?: string) => void;
  showOcrPanel: boolean;
  ocrPanelShouldRender: boolean;
  ocrPanelIsExiting: boolean;
  onSetShowOcrPanel: React.Dispatch<React.SetStateAction<boolean>>;
  ocrInspectorTab: 'text' | 'entities';
  onChangeOcrInspectorTab: (tab: 'text' | 'entities') => void;
  ocrSearchQuery: string;
  onChangeOcrSearchQuery: (q: string) => void;
  ocrTextViewMode: 'lines' | 'edit';
  onToggleOcrTextViewMode: () => void;
  ocrDraftText: string;
  onChangeOcrDraftText: (t: string) => void;
  copiedOcrKey: string | null;
  onCopyOcrSnippet: (value: string, key: string, message: string) => Promise<void>;
  hiddenZaloPhones: Set<string>;
}


export const QuickNoteImageLightbox: React.FC<QuickNoteImageLightboxProps> = ({
  isExiting,
  activeImg,
  noteImages,
  currentImageIndex,
  hasActiveNote,
  isEditingImage,
  lightboxZoom,
  lightboxPan,
  isLightboxPanning,
  lightboxImgRef,
  onStartPan,
  onZoomWheel,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onToggleDoubleZoom,
  onPrevImage,
  onNextImage,
  onClose,
  onOpenEditor,
  onPreloadEditor,
  onCopyImage,
  onDeleteImage,
  liveTextEnabled,
  liveTextHighlightAll,
  liveTextRetryToken,
  liveTextStatus,
  liveTextCopied,
  onSetLiveTextEnabled,
  onToggleLiveTextHighlightAll,
  onRetryLiveText,
  onLiveTextStatusChange,
  onCopyAllText,
  onCopyTabularText,
  onInsertOcrIntoActiveNote,
  showOcrPanel,
  ocrPanelShouldRender,
  ocrPanelIsExiting,
  onSetShowOcrPanel,
  ocrInspectorTab,
  onChangeOcrInspectorTab,
  ocrSearchQuery,
  onChangeOcrSearchQuery,
  ocrTextViewMode,
  onToggleOcrTextViewMode,
  ocrDraftText,
  onChangeOcrDraftText,
  copiedOcrKey,
  onCopyOcrSnippet,
  hiddenZaloPhones,
}) => {
  const liveTextHasText = liveTextStatus.fullText.trim().length > 0;
  const liveTextInteractive = liveTextEnabled && liveTextHasText;
  const liveTextScanning = liveTextStatus.state === 'scanning';
  const liveTextRefining = liveTextStatus.state === 'refining';
  const liveTextError = liveTextStatus.state === 'error';

  const statusTooltip = liveTextScanning
    ? 'Đang quét chữ...'
    : liveTextError
    ? liveTextStatus.error || 'Lỗi nhận diện chữ'
    : liveTextRefining
    ? `Đã nhận diện · ${liveTextStatus.lineCount} dòng · Tinh chỉnh dấu...`
    : liveTextHasText
    ? typeof liveTextStatus.latencyMs === 'number' && liveTextStatus.latencyMs > 0
      ? `Đã nhận diện · ${liveTextStatus.lineCount} dòng · ${liveTextStatus.latencyMs}ms`
      : `Đã nhận diện · ${liveTextStatus.lineCount} dòng`
    : 'Chưa phát hiện chữ trong ảnh';

  const quickChips = liveTextStatus.smartChips || [];
  const MAX_INLINE_CHIPS = 3;
  const visibleChips = quickChips.slice(0, MAX_INLINE_CHIPS);
  const hiddenChipsCount = Math.max(0, quickChips.length - visibleChips.length);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xem ảnh chi tiết"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExiting) {
          e.stopPropagation();
          onClose();
        }
      }}
      className={cn(
        'fixed inset-0 z-quick-note-submodal bg-black/82 dark:bg-black/90 flex flex-col items-center justify-between pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] sm:p-6 select-none will-change-[opacity]',
        isExiting
          ? 'liquid-backdrop-exit pointer-events-none'
          : 'liquid-backdrop-enter pointer-events-auto'
      )}
    >
      {/* Top Floating Pill Capsule Toolbar - Minimal Icon-Only Apple 2027 Studio Dock */}
      <header
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'w-fit max-w-[min(96vw,780px)] flex items-center justify-between gap-2 sm:gap-3 px-2 sm:px-2.5 py-1.5 rounded-full bg-[#1c1c1e] border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 antialiased transition-[transform,opacity] duration-200 ease-spring',
          isExiting
            ? '-translate-y-4 opacity-0 scale-95 pointer-events-none'
            : 'translate-y-0 opacity-100 scale-100'
        )}
      >
        {/* Ultra-compact Left Metadata Cluster: Image Icon + Size/Status Dot Pill */}
        <div className="flex items-center gap-1.5 shrink-0 pl-0.5">
          <div
            className="w-7 h-7 aspect-square p-0 rounded-full bg-white/[0.08] flex items-center justify-center text-white/80 shrink-0"
            title={activeImg.name || 'Ảnh ghi chú'}
          >
            <SFPhoto size={13.5} />
          </div>
          {(activeImg.size || liveTextScanning || liveTextHasText || liveTextError) && (
            <span
              title={statusTooltip}
              className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full bg-white/[0.07] border border-white/10 text-[11px] font-medium tabular-nums text-white/75 shrink-0 whitespace-nowrap"
            >
              <span
                className={cn(
                  'w-1.5 h-1.5 rounded-full shrink-0',
                  liveTextError
                    ? 'bg-[#FF9F0A]'
                    : liveTextScanning || liveTextRefining
                    ? 'bg-[#0A84FF] animate-pulse'
                    : liveTextHasText
                    ? 'bg-[#30D158]'
                    : 'bg-white/35'
                )}
              />
              {activeImg.size && <span>{formatFileSize(activeImg.size)}</span>}
            </span>
          )}
        </div>

        {/* 100% Icon-Only Uniform 1:1 Circular Action Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onPointerEnter={onPreloadEditor}
            onFocus={onPreloadEditor}
            onClick={onOpenEditor}
            aria-label="Chỉnh sửa ảnh"
            className="aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer"
            title="Chỉnh sửa ảnh (E)"
          >
            <SFPencil size={14} />
          </button>

          {/* Toggle Live Text Spotlight Overlay */}
          <button
            type="button"
            disabled={liveTextScanning || !liveTextHasText}
            onClick={() => {
              if (!liveTextEnabled) onSetLiveTextEnabled(true);
              onToggleLiveTextHighlightAll();
            }}
            aria-pressed={liveTextHighlightAll}
            aria-label={liveTextHighlightAll ? 'Tắt hiện vùng chữ' : 'Hiện vùng chữ'}
            className={cn(
              'aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed',
              liveTextHighlightAll && liveTextHasText
                ? 'bg-[#0A84FF] text-white shadow-[0_0_14px_rgba(10,132,255,0.45)]'
                : 'text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20'
            )}
            title={
              liveTextScanning
                ? 'Đang quét chữ...'
                : !liveTextHasText
                ? 'Chưa phát hiện chữ trong ảnh'
                : liveTextHighlightAll
                ? 'Tắt hiện vùng chữ'
                : 'Hiện vùng chữ'
            }
          >
            <SFTextBelowPhoto size={14} />
          </button>

          {/* Copy All Recognized Text */}
          <button
            type="button"
            disabled={liveTextScanning || !liveTextHasText}
            onClick={() => void onCopyAllText()}
            aria-label="Sao chép tất cả văn bản"
            className={cn(
              'aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed',
              liveTextCopied
                ? 'bg-[#30D158]/20 text-[#30D158]'
                : 'text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20'
            )}
            title={liveTextCopied ? 'Đã sao chép văn bản' : 'Sao chép tất cả văn bản'}
          >
            {liveTextCopied ? <SFCheckmark size={13.5} /> : <SFDocumentOnDocument size={14} />}
          </button>

          {/* Insert Recognized Text into Active Note */}
          {hasActiveNote && (
            <button
              type="button"
              disabled={liveTextScanning || !liveTextHasText}
              onClick={() => onInsertOcrIntoActiveNote()}
              aria-label="Chèn văn bản vào ghi chú"
              className="aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20 active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              title="Chèn văn bản vào ghi chú hiện tại"
            >
              <SFDocumentBadgePlus size={14} />
            </button>
          )}

          {/* Re-scan OCR */}
          <button
            type="button"
            disabled={liveTextScanning}
            onClick={onRetryLiveText}
            aria-label="Quét lại OCR"
            className="aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20 active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            title={liveTextScanning ? 'Đang quét chữ...' : 'Quét lại chữ trên ảnh'}
          >
            <SFArrowClockwise size={13.5} className={liveTextScanning ? 'animate-spin' : undefined} />
          </button>

          {/* Open Text / Entities Side Inspector with Tiny Corner Count Badge */}
          <button
            type="button"
            onClick={() => {
              if (liveTextError) {
                onRetryLiveText();
                return;
              }
              if (liveTextHasText) {
                onSetShowOcrPanel((prev) => !prev);
              }
            }}
            disabled={isEditingImage || liveTextScanning || (!liveTextHasText && !liveTextError)}
            aria-expanded={showOcrPanel}
            aria-label={liveTextHasText ? `Bảng văn bản (${liveTextStatus.lineCount} dòng)` : 'Bảng văn bản'}
            className={cn(
              'relative aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed',
              liveTextError
                ? 'bg-amber-500/24 hover:bg-amber-500/34 text-amber-200'
                : showOcrPanel && liveTextHasText
                ? 'bg-[#0A84FF] text-white shadow-[0_0_14px_rgba(10,132,255,0.45)]'
                : 'text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20'
            )}
            title={
              liveTextScanning
                ? 'Đang quét chữ...'
                : liveTextError
                ? `${liveTextStatus.error || 'Lỗi nhận diện chữ'} - Bấm để quét lại`
                : liveTextHasText
                ? `Xem & chỉnh sửa ${liveTextStatus.lineCount} dòng văn bản`
                : 'Không tìm thấy chữ trong ảnh'
            }
          >
            <SFListBullet size={14} />
            {liveTextHasText && liveTextStatus.lineCount > 0 && !liveTextScanning && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9.5px] font-bold tabular-nums leading-none flex items-center justify-center border border-[#1c1c1e] pointer-events-none',
                  showOcrPanel ? 'bg-white text-[#0A84FF]' : 'bg-[#0A84FF] text-white'
                )}
              >
                {liveTextStatus.lineCount > 99 ? '99+' : liveTextStatus.lineCount}
              </span>
            )}
          </button>

          <span className="hidden sm:block w-px h-4 bg-white/12 mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={() => onCopyImage(activeImg)}
            aria-label="Sao chép ảnh"
            className="hidden sm:flex aspect-square shrink-0 w-8 h-8 p-0 rounded-full items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer"
            title="Sao chép ảnh"
          >
            <SFSquareOnSquare size={14} />
          </button>

          <button
            type="button"
            onClick={() => downloadImage(activeImg.url, activeImg.name)}
            aria-label="Tải ảnh về máy"
            className="aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:bg-white/20 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer"
            title="Tải ảnh về máy"
          >
            <SFArrowDownToLine size={14} />
          </button>

          <button
            type="button"
            onClick={() => {
              onDeleteImage(activeImg.id, activeImg.url);
              onClose();
            }}
            aria-label="Xóa ảnh khỏi ghi chú"
            className="aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center text-white/75 hover:text-[#FF453A] hover:bg-[#FF453A]/15 active:bg-[#FF453A]/25 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer"
            title="Xóa ảnh khỏi ghi chú"
          >
            <SFTrash size={14} />
          </button>

          <span className="hidden sm:block w-px h-4 bg-white/12 mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="aspect-square shrink-0 w-9 h-9 sm:w-8 sm:h-8 p-0 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/[0.16] active:bg-white/[0.24] text-white/85 hover:text-white active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer"
            title="Đóng xem ảnh (Esc)"
          >
            <SFXmark size={13} />
          </button>
        </div>
      </header>

      {/* Full-Bleed Image Stage: Floating Inspector overlays cleanly without shifting the image */}
      <div className="flex-1 min-h-0 w-full flex items-stretch relative overflow-hidden">
        <main
          onClick={(e) => {
            if (e.target === e.currentTarget && !isExiting) {
              e.stopPropagation();
              onClose();
            }
          }}
          className="flex-1 min-w-0 min-h-0 flex items-center justify-center relative my-2 overflow-hidden cursor-zoom-out"
        >
          {/* Previous Image Chevron */}
          {noteImages.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPrevImage();
              }}
              className={cn(
                'absolute left-4 sm:left-8 inset-y-0 my-auto w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 active:scale-90 text-white border border-white/18 flex items-center justify-center transition-[transform,opacity,background-color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shadow-lg z-20',
                isExiting && 'opacity-0 scale-90 pointer-events-none'
              )}
              title="Ảnh trước (Phím Mũi tên trái)"
            >
              <SFChevronLeft size={18} />
            </button>
          )}

          <div
            className={cn(
              'relative flex items-center justify-center max-w-full max-h-full will-change-[transform,opacity]',
              isExiting
                ? 'apple-lightbox-stage-exit pointer-events-none'
                : 'apple-lightbox-stage-enter pointer-events-auto'
            )}
            onWheel={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onZoomWheel(e.deltaY < 0 ? 0.2 : -0.2);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                if (liveTextInteractive) return;
                e.stopPropagation();
                onToggleDoubleZoom();
              }}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                if (liveTextInteractive) return;
                onStartPan(e);
              }}
              style={{
                transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
                cursor: liveTextInteractive
                  ? 'text'
                  : lightboxZoom > 1
                  ? isLightboxPanning
                    ? 'grabbing'
                    : 'grab'
                  : 'zoom-in',
                transition: isLightboxPanning
                  ? 'none'
                  : 'transform var(--motion-duration-popover) var(--motion-ease-spring)',
              }}
              className="buyo-pinch-zoom relative inline-flex items-center justify-center rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,0.85),0_4px_16px_rgba(0,0,0,0.5)] border border-white/15 will-change-transform overflow-hidden"
            >
              <img
                ref={lightboxImgRef}
                src={toSafeMediaUrl(activeImg.url)}
                alt={activeImg.name || 'Ảnh chi tiết'}
                draggable={false}
                onError={(e) => {
                  const imgEl = e.currentTarget;
                  const fallback = noteImages.find(
                    (item) =>
                      (item.id === activeImg.id || item.name === activeImg.name) &&
                      item.url?.startsWith('data:image/')
                  );
                  const safeFallbackUrl = toSafeMediaUrl(fallback?.url);
                  if (safeFallbackUrl) {
                    imgEl.src = safeFallbackUrl;
                  }
                }}
                className="block w-auto h-auto max-h-[calc(100dvh-212px)] max-w-[90vw] object-contain select-none pointer-events-none"
              />
              <React.Suspense fallback={null}>
                <LiveTextOverlay
                  imageId={activeImg.id}
                  imageUrl={activeImg.url}
                  imageRef={lightboxImgRef}
                  enabled={liveTextEnabled}
                  highlightAll={liveTextHighlightAll}
                  retryToken={liveTextRetryToken}
                  onStatusChange={onLiveTextStatusChange}
                  onInsertText={hasActiveNote ? (txt) => onInsertOcrIntoActiveNote(txt) : undefined}
                />
              </React.Suspense>
            </div>
          </div>

          {/* Next Image Chevron */}
          {noteImages.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNextImage();
              }}
              className={cn(
                'absolute right-4 sm:right-8 inset-y-0 my-auto w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 active:scale-90 text-white border border-white/18 flex items-center justify-center transition-[transform,opacity,background-color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shadow-lg z-20',
                isExiting && 'opacity-0 scale-90 pointer-events-none'
              )}
              title="Ảnh kế tiếp (Phím Mũi tên phải)"
            >
              <SFChevronRight size={18} />
            </button>
          )}
        </main>

        {/* Apple macOS Preview / Photos Side Inspector for Live Text & Smart Entities */}
        {!isEditingImage && ocrPanelShouldRender && liveTextHasText && (
          <React.Suspense fallback={null}>
            <OcrSideInspector
              isExiting={ocrPanelIsExiting}
              liveTextStatus={liveTextStatus}
              liveTextScanning={liveTextScanning}
              liveTextCopied={liveTextCopied}
              ocrInspectorTab={ocrInspectorTab}
              onChangeTab={onChangeOcrInspectorTab}
              ocrSearchQuery={ocrSearchQuery}
              onChangeSearchQuery={onChangeOcrSearchQuery}
              ocrTextViewMode={ocrTextViewMode}
              onToggleTextViewMode={onToggleOcrTextViewMode}
              ocrDraftText={ocrDraftText}
              onChangeDraftText={onChangeOcrDraftText}
              copiedOcrKey={copiedOcrKey}
              onCopySnippet={onCopyOcrSnippet}
              onCopyAllText={() => onCopyAllText()}
              onCopyTabularText={onCopyTabularText}
              onInsertIntoActiveNote={onInsertOcrIntoActiveNote}
              onRetryScan={onRetryLiveText}
              onClose={() => onSetShowOcrPanel(false)}
            />
          </React.Suspense>
        )}
      </div>

      {/* Compact Single-Row Smart Chips Strip (only when phone/URL/email/store entities exist) */}
      {liveTextHasText && !showOcrPanel && visibleChips.length > 0 && (
        <div
          data-testid="ocr-inline-quick-bar"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'w-fit max-w-[min(94vw,760px)] flex items-center p-1 mb-2 rounded-full bg-[#1c1c1e] border border-white/[0.15] shadow-[0_14px_40px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 transition-[transform,opacity] duration-popover ease-spring',
            isExiting
              ? 'translate-y-4 opacity-0 scale-95 pointer-events-none'
              : 'translate-y-0 opacity-100 scale-100'
          )}
        >
          <div className="min-w-0 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-full">
              {visibleChips.map((chip) => {
                const copyKey = `inline-${chip.type}-${chip.value}`;
                const isCopied = copiedOcrKey === copyKey;
                if (chip.type === 'url') {
                  const safeUrl = toSafeHttpHref(chip.value);
                  if (!safeUrl) return null;
                  return (
                    <div
                      key={copyKey}
                      className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.2] shrink-0 transition-[border-color,background-color] duration-150"
                    >
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group/link h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/92 hover:bg-white/[0.14] active:scale-[0.98] transition-[transform,background-color] duration-150 ease-spring"
                        title={`Mở ${chip.value}`}
                      >
                        <SFLink size={12} className="text-[#64D2FF] shrink-0" />
                        <span className="max-w-[152px] truncate">{chip.label}</span>
                        <SFArrowUpRight
                          size={10}
                          className="text-white/50 group-hover/link:text-[#64D2FF] group-hover/link:translate-x-[1px] group-hover/link:-translate-y-[1px] transition-[transform,color] duration-150 shrink-0"
                        />
                      </a>
                      <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.14] shrink-0" />
                      <button
                        type="button"
                        onClick={() => void onCopyOcrSnippet(chip.value, copyKey, `Đã chép link ${chip.label}!`)}
                        className={cn(
                          'w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0',
                          isCopied
                            ? 'bg-[#30D158]/20 text-[#30D158]'
                            : 'text-white/70 hover:text-white hover:bg-white/[0.14]'
                        )}
                        title="Sao chép liên kết"
                        aria-label={`Sao chép liên kết ${chip.label}`}
                      >
                        {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                      </button>
                    </div>
                  );
                }
                if (chip.type === 'email') {
                  return (
                    <div
                      key={copyKey}
                      className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.2] shrink-0 transition-[border-color,background-color] duration-150"
                    >
                      <a
                        href={`mailto:${encodeURIComponent(chip.value.trim())}`}
                        className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/92 hover:bg-white/[0.14] active:scale-[0.98] transition-[transform,background-color] duration-150 ease-spring"
                        title={`Gửi email tới ${chip.value}`}
                      >
                        <SFEnvelope size={12} className="text-white/75 shrink-0" />
                        <span className="max-w-[160px] truncate">{chip.label}</span>
                      </a>
                      <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.14] shrink-0" />
                      <button
                        type="button"
                        onClick={() => void onCopyOcrSnippet(chip.value, copyKey, `Đã chép email ${chip.value}!`)}
                        className={cn(
                          'w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0',
                          isCopied
                            ? 'bg-[#30D158]/20 text-[#30D158]'
                            : 'text-white/70 hover:text-white hover:bg-white/[0.14]'
                        )}
                        title="Sao chép email"
                        aria-label={`Sao chép email ${chip.value}`}
                      >
                        {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                      </button>
                    </div>
                  );
                }
                if (chip.type === 'phone') {
                  const zaloUrl = buildSafeZaloUrl(chip.value);
                  const showZaloChip =
                    Boolean(zaloUrl) &&
                    isZaloEligiblePhone(chip.value) &&
                    !hiddenZaloPhones.has(normalizePhoneKey(chip.value));
                  return (
                    <div
                      key={copyKey}
                      className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.2] shrink-0 transition-[border-color,background-color] duration-150"
                    >
                      <a
                        href={`tel:${chip.value.replace(/[^\d+*#]/g, '')}`}
                        className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-white/92 hover:bg-white/[0.14] active:scale-[0.98] transition-[transform,background-color] duration-150 ease-spring"
                        title={`Gọi ${chip.label}`}
                      >
                        <SFPhone size={12} className="text-[#30D158] shrink-0" />
                        <span className="whitespace-nowrap">{chip.label}</span>
                      </a>
                      <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.14] shrink-0" />
                      {showZaloChip && (
                        <a
                          href={zaloUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-[26px] h-[26px] rounded-full inline-flex items-center justify-center hover:bg-[#0068FF]/25 active:scale-90 transition-[transform,background-color] duration-150 ease-spring shrink-0"
                          title={`Mở Zalo ${chip.label}`}
                          aria-label={`Mở Zalo ${chip.label}`}
                        >
                          <ZaloLogo size={17} className="rounded-[4.5px] shadow-[0_1px_4px_rgba(0,104,255,0.45)]" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void onCopyOcrSnippet(chip.value, copyKey, `Đã chép SĐT ${chip.label}!`)}
                        className={cn(
                          'w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0',
                          isCopied
                            ? 'bg-[#30D158]/20 text-[#30D158]'
                            : 'text-white/70 hover:text-white hover:bg-white/[0.14]'
                        )}
                        title="Sao chép SĐT"
                        aria-label={`Sao chép SĐT ${chip.label}`}
                      >
                        {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                      </button>
                    </div>
                  );
                }
                return (
                  <button
                    key={copyKey}
                    type="button"
                    onClick={() => void onCopyOcrSnippet(chip.value, copyKey, `Đã chép ${chip.label}!`)}
                    className="h-8 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.10] text-[12px] font-medium tabular-nums text-white/92 inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                    title={`Bấm để sao chép ${chip.label}`}
                  >
                    {chip.type === 'store' && <SFBuilding2 size={11.5} className="text-[#64D2FF] shrink-0" />}
                    <span className="whitespace-nowrap">{chip.label}</span>
                    {isCopied && <SFCheckmark size={11.5} className="text-[#30D158] shrink-0" />}
                  </button>
                );
              })}

              {hiddenChipsCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeOcrInspectorTab('entities');
                    onSetShowOcrPanel(true);
                  }}
                  className="h-8 px-2.5 rounded-full bg-white/[0.10] hover:bg-white/[0.18] border border-white/[0.12] text-[11.5px] font-semibold tabular-nums text-white/90 inline-flex items-center shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                  title={`Xem thêm ${hiddenChipsCount} mục trong bảng Live Text`}
                  aria-label={`Xem thêm ${hiddenChipsCount} mục`}
                >
                  +{hiddenChipsCount}
                </button>
              )}
          </div>
        </div>
      )}

      {/* Bottom Floating Pill - Balanced Apple 2027 Zoom Controls, Counter & Live Text Hint */}
      <footer
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'flex items-center gap-1 h-[38px] max-w-[min(94vw,680px)] overflow-hidden px-1.5 rounded-full bg-[#1c1c1e] border border-white/15 shadow-[0_14px_40px_rgba(0,0,0,0.52),inset_0_1px_0.5px_rgba(255,255,255,0.18)] text-white font-sans antialiased shrink-0 z-20 transition-[transform,opacity] duration-popover ease-spring',
          isExiting
            ? 'translate-y-4 opacity-0 scale-95 pointer-events-none'
            : 'translate-y-0 opacity-100 scale-100'
        )}
      >
        <button
          type="button"
          onClick={onZoomOut}
          aria-label="Thu nhỏ"
          className="w-7 h-7 rounded-full hover:bg-white/14 active:scale-90 text-white/80 hover:text-white flex items-center justify-center transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer shrink-0"
          title="Thu nhỏ (-)"
        >
          <SFMinus size={11.5} />
        </button>

        <button
          type="button"
          onClick={onResetZoom}
          className={cn(
            'min-w-[46px] h-7 px-2 rounded-full active:scale-95 transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer font-sans text-[12px] font-semibold tabular-nums tracking-[-0.01em] shrink-0',
            lightboxZoom !== 1
              ? 'text-[#5AC8FA] bg-[#0A84FF]/16 hover:bg-[#0A84FF]/26'
              : 'text-white/92 hover:bg-white/14'
          )}
          title="Tỉ lệ ban đầu 100% (Phím 0 hoặc nhấp đúp)"
        >
          {Math.round(lightboxZoom * 100)}%
        </button>

        <button
          type="button"
          onClick={onZoomIn}
          aria-label="Phóng to"
          className="w-7 h-7 rounded-full hover:bg-white/14 active:scale-90 text-white/80 hover:text-white flex items-center justify-center transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer shrink-0"
          title="Phóng to (+)"
        >
          <SFPlus size={11.5} />
        </button>


        {noteImages.length > 1 && (
          <>
            <span className="w-px h-4 bg-white/15 mx-1 shrink-0" />
            <span className="font-sans text-[12px] font-medium tabular-nums tracking-[-0.01em] text-white/75 pr-2 select-none whitespace-nowrap shrink-0">
              {currentImageIndex + 1} / {noteImages.length}
            </span>
          </>
        )}
      </footer>
    </div>,
    document.body
  );
};
