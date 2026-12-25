import React from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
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
  SFDocumentOnDocument,
  SFEnvelope,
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

const formatDisplayImageName = (rawName?: string): string => {
  const raw = rawName?.trim();
  if (!raw) return 'Ảnh ghi chú';
  const stem = raw.replace(/\.[^/.]+$/, '');
  if (
    !stem ||
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(stem) ||
    /^[0-9a-f_-]{16,}$/i.test(stem) ||
    /^(?:img|image|photo|note[-_]?img|attachment|upload|paste)[-_]?\d{8,}[a-z0-9_-]*$/i.test(stem)
  ) {
    return 'Ảnh ghi chú';
  }
  return raw;
};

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

  const statusPillLabel = liveTextScanning
    ? 'Đang quét chữ...'
    : liveTextRefining
    ? `${liveTextStatus.lineCount} dòng · Tinh chỉnh dấu...`
    : typeof liveTextStatus.latencyMs === 'number' && liveTextStatus.latencyMs > 0
    ? `${liveTextStatus.lineCount} dòng · ${liveTextStatus.latencyMs}ms`
    : `${liveTextStatus.lineCount} dòng`;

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
      {/* Top Floating Pill Capsule Toolbar - Unified Apple Dark Pro Studio */}
      <header
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'w-full max-w-5xl overflow-hidden flex items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-[#1c1c1e] border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 antialiased transition-[transform,opacity] duration-200 ease-spring',
          isExiting
            ? '-translate-y-4 opacity-0 scale-95 pointer-events-none'
            : 'translate-y-0 opacity-100 scale-100'
        )}
      >
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden pl-0.5 pr-1">
          <div className="w-7 h-7 rounded-full bg-white/[0.08] flex items-center justify-center text-white/80 shrink-0">
            <SFPhoto size={13.5} />
          </div>
          <span className="text-[13px] font-semibold tracking-[-0.015em] truncate min-w-0 max-w-[140px] sm:max-w-[220px] lg:max-w-[280px] text-white/95">
            {formatDisplayImageName(activeImg.name)}
          </span>
          {activeImg.size && (
            <span className="hidden sm:inline-flex text-[11px] font-medium tabular-nums text-white/55 bg-white/[0.07] px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap">
              {formatFileSize(activeImg.size)}
            </span>
          )}
          {/* Single-source Live Text Status Pill */}
          {(liveTextScanning || liveTextHasText) && (
            <span className="hidden lg:inline-flex items-center gap-1.5 min-w-0 max-w-[220px] text-[11px] font-medium tabular-nums text-white/75 bg-white/[0.07] border border-white/10 px-2.5 py-0.5 rounded-full shrink-0">
              <span
                className={cn(
                  'w-1.5 h-1.5 rounded-full shrink-0',
                  liveTextScanning || liveTextRefining
                    ? 'bg-[#0A84FF] animate-pulse'
                    : 'bg-[#30D158]'
                )}
              />
              <span className="truncate">{statusPillLabel}</span>
            </span>
          )}
        </div>

        {/* Unified Borderless Ghost Controls - 100% consistent with ImageEditor Studio Dock */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onPointerEnter={onPreloadEditor}
            onFocus={onPreloadEditor}
            onClick={onOpenEditor}
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
            title="Chỉnh sửa ảnh (Bút vẽ, Dạ quang, Chữ, Cắt ảnh) - Phím E"
          >
            <SFPencil size={14} />
          </button>

          {/* Spotlight Toggle: Hiện vùng chữ */}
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
              'relative h-10 sm:h-8 px-2.5 rounded-full flex items-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] active:scale-95 transition-[transform,background-color,color,opacity] duration-180 ease-spring touch-manipulation cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed',
              liveTextHighlightAll && liveTextHasText
                ? 'bg-[#0A84FF] text-white shadow-[0_0_14px_rgba(10,132,255,0.45)]'
                : liveTextHasText
                ? 'bg-white/[0.08] hover:bg-white/16 text-white/90'
                : 'text-white/55 hover:text-white hover:bg-white/12'
            )}
            title={
              liveTextScanning
                ? 'Đang quét chữ...'
                : !liveTextHasText
                ? 'Chưa phát hiện chữ trong ảnh này'
                : liveTextHighlightAll
                ? 'Đang hiện vùng chữ - bấm để tắt'
                : 'Hiện vùng chữ'
            }
          >
            <SFTextBelowPhoto size={13.5} className="shrink-0" />
            <span className="hidden lg:inline whitespace-nowrap">Hiện vùng chữ</span>
          </button>

          {/* 1-click Copy All Text */}
          {liveTextHasText && !liveTextScanning && (
            <button
              type="button"
              onClick={() => {
                const textToCopy = (liveTextStatus.fullText || '').trim();
                if (!textToCopy) return;
                void navigator.clipboard.writeText(textToCopy).then(
                  () =>
                    toast.success(`Đã sao chép tất cả (${liveTextStatus.lineCount} dòng)`, {
                      id: 'live-text-copy-all',
                    }),
                  () => toast.error('Không thể sao chép văn bản.')
                );
              }}
              className="h-10 sm:h-8 px-2.5 rounded-full flex items-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] bg-white/[0.08] hover:bg-white/16 text-white/90 active:scale-95 transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer shrink-0"
              title="Sao chép tất cả chữ nhận diện được"
            >
              <SFSquareOnSquare size={12.5} className="shrink-0" />
              <span className="hidden xl:inline whitespace-nowrap">Sao chép tất cả</span>
            </button>
          )}

          {/* Re-scan OCR button */}
          {!liveTextScanning && (
            <button
              type="button"
              onClick={onRetryLiveText}
              className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
              title="Quét lại chữ trên ảnh"
              aria-label="Quét lại"
            >
              <SFArrowClockwise size={13} />
            </button>
          )}

          {/* Unified Apple Photos-style OCR Extractor Trigger */}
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
            className={cn(
              'h-10 sm:h-8 px-2.5 sm:px-3 rounded-full flex items-center gap-1.5 transition-[transform,background-color,color,opacity] duration-180 ease-spring active:scale-95 touch-manipulation cursor-pointer shrink-0 text-[12px] font-semibold tracking-[-0.01em] disabled:opacity-45 disabled:cursor-not-allowed',
              liveTextError
                ? 'bg-amber-500/24 hover:bg-amber-500/34 text-amber-200'
                : showOcrPanel && liveTextHasText
                ? 'bg-[#0A84FF] text-white'
                : liveTextHasText
                ? 'bg-white/[0.10] hover:bg-white/[0.18] text-white/90'
                : 'bg-white/[0.06] text-white/60'
            )}
            title={
              liveTextScanning
                ? 'Đang quét chữ...'
                : liveTextError
                ? `${liveTextStatus.error || 'Lỗi nhận diện chữ'} - Bấm để quét lại`
                : liveTextHasText
                ? `Mở bảng xem & sửa toàn bộ ${liveTextStatus.lineCount} dòng chữ`
                : 'Không tìm thấy chữ trong ảnh này'
            }
          >
            {liveTextScanning ? (
              <SFArrowClockwise size={12} className="animate-spin shrink-0" />
            ) : liveTextError ? (
              <SFArrowClockwise size={12} className="shrink-0" />
            ) : (
              <SFDocumentOnDocument size={12.5} className="shrink-0" />
            )}
            <span className="hidden sm:inline whitespace-nowrap">
              {liveTextScanning
                ? 'Đang quét...'
                : liveTextError
                ? 'Quét lại'
                : liveTextHasText && liveTextStatus.lineCount > 0
                ? `Văn bản (${liveTextStatus.lineCount})`
                : 'Văn bản'}
            </span>
          </button>

          <span className="hidden sm:block w-px h-4 bg-white/12 mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={() => onCopyImage(activeImg)}
            className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
            title="Sao chép ảnh"
          >
            <SFSquareOnSquare size={14} />
          </button>

          <button
            type="button"
            onClick={() => downloadImage(activeImg.url, activeImg.name)}
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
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
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/75 hover:text-[#FF453A] hover:bg-[#FF453A]/15 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
            title="Xóa ảnh khỏi ghi chú"
          >
            <SFTrash size={14} />
          </button>

          <span className="hidden sm:block w-px h-4 bg-white/12 mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/[0.16] text-white/85 hover:text-white active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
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

      {/* Direct On-Screen Live Text Quick Actions Dock */}
      {liveTextHasText && !showOcrPanel && (
        <div
          data-testid="ocr-inline-quick-bar"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'w-fit max-w-[min(94vw,860px)] flex flex-col sm:flex-row sm:items-center gap-1.5 p-1.5 mb-2 rounded-[22px] sm:rounded-full bg-[#1c1c1e] border border-white/[0.15] shadow-[0_14px_40px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 transition-[transform,opacity] duration-popover ease-spring',
            isExiting
              ? 'translate-y-4 opacity-0 scale-95 pointer-events-none'
              : 'translate-y-0 opacity-100 scale-100'
          )}
        >
          {visibleChips.length > 0 && (
            <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-full">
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
          )}

          {visibleChips.length > 0 && (
            <span className="hidden sm:block w-px h-5 bg-white/[0.14] mx-0.5 shrink-0" />
          )}

          {/* Pinned Primary Actions - never clipped or scrolled off-screen */}
          <div
            className={cn(
              'flex items-center justify-end gap-1.5 shrink-0',
              visibleChips.length > 0 && 'pt-1.5 border-t border-white/[0.10] sm:pt-0 sm:border-t-0'
            )}
          >
            <button
              type="button"
              onClick={() => void onCopyAllText()}
              className="h-8 px-3.5 rounded-full bg-[#0A84FF] hover:bg-[#1a8dff] shadow-[0_2px_10px_rgba(10,132,255,0.35),inset_0_1px_0_rgba(255,255,255,0.22)] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
              title="Sao chép toàn bộ văn bản trong ảnh"
            >
              {liveTextCopied ? <SFCheckmark size={11.5} /> : <SFDocumentOnDocument size={11.5} />}
              <span>{liveTextCopied ? 'Đã chép' : 'Chép chữ'}</span>
            </button>

            <button
              type="button"
              onClick={() => onInsertOcrIntoActiveNote()}
              className="h-8 px-3 rounded-full bg-white/[0.12] hover:bg-white/[0.20] border border-white/[0.14] text-white/95 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
              title="Chèn trực tiếp văn bản vào ghi chú hiện tại"
            >
              <SFPlus size={11.5} />
              <span>Chèn Note</span>
            </button>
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

        {liveTextInteractive && liveTextHasText && (
          <>
            <span className="hidden md:inline-block w-px h-4 bg-white/15 mx-1.5 shrink-0" />
            <span className="hidden md:inline-flex items-center gap-1.5 font-sans text-[12px] font-medium tracking-[-0.01em] text-white/80 pr-2.5 select-none truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] shadow-[0_0_6px_rgba(48,209,88,0.65)] shrink-0" />
              Kéo chọn chữ · Nhấp đúp để chép dòng
            </span>
          </>
        )}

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
