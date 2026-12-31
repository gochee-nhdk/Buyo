import React, { useCallback, useRef } from 'react';
import { cn } from '@/lib/utils';
import { motionTokens } from '@/lib/motion';
import {
  SFPencil,
  SFArrowDownToLine,
  SFTrash,
  SFArrowDownRightAndArrowUpLeft,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowClockwise,
} from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { PdfCanvasViewer } from '@/components/ui/PdfCanvasViewer';
import { attachmentService } from '@/services/attachmentService';
import { toSafeMediaUrl } from '@/lib/htmlText';
import { saveOrDownloadFile } from '@/lib/platform';
import type { NoteImageAttachment } from '@/types/workspace';
import type { OfficePreviewResult } from '@/services/officePreview/types';
import { AppleDocIcon } from './AppleDocIcon';
import { WordDocumentViewer } from './viewers/WordDocumentViewer';
import { ExcelSpreadsheetViewer } from './viewers/ExcelSpreadsheetViewer';
import { PowerPointSlideViewer } from './viewers/PowerPointSlideViewer';
import { OfficePreviewErrorView } from './viewers/PreviewStatusBanner';

export interface FilePreviewData {
  fileId?: string;
  url: string;
  name: string;
  ext: string;
  size: string;
}

export interface FilePreviewLightboxProps {
  isOpen: boolean;
  currentFilePreview: FilePreviewData | null;
  isPreviewFullscreen: boolean;
  isPreviewLoading: boolean;
  isSwitchingExcelSheet?: boolean;
  previewBlobUrl: string | null;
  previewTextContent: string | null;
  officePreview: OfficePreviewResult | null;
  onClose: () => void;
  onToggleFullscreen: () => void;
  onSelectExcelSheet: (index: number) => void;
  onEditImage: (image: NoteImageAttachment) => void;
  onDeleteFile: (url: string, name: string, fileId?: string) => void;
}

const FULL_BLEED_PREVIEW_EXTS = new Set([
  'docx',
  'docm',
  'dotx',
  'dotm',
  'doc',
  'rtf',
  'xlsx',
  'xlsm',
  'xls',
  'xlsb',
  'csv',
  'tsv',
  'pptx',
  'pptm',
  'ppsx',
  'potx',
  'ppt',
  'pdf',
]);

