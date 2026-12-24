import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  SFArrowDownCircle,
  SFCheckmark,
  SFPhotoOnRectangle,
  SFSquareAndArrowUp,
  SFSquareAndPencil,
} from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { cn } from '@/lib/utils';
import {
  PDF_COMPRESSION_TIERS,
  formatBytesCompact,
  type PdfCompressionTier,
  type ScannedDocument,
  type ScannedPage,
} from '@/types/scanner';
import {
  estimatePdfSizeBytes,
  exportPagesToImageOrZip,
  exportPagesToPdfBlob,
  sanitizeScanFilename,
  shareOrDownloadPdf,
  triggerBlobDownload,
} from '@/services/scanner/pdfExporter';
import { attachmentService } from '@/services/attachmentService';
import { generateFileCardHtml } from '@/components/notes/quick-note/noteHelpers';
import { useNoteStore } from '@/stores/note-store';
import { BlobImage } from './useBlobUrl';

export interface ScanShareModalProps {
  isOpen: boolean;
  doc: ScannedDocument | null;
  pages: ScannedPage[];
  onClose: () => void;
  onRenameTitle?: (nextTitle: string) => Promise<void> | void;
}

export const ScanShareModal: React.FC<ScanShareModalProps> = ({
  isOpen,
  doc,
  pages,
  onClose,
  onRenameTitle,
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [title, setTitle] = useState(doc?.title || '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [tier, setTier] = useState<PdfCompressionTier>('balanced');
  const [includeSearchableText, setIncludeSearchableText] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !doc) return;
    setTitle(doc.title);
    setSelectedIds(pages.map((p) => p.id));
    setTier('balanced');
    setIncludeSearchableText(pages.some((p) => Boolean(p.ocrText && p.ocrText.trim())));
    setBusyAction(null);
  }, [isOpen, doc, pages]);

  useEffect(() => {
    if (!shouldRender) return;
    const release = acquireBodyScrollLock();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      release();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shouldRender, busyAction, onClose]);

  const selectedPages = useMemo(() => {
    const idSet = new Set(selectedIds);
    return pages.filter((p) => idSet.has(p.id));
  }, [pages, selectedIds]);

  const estimatedBytes = useMemo(
    () => estimatePdfSizeBytes(selectedPages, tier),
    [selectedPages, tier]
  );

  const hasOcrInSelected = useMemo(
    () => selectedPages.some((p) => Boolean(p.ocrText && p.ocrText.trim())),
    [selectedPages]
  );

  const allSelected = pages.length > 0 && selectedIds.length === pages.length;

  const togglePage = (pageId: string) => {
    setSelectedIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
    );
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(pages.map((p) => p.id));
  };

  const commitTitleIfChanged = async (): Promise<string> => {
    const cleaned = title.trim() || doc?.title || 'Tài liệu quét';
    if (doc && cleaned !== doc.title && onRenameTitle) {
      try {
        await onRenameTitle(cleaned);
      } catch {
        // Non-blocking
      }
    }
    return cleaned;
  };

  const handleSharePdf = async () => {
    if (!selectedPages.length || busyAction) return;
    setBusyAction('share');
    try {
      const finalTitle = await commitTitleIfChanged();
      const blob = await exportPagesToPdfBlob(selectedPages, tier, undefined, {
        includeSearchableText: includeSearchableText && hasOcrInSelected,
      });
      const outcome = await shareOrDownloadPdf(blob, finalTitle);
      if (outcome === 'shared') {
        toast.success('Đã mở bảng chia sẻ PDF');
        onClose();
      } else if (outcome === 'downloaded') {
        toast.success(`Đã tải xuống ${sanitizeScanFilename(finalTitle, '.pdf')}`);
        onClose();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xuất PDF');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    if (!selectedPages.length || busyAction) return;
    setBusyAction('pdf');
    try {
      const finalTitle = await commitTitleIfChanged();
      const blob = await exportPagesToPdfBlob(selectedPages, tier, undefined, {
        includeSearchableText: includeSearchableText && hasOcrInSelected,
      });
      const filename = sanitizeScanFilename(finalTitle, '.pdf');
      triggerBlobDownload(blob, filename);
      toast.success(`Đã tải xuống ${filename}`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tải PDF');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadImages = async () => {
    if (!selectedPages.length || busyAction) return;
    setBusyAction('zip');
    try {
      const finalTitle = await commitTitleIfChanged();
      const res = await exportPagesToImageOrZip(selectedPages, finalTitle, tier);
      toast.success(
        res.count === 1
          ? `Đã tải ảnh ${res.filename}`
          : `Đã tải ${res.count} ảnh (${res.filename})`
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tải ảnh');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendToNotes = async () => {
    if (!selectedPages.length || busyAction) return;
    setBusyAction('note');
    try {
      const finalTitle = await commitTitleIfChanged();
      const pdfBlob = await exportPagesToPdfBlob(selectedPages, tier, undefined, {
        includeSearchableText: includeSearchableText && hasOcrInSelected,
      });
      const pdfName = sanitizeScanFilename(finalTitle, '.pdf');
      const pdfFile = new File([pdfBlob], pdfName, { type: 'application/pdf' });
      const savedAttachment = await attachmentService.saveAttachment(pdfFile, pdfName);
      const fileCardHtml = generateFileCardHtml(
        savedAttachment.id,
        pdfName,
        'pdf',
        formatBytesCompact(pdfBlob.size)
      );
      const contentHtml = `<p>Tài liệu quét từ Buyo Scanner (${selectedPages.length} trang, ${formatBytesCompact(
        pdfBlob.size
      )}).</p>${fileCardHtml}`;

      const noteStore = useNoteStore.getState();
      const created = await noteStore.createNote('note', contentHtml, finalTitle);
      await noteStore.updateNote(created.id, {
        title: finalTitle,
        content: contentHtml,
        images: [
          {
            id: savedAttachment.id,
            url: savedAttachment.url,
            name: pdfName,
            size: savedAttachment.size,
            createdAt: new Date().toISOString(),
          },
        ],
      });
      noteStore.openNote(created.id, 'text');
      toast.success('Đã gửi tài liệu sang Ghi chú');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gửi sang Ghi chú');
    } finally {
      setBusyAction(null);
    }
  };

  if (!shouldRender || !doc) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chia sẻ và xuất tài liệu"
      className="fixed inset-0 z-modal flex items-center justify-center p-4"
    >
      <div
        onClick={() => !busyAction && onClose()}
        className={cn(
          'fixed inset-0 bg-black/50 will-change-[opacity]',
          isExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter'
        )}
      />

      <div
        className={cn(
          'relative z-10 w-full max-w-[580px] max-h-[90vh] flex flex-col rounded-[24px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/10 shadow-2xl overflow-hidden will-change-[transform,opacity]',
          isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter'
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-black/[0.06] dark:border-white/10 shrink-0">
          <div className="min-w-0 flex-1">
            <h2 className="text-[18px] font-bold tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7]">
              Chia sẻ và xuất tài liệu
            </h2>
            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
              PDF sắc nét không đóng dấu mờ, xử lý 100% trên thiết bị
            </p>
          </div>
          <CloseButton onClick={() => !busyAction && onClose()} size="md" label="Đóng" />
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 fm-scroll-stable">
          {/* Inline editable title */}
          <div>
            <label
              htmlFor="scan-share-title-input"
              className="block text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5"
            >
              Tên tệp xuất
            </label>
            <input
              id="scan-share-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Nhập tên tài liệu..."
              className="w-full h-11 px-3.5 rounded-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/10 text-[14px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] outline-none focus:ring-2 focus:ring-[#0071e3]/40 focus:border-[#0071e3] transition-colors duration-150"
            />
          </div>

          {/* Horizontal page picker */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Chọn trang xuất ({selectedPages.length}/{pages.length})
              </span>
              <button
                type="button"
                onClick={toggleAll}
                className="text-[12.5px] font-semibold text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer"
              >
                {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            </div>
            <div className="flex gap-2.5 overflow-x-auto pb-2 scrollbar-none">
              {pages.map((page, index) => {
                const checked = selectedIds.includes(page.id);
                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => togglePage(page.id)}
                    className={cn(
                      'relative shrink-0 w-[76px] rounded-[12px] overflow-hidden border-2 transition-colors duration-150 cursor-pointer bg-[#f5f5f7] dark:bg-[#2c2c2e]',
                      checked
                        ? 'border-[#0071e3] dark:border-[#0a84ff]'
                        : 'border-black/[0.08] dark:border-white/10 opacity-60 hover:opacity-90'
                    )}
                    aria-pressed={checked}
                    aria-label={`Trang ${index + 1}`}
                  >
                    <div className="aspect-[3/4] w-full overflow-hidden">
                      <BlobImage
                        blob={page.thumbBlob}
                        alt={`Trang ${index + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div
                      className={cn(
                        'absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center transition-colors duration-150',
                        checked
                          ? 'bg-[#0071e3] text-white'
                          : 'bg-black/40 text-transparent border border-white/70'
                      )}
                    >
                      <SFCheckmark size={11} />
                    </div>
                    <div className="py-1 text-center text-[11px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                      {index + 1}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compression tiers */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Chất lượng nén PDF
              </span>
              <span className="text-[12px] font-semibold tabular-nums text-[#6e6e73] dark:text-[#98989f]">
                Ước tính: {formatBytesCompact(estimatedBytes)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {PDF_COMPRESSION_TIERS.map((item) => {
                const active = tier === item.id;
                const est = estimatePdfSizeBytes(selectedPages, item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTier(item.id)}
                    className={cn(
                      'text-left p-3 rounded-[14px] border transition-colors duration-150 cursor-pointer',
                      active
                        ? 'bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 border-[#0071e3] dark:border-[#0a84ff]'
                        : 'bg-[#f5f5f7] dark:bg-[#2c2c2e] border-transparent hover:border-black/15 dark:hover:border-white/15'
                    )}
                    aria-pressed={active}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[13.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
                        {item.label}
                      </span>
                      <span className="text-[11px] font-semibold tabular-nums text-[#0071e3] dark:text-[#2997ff]">
                        {formatBytesCompact(est)}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-1 leading-snug">
                      {item.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Searchable PDF Invisible Text Layer Toggle */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-[14px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.06] dark:border-white/[0.08]">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Nhúng lớp chữ tìm kiếm (Searchable PDF)
              </p>
              <p className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                {hasOcrInSelected
                  ? 'Cho phép nhấn Ctrl+F tìm nội dung trực tiếp bên trong tệp PDF'
                  : 'Hãy chạy Trích xuất chữ trước để tạo lớp văn bản tìm kiếm'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeSearchableText && hasOcrInSelected}
              aria-label="Nhúng lớp chữ tìm kiếm Searchable PDF"
              disabled={!hasOcrInSelected}
              onClick={() => setIncludeSearchableText((v) => !v)}
              className={cn(
                'relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 ease-spring focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]',
                !hasOcrInSelected
                  ? 'bg-black/15 dark:bg-white/15 opacity-50 cursor-not-allowed'
                  : includeSearchableText
                    ? 'bg-[#34c759] cursor-pointer'
                    : 'bg-black/20 dark:bg-[#48484a] cursor-pointer'
              )}
            >
              <span
                className={cn(
                  'block h-[20px] w-[20px] rounded-full bg-white dark:bg-white shadow-sm transform-gpu transition-transform duration-200 ease-spring',
                  includeSearchableText && hasOcrInSelected ? 'translate-x-[18px]' : 'translate-x-0'
                )}
              />
            </button>
          </div>

          {/* Action rows */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={!selectedPages.length || Boolean(busyAction)}
              onClick={handleSharePdf}
              className="w-full flex items-center justify-between px-4 py-3.5 rounded-[14px] bg-[#0071e3] hover:bg-[#0077ed] active:scale-[0.99] disabled:opacity-50 text-white font-semibold text-[14px] transition-[transform,background-color,opacity] duration-150 cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <SFSquareAndArrowUp size={17} />
                <span>{busyAction === 'share' ? 'Đang tạo PDF...' : 'Chia sẻ PDF'}</span>
              </span>
              <span className="text-[12px] opacity-90 tabular-nums">
                {selectedPages.length} trang
              </span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={!selectedPages.length || Boolean(busyAction)}
                onClick={handleDownloadPdf}
                className="flex items-center justify-center gap-2 px-3.5 py-3 rounded-[14px] bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] disabled:opacity-50 text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold text-[13px] transition-colors duration-150 cursor-pointer"
              >
                <SFArrowDownCircle size={16} className="text-[#0071e3] dark:text-[#2997ff]" />
                <span>{busyAction === 'pdf' ? 'Đang xuất...' : 'Tải PDF'}</span>
              </button>

              <button
                type="button"
                disabled={!selectedPages.length || Boolean(busyAction)}
                onClick={handleDownloadImages}
                className="flex items-center justify-center gap-2 px-3.5 py-3 rounded-[14px] bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] disabled:opacity-50 text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold text-[13px] transition-colors duration-150 cursor-pointer"
              >
                <SFPhotoOnRectangle size={16} className="text-emerald-600 dark:text-emerald-400" />
                <span>{busyAction === 'zip' ? 'Đang nén...' : 'Tải ảnh (ZIP)'}</span>
              </button>

              <button
                type="button"
                disabled={!selectedPages.length || Boolean(busyAction)}
                onClick={handleSendToNotes}
                className="flex items-center justify-center gap-2 px-3.5 py-3 rounded-[14px] bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] disabled:opacity-50 text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold text-[13px] transition-colors duration-150 cursor-pointer"
              >
                <SFSquareAndPencil size={16} className="text-amber-500 dark:text-amber-400" />
                <span>{busyAction === 'note' ? 'Đang gửi...' : 'Gửi sang Ghi chú'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