export const FilePreviewLightbox: React.FC<FilePreviewLightboxProps> = React.memo(
  ({
    isOpen,
    currentFilePreview,
    isPreviewFullscreen,
    isPreviewLoading,
    isSwitchingExcelSheet,
    previewBlobUrl,
    previewTextContent,
    officePreview,
    onClose,
    onToggleFullscreen,
    onSelectExcelSheet,
    onEditImage,
    onDeleteFile,
  }) => {
    // Changes in the note window (autosave, OCR, timers) must not rerender
    // every spreadsheet cell just because a fresh callback was passed.
    const selectExcelSheetRef = useRef(onSelectExcelSheet);
    selectExcelSheetRef.current = onSelectExcelSheet;
    const selectExcelSheet = useCallback((index: number) => selectExcelSheetRef.current(index), []);
    const triggerDownload = (file: FilePreviewData) => {
      if (file.fileId) {
        void attachmentService.downloadAttachment(file.fileId, file.name);
      } else {
        const dlUrl = previewBlobUrl || file.url;
        void saveOrDownloadFile({
          ...(dlUrl.startsWith('data:') ? { dataUrl: dlUrl } : { url: dlUrl }),
          filename: file.name,
        });
      }
    };

    const extLower = currentFilePreview?.ext.toLowerCase() || '';
    const pdfSrc =
      extLower === 'pdf' && currentFilePreview
        ? toSafeMediaUrl(previewBlobUrl || currentFilePreview.url, { allowPdf: true }) || ''
        : '';
    const lastFullscreenRef = useRef(isPreviewFullscreen);
    if (isOpen) {
      lastFullscreenRef.current = isPreviewFullscreen;
    }
    const effectiveFullscreen = isOpen ? isPreviewFullscreen : lastFullscreenRef.current;

    return (
      <AppleLiquidDialog
        isOpen={isOpen}
        onClose={onClose}
        zIndex={10010}
        exitDurationMs={motionTokens.duration.exit}
        enterClassName="apple-file-preview-enter"
        exitClassName="apple-file-preview-exit"
        fullscreen={effectiveFullscreen}
        title={currentFilePreview ? `Xem trước tệp ${currentFilePreview.name}` : 'Xem trước tệp'}
        overlayClassName={cn(
          'transition-opacity duration-modal ease-fluid',
          effectiveFullscreen
            ? 'p-0 sm:p-0'
            : 'pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:p-6'
        )}
        contentClassName={cn(
          'relative bg-white dark:bg-[#1c1c20] flex flex-col overflow-hidden transform-gpu',
          effectiveFullscreen
            ? 'w-full max-w-[100%] h-[100dvh] max-h-[100dvh] sm:max-h-[100dvh] pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] rounded-none shadow-none border-0'
            : 'w-full max-w-[1080px] h-[88dvh] max-h-[880px] sm:max-h-[880px] rounded-[22px] shadow-[0_20px_48px_-12px_rgba(0,0,0,0.34),0_4px_14px_rgba(0,0,0,0.10)]'
        )}
      >
        {currentFilePreview && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-[#fafafb] dark:bg-[#222226] shrink-0">
              <div className="flex items-center gap-3 min-w-0 pr-3">
                <div className="shrink-0">
                  <AppleDocIcon ext={currentFilePreview.ext} />
                </div>
                <div className="min-w-0">
                  <h3
                    className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] truncate"
                    title={currentFilePreview.name}
                  >
                    {currentFilePreview.name}
                  </h3>
                  <p className="text-[11px] font-medium text-[#86868b] tabular-nums mt-0.5">
                    {currentFilePreview.ext.toUpperCase()}
                    {currentFilePreview.size && ` • ${currentFilePreview.size}`}
                    {officePreview?.kind === 'excel' &&
                      ` • ${officePreview.sheetMetas.length} sheet`}
                    {officePreview?.kind === 'powerpoint' &&
                      ` • ${officePreview.slides.length} slide`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'].includes(extLower) && (
                  <button
                    type="button"
                    onClick={() => {
                      const imgTarget = currentFilePreview;
                      onEditImage({
                        id: imgTarget.fileId || `img_${Date.now()}`,
                        url: previewBlobUrl || imgTarget.url,
                        name: imgTarget.name,
                        createdAt: new Date().toISOString(),
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0071e3]/10 hover:bg-[#0071e3]/18 text-[#0071e3] dark:text-[#409cff] text-[12px] font-medium transition-[transform,background-color,color] duration-hover ease-spring active:scale-[0.96] cursor-pointer"
                    title="Chèn bản sao ảnh vào ghi chú để chỉnh sửa"
                  >
                    <SFPencil size={13} />
                    <span>Chỉnh sửa bản sao</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => triggerDownload(currentFilePreview)}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#48484a] dark:text-[#ebebf5] hover:text-[#1d1d1f] dark:hover:text-white transition-[transform,background-color,color] duration-hover ease-spring active:scale-90 cursor-pointer"
                  title="Tải xuống tệp gốc"
                  aria-label="Tải xuống tệp gốc"
                >
                  <SFArrowDownToLine size={14} />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onDeleteFile(
                      currentFilePreview.url,
                      currentFilePreview.name,
                      currentFilePreview.fileId
                    )
                  }
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-[#ff3b30]/10 hover:bg-[#ff3b30]/18 text-[#ff3b30] dark:text-[#ff453a] transition-[transform,background-color,color] duration-hover ease-spring active:scale-90 cursor-pointer"
                  title="Xóa tệp đính kèm này"
                  aria-label="Xóa tệp đính kèm này"
                >
                  <SFTrash size={14} />
                </button>

                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#48484a] dark:text-[#ebebf5] transition-[transform,background-color,color] duration-hover ease-spring active:scale-95 transform-gpu cursor-pointer"
                  title={isPreviewFullscreen ? 'Thu gọn cửa sổ' : 'Phóng to toàn màn hình'}
                  aria-label={isPreviewFullscreen ? 'Thu gọn cửa sổ' : 'Phóng to toàn màn hình'}
                >
                  <span className="relative inline-flex w-4 h-4 items-center justify-center">
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity] duration-popover ease-fluid transform-gpu',
                        isPreviewFullscreen ? 'scale-100 opacity-100' : 'scale-75 opacity-0 pointer-events-none'
                      )}
                    >
                      <SFArrowDownRightAndArrowUpLeft size={14} />
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity] duration-popover ease-fluid transform-gpu',
                        isPreviewFullscreen ? 'scale-75 opacity-0 pointer-events-none' : 'scale-100 opacity-100'
                      )}
                    >
                      <SFArrowUpLeftAndArrowDownRight size={14} />
                    </span>
                  </span>
                </button>

                <CloseButton
                  onClick={onClose}
                  size="md"
                  className="w-8 h-8 min-w-[32px] min-h-[32px] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border-0 transition-[transform,background-color,color] duration-hover ease-spring hover:scale-105 active:scale-90"
                  title="Đóng xem trước (Esc)"
                />
              </div>
            </div>

            {/* Preview Body */}
            <div
              style={{ contain: 'layout paint' }}
              className={cn(
                'flex-1 min-h-0 overflow-auto bg-[#eceef2] dark:bg-[#111114]',
                FULL_BLEED_PREVIEW_EXTS.has(extLower)
                  ? 'p-0 flex flex-col'
                  : 'p-3 sm:p-4 flex items-center justify-center'
              )}
            >
              {isPreviewLoading ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-[#86868b] space-y-3">
                  <SFArrowClockwise className="w-7 h-7 animate-spin text-[#0071e3]" />
                  <span className="text-[13px] font-medium">
                    Đang kiểm chứng bảo mật và dựng bản xem trước...
                  </span>
                </div>
              ) : extLower === 'pdf' ? (
                <ErrorBoundary compact fallbackTitle="Không thể hiển thị bản xem trước PDF">
                  <PdfCanvasViewer
                    key={previewBlobUrl || currentFilePreview.url}
                    src={pdfSrc}
                    fileName={currentFilePreview.name}
                    onDownload={() => triggerDownload(currentFilePreview)}
                  />
                </ErrorBoundary>
              ) : officePreview?.kind === 'error' ? (
                <OfficePreviewErrorView
                  error={officePreview}
                  onDownload={() => triggerDownload(currentFilePreview)}
                />
              ) : officePreview?.kind === 'word' ? (
                <WordDocumentViewer payload={officePreview} />
              ) : officePreview?.kind === 'excel' ? (
                <ExcelSpreadsheetViewer
                  preview={officePreview}
                  isSwitchingSheet={isSwitchingExcelSheet}
                  onSelectSheet={selectExcelSheet}
                />
              ) : officePreview?.kind === 'powerpoint' ? (
                <PowerPointSlideViewer deck={officePreview} />
              ) : ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'].includes(extLower) ? (
                <img
                  src={toSafeMediaUrl(previewBlobUrl || currentFilePreview.url)}
                  alt={currentFilePreview.name}
                  className="max-w-full max-h-full object-contain rounded-xl shadow-md"
                />
              ) : previewTextContent != null ? (
                <pre
                  className={cn(
                    'w-full h-full bg-white dark:bg-[#1a1a20] rounded-xl shadow-[0_2px_10px_rgba(0,0,0,0.05)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.35)] p-4 text-[12.5px] font-mono text-[#1d1d1f] dark:text-[#f5f5f7] overflow-auto whitespace-pre-wrap select-text',
                    effectiveFullscreen ? 'max-w-[100%]' : 'max-w-[896px]'
                  )}
                >
                  {previewTextContent}
                </pre>
              ) : (
                <div className="flex-1 w-full flex items-center justify-center p-6">
                  <div className="w-full max-w-[380px] rounded-[22px] bg-[var(--fm-surface-card)] dark:bg-[#1c1c1e] shadow-[0_14px_36px_rgba(0,0,0,0.08)] dark:shadow-[0_18px_44px_rgba(0,0,0,0.45)] p-7 flex flex-col items-center text-center gap-3.5 apple-panel-reveal-enter">
                    <div className="w-16 h-16 flex items-center justify-center rounded-[18px] bg-[var(--fm-surface-input)] dark:bg-white/[0.06]">
                      <AppleDocIcon ext={extLower || 'file'} />
                    </div>
                    <div className="space-y-1 min-w-0 w-full">
                      <p className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.015em] break-words">
                        {currentFilePreview.name}
                      </p>
                      <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                        {extLower && (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--fm-surface-input)] dark:bg-white/[0.09] uppercase tracking-wide text-[10.5px] font-semibold">
                            .{extLower}
                          </span>
                        )}
                        {currentFilePreview.size && (
                          <span className="tabular-nums">{currentFilePreview.size}</span>
                        )}
                      </div>
                    </div>
                    <p className="text-[13px] leading-relaxed text-[#6e6e73] dark:text-[#a1a1a6]">
                      Định dạng tệp này không hỗ trợ xem trước trực tiếp trong trình duyệt. Hãy tải xuống để mở bằng ứng dụng tương ứng.
                    </p>
                    <button
                      type="button"
                      onClick={() => triggerDownload(currentFilePreview)}
                      className="mt-1 inline-flex items-center justify-center gap-2 h-9 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:hover:bg-[#1c8eff] text-white text-[13px] font-semibold shadow-xs active:scale-[0.97] transition-[background-color,transform] duration-micro ease-spring cursor-pointer"
                    >
                      <SFArrowDownToLine size={14} />
                      <span>Tải xuống tệp gốc</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </AppleLiquidDialog>
    );
  }
);

FilePreviewLightbox.displayName = 'FilePreviewLightbox';
