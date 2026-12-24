import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  SFCheckmark,
  SFChevronLeft,
  SFCrop,
  SFPencil,
  SFPlus,
  SFRotateRight,
  SFSparkles,
  SFSquareAndArrowUp,
  SFSquareAndPencil,
  SFSquareOnSquare,
  SFTextViewfinder,
  SFTrash,
} from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { cn } from '@/lib/utils';
import {
  SMART_RENAME_CHIPS,
  formatBytesCompact,
  type ScanOcrLine,
  type ScanRotation,
  type ScannedDocument,
  type ScannedPage,
} from '@/types/scanner';
import {
  hasDuplicateScanTitle,
  suggestUniqueScanTitle,
} from '@/services/scannerStorageService';
import { rotateImageBlobClockwise } from '@/services/scanner/imageProcessor';
import {
  recognizeImageLiveText,
  terminateLiveTextWorker,
} from '@/services/liveTextService';
import {
  extractScannerPageWithGeminiVision,
  hasScannerGeminiOcrKey,
} from '@/services/scanner/geminiVisionOcr';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { LazyBlobImage } from './useBlobUrl';

/**
 * Detects which known procurement document type suffix is active at the end of a title
 * following `<SUPPLIER> - <DOC_TYPE>` (or standalone `<DOC_TYPE>`).
 */
export function getActiveSmartRenameChip(
  currentTitle: string,
  chips: readonly string[] = SMART_RENAME_CHIPS
): string | null {
  const trimmed = currentTitle.trim();
  if (!trimmed) return null;
  const sorted = [...chips].sort((a, b) => b.length - a.length);
  const upper = trimmed.toUpperCase();
  for (const chip of sorted) {
    const chipUpper = chip.toUpperCase();
    if (upper === chipUpper || upper.endsWith(` - ${chipUpper}`)) {
      return chip;
    }
  }
  return null;
}

/**
 * Procurement-standard suffix chip toggle/swapper: `<TÊN NHÀ CUNG CẤP> - <LOẠI CHỨNG TỪ>`.
 * Replaces any existing document-type suffix cleanly; never prepends or stacks duplicate suffixes.
 */
export function applySmartRenameChip(
  currentTitle: string,
  chip: string,
  chips: readonly string[] = SMART_RENAME_CHIPS
): string {
  const trimmed = currentTitle.trim();
  const activeChip = getActiveSmartRenameChip(trimmed, chips);
  let base = trimmed;
  if (activeChip) {
    if (trimmed.toUpperCase() === activeChip.toUpperCase()) {
      base = '';
    } else {
      base = trimmed.slice(0, trimmed.length - ` - ${activeChip}`.length).trim();
    }
  }
  if (activeChip && activeChip.toUpperCase() === chip.toUpperCase()) {
    return base;
  }
  return base ? `${base} - ${chip}` : chip;
}

export interface ScanDocumentDetailViewProps {
  doc: ScannedDocument;
  allDocs: ScannedDocument[];
  pages: ScannedPage[];
  loadingPages: boolean;
  onBack: () => void;
  onAddPages: () => void;
  onEditPage: (page: ScannedPage) => void;
  onQuickRotatePage: (page: ScannedPage) => Promise<void>;
  onDeletePage: (pageId: string) => Promise<void>;
  onReorderPages: (orderedPageIds: string[]) => Promise<void>;
  onRenameDocument: (nextTitle: string) => Promise<void>;
  onUpdateOcr: (
    pageOcrMap: Record<string, string>,
    ocrLinesMap?: Record<string, ScanOcrLine[]>
  ) => Promise<void>;
  onOpenShare: () => void;
}

export const ScanDocumentDetailView: React.FC<ScanDocumentDetailViewProps> = ({
  doc,
  allDocs,
  pages,
  loadingPages,
  onBack,
  onAddPages,
  onEditPage,
  onQuickRotatePage,
  onDeletePage,
  onReorderPages,
  onRenameDocument,
  onUpdateOcr,
  onOpenShare,
}) => {
  const [zoomPct, setZoomPct] = useState(100);
  const [currentPageIndex, setCurrentPageIndex] = useState(1);
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [rotatingPageId, setRotatingPageId] = useState<string | null>(null);

  // Smart Rename Modal state
  const [renameOpen, setRenameOpen] = useState(false);
  const { shouldRender: shouldRenderRename, isExiting: isRenameExiting } = useAnimatedPresence(
    renameOpen,
    motionTokens.duration.exit
  );
  const [renameValue, setRenameValue] = useState(doc.title);
  const renameInputRef = useRef<HTMLInputElement>(null);

  // Delete page confirmation state
  const [pendingDeletePageId, setPendingDeletePageId] = useState<string | null>(null);
  const [deletingPage, setDeletingPage] = useState(false);

  // PO supplier suggestions for Smart Procurement Rename
  const orders = usePOStore((s) => s.orders);
  const supplierSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const order of orders) {
      const raw = (order.vendorName || '').trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(raw);
    }
    const query = renameValue.split(' - ')[0].trim().toLowerCase();
    const filtered = query
      ? names.filter((n) => n.toLowerCase().includes(query) && n.toLowerCase() !== query)
      : names;
    return filtered.slice(0, 6);
  }, [orders, renameValue]);

  // OCR Modal state
  const [ocrOpen, setOcrOpen] = useState(false);
  const { shouldRender: shouldRenderOcr, isExiting: isOcrExiting } = useAnimatedPresence(
    ocrOpen,
    motionTokens.duration.exit
  );
  const [ocrMode, setOcrMode] = useState<'local' | 'ai'>('local');
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [ocrStep, setOcrStep] = useState<{ current: number; total: number }>({ current: 0, total: 0 });
  const ocrCancelledRef = useRef(false);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const hasGeminiKey = useMemo(() => hasScannerGeminiOcrKey(), [ocrOpen, ocrMode]);

  const pageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Track visible page index on scroll for floating "1/6" indicator
  useEffect(() => {
    if (!pages.length || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number((entry.target as HTMLElement).dataset.pageNumber || 1);
            bestRatio = entry.intersectionRatio;
            bestIdx = idx;
          }
        }
        if (bestIdx > 0) setCurrentPageIndex(bestIdx);
      },
      { threshold: [0.25, 0.5, 0.75] }
    );

    for (const p of pages) {
      const el = pageRefs.current[p.id];
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [pages]);

  // Smart Rename auto-focus + select-all
  useEffect(() => {
    if (!renameOpen) return;
    setRenameValue(doc.title);
    const t = setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 30);
    return () => clearTimeout(t);
  }, [renameOpen, doc.title]);

  const isDuplicateName = useMemo(
    () => hasDuplicateScanTitle(renameValue, allDocs, doc.id),
    [renameValue, allDocs, doc.id]
  );

  const suggestedName = useMemo(
    () =>
      suggestUniqueScanTitle(
        renameValue,
        allDocs.map((d) => d.title),
        doc.title
      ),
    [renameValue, allDocs, doc.title]
  );

  const activeRenameChip = useMemo(
    () => getActiveSmartRenameChip(renameValue),
    [renameValue]
  );

  const applyRenameChip = (chip: string) => {
    setRenameValue((prev) => applySmartRenameChip(prev, chip));
    renameInputRef.current?.focus();
  };

  const applySupplierSuggestion = (supplier: string) => {
    setRenameValue((prev) => {
      const activeChip = getActiveSmartRenameChip(prev);
      return activeChip ? `${supplier} - ${activeChip}` : supplier;
    });
    renameInputRef.current?.focus();
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = renameValue.trim();
    if (!cleaned) {
      toast.error('Tên tài liệu không được để trống');
      return;
    }
    try {
      await onRenameDocument(cleaned);
      toast.success('Đã đổi tên tài liệu');
      setRenameOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đổi tên');
    }
  };

  const handleDropReorder = async (targetPageId: string) => {
    if (!draggedPageId || draggedPageId === targetPageId) {
      setDraggedPageId(null);
      return;
    }
    const ids = pages.map((p) => p.id);
    const fromIdx = ids.indexOf(draggedPageId);
    const toIdx = ids.indexOf(targetPageId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedPageId(null);
      return;
    }
    const next = ids.slice();
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDraggedPageId(null);
    await onReorderPages(next);
    toast.success('Đã cập nhật thứ tự trang');
  };

  const handleMovePage = async (pageIndex: number, delta: -1 | 1) => {
    const targetIdx = pageIndex + delta;
    if (targetIdx < 0 || targetIdx >= pages.length) return;
    const ids = pages.map((p) => p.id);
    const [moved] = ids.splice(pageIndex, 1);
    ids.splice(targetIdx, 0, moved);
    await onReorderPages(ids);
  };

  const handleCloseOcr = useCallback(() => {
    const wasRunning = ocrRunning;
    ocrCancelledRef.current = true;
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    void terminateLiveTextWorker();
    setOcrRunning(false);
    setOcrOpen(false);
    if (wasRunning) {
      toast('Đã hủy trích xuất chữ');
    }
  }, [ocrRunning]);

  // Escape key closes Rename or OCR modal cleanly (even while OCR is running)
  useEffect(() => {
    if (!renameOpen && !ocrOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (ocrOpen) {
        handleCloseOcr();
      } else if (renameOpen) {
        setRenameOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [renameOpen, ocrOpen, handleCloseOcr]);

  const handleRunOcr = useCallback(
    async (modeOverride?: 'local' | 'ai', forceFresh = false) => {
      if (!pages.length) return;
      const activeMode = modeOverride ?? ocrMode;
      ocrAbortRef.current?.abort();
      const controller = new AbortController();
      ocrAbortRef.current = controller;
      ocrCancelledRef.current = false;
      setOcrOpen(true);

      if (activeMode === 'ai' && !hasScannerGeminiOcrKey()) {
        setOcrRunning(false);
        setOcrText('');
        return;
      }

      setOcrRunning(true);
      setOcrText('');
      setOcrStep({ current: 1, total: pages.length });

      const pageOcrMap: Record<string, string> = {};
      const pageOcrLinesMap: Record<string, ScanOcrLine[]> = {};
      const blocks: string[] = [];

      try {
        for (let i = 0; i < pages.length; i += 1) {
          if (ocrCancelledRef.current || controller.signal.aborted) return;
          const p = pages[i];
          setOcrStep({ current: i + 1, total: pages.length });

          if (!forceFresh && activeMode === 'local' && p.ocrText && p.ocrText.trim()) {
            pageOcrMap[p.id] = p.ocrText.trim();
            if (p.ocrLines?.length) { pageOcrLinesMap[p.id] = p.ocrLines; }
            blocks.push(`--- Trang ${i + 1} ---\n${p.ocrText.trim()}`);
            continue;
          }

          if (activeMode === 'ai') {
            const aiRes = await extractScannerPageWithGeminiVision(p.processedBlob, {
              signal: controller.signal,
            });
            if (ocrCancelledRef.current || controller.signal.aborted) return;
            const text = aiRes.text.trim();
            pageOcrMap[p.id] = text;
            if (text) {
              blocks.push(`--- Trang ${i + 1} ---\n${text}`);
            }
          } else {
            const url = URL.createObjectURL(p.processedBlob);
            try {
              const res = await recognizeImageLiveText(p.id, url);
              if (ocrCancelledRef.current || controller.signal.aborted) return;
              const text = (res?.fullText || '').trim();
              pageOcrMap[p.id] = text;
              if (res?.lines?.length) {
                pageOcrLinesMap[p.id] = res.lines
                  .filter((line) => line.text && line.text.trim().length > 0)
                  .map((line) => ({
                    text: line.text.trim(),
                    bbox: {
                      x0: Math.max(0, Math.min(1, line.bbox.x0)),
                      y0: Math.max(0, Math.min(1, line.bbox.y0)),
                      x1: Math.max(0, Math.min(1, line.bbox.x1)),
                      y1: Math.max(0, Math.min(1, line.bbox.y1)),
                    },
                  }));
              }
              if (text) {
                blocks.push(`--- Trang ${i + 1} ---\n${text}`);
              }
            } finally {
              URL.revokeObjectURL(url);
            }
          }
        }

        if (ocrCancelledRef.current || controller.signal.aborted) return;
        const combined = blocks.join('\n\n');
        setOcrText(combined);
        await onUpdateOcr(
          pageOcrMap,
          Object.keys(pageOcrLinesMap).length > 0 ? pageOcrLinesMap : undefined
        );
        if (!combined && !ocrCancelledRef.current) {
          toast('Không phát hiện văn bản rõ ràng trong tài liệu');
        }
      } catch (err) {
        if (!ocrCancelledRef.current && !controller.signal.aborted) {
          toast.error(err instanceof Error ? err.message : 'Không thể trích xuất chữ');
        }
      } finally {
        if (ocrAbortRef.current === controller) {
          ocrAbortRef.current = null;
        }
        if (!ocrCancelledRef.current) {
          setOcrRunning(false);
        }
      }
    },
    [ocrMode, pages, onUpdateOcr]
  );

  const handleCopyOcr = async () => {
    if (!ocrText.trim()) return;
    try {
      await navigator.clipboard.writeText(ocrText);
      toast.success('Đã sao chép văn bản');
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép');
    }
  };

  const handleCreateNoteFromOcr = async () => {
    if (!ocrText.trim()) return;
    try {
      const escaped = ocrText
        .replace(/[&<>"']/g, (ch) =>
          ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch
        )
        .replace(/\n/g, '<br/>');
      const noteStore = useNoteStore.getState();
      const ocrTitle = `OCR: ${doc.title}`;
      const created = await noteStore.createNote('note', `<p>${escaped}</p>`, ocrTitle);
      await noteStore.updateNote(created.id, { title: ocrTitle });
      noteStore.openNote(created.id, 'text');
      toast.success('Đã tạo ghi chú từ văn bản trích xuất');
      setOcrOpen(false);
    } catch {
      toast.error('Không thể tạo ghi chú');
    }
  };

  const handleRotateQuick = async (page: ScannedPage) => {
    if (rotatingPageId) return;
    setRotatingPageId(page.id);
    try {
      await onQuickRotatePage(page);
    } finally {
      setRotatingPageId(null);
    }
  };

  const activePage = pages[Math.max(0, Math.min(pages.length - 1, currentPageIndex - 1))] || pages[0];

  return (
    <div className="w-full pb-28 page-glide-enter">
      {/* Sticky Top Header */}
      <div className="sticky top-0 z-20 -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 py-3 bg-[#f5f5f7] dark:bg-[#000000] border-b border-black/[0.06] dark:border-white/10">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="h-9 px-3 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/10 text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1 hover:bg-[#e8e8ed] dark:hover:bg-[#2c2c2e] transition-colors duration-150 cursor-pointer shrink-0"
            >
              <SFChevronLeft size={14} />
              <span>Thư viện</span>
            </button>

            <div className="min-w-0">
              <button
                type="button"
                onClick={() => setRenameOpen(true)}
                className="text-left group flex items-center gap-1.5 max-w-full cursor-pointer"
                title="Nhấp để đổi tên"
              >
                <h1 className="text-[17px] sm:text-[19px] font-bold tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7] truncate group-hover:text-[#0071e3] dark:group-hover:text-[#2997ff] transition-colors duration-150">
                  {doc.title}
                </h1>
                <SFPencil size={13} className="text-[#86868b] shrink-0" />
              </button>
              <div className="flex items-center gap-2 text-[12px] text-[#6e6e73] dark:text-[#98989f] tabular-nums">
                <span>
                  {pages.length} trang · {formatBytesCompact(doc.totalSizeBytes)}
                </span>
                {pages.length > 0 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#1d1d1f] dark:bg-[#2c2c2e] text-white text-[11px] font-bold tabular-nums">
                    Trang {currentPageIndex}/{pages.length}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Zoom Controls + Add Page */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/10 p-0.5">
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.max(50, z - 25))}
                disabled={zoomPct <= 50}
                className="w-8 h-8 rounded-full text-[15px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                aria-label="Thu nhỏ"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => setZoomPct(100)}
                className="px-2 h-8 text-[12px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0071e3] dark:hover:text-[#2997ff] cursor-pointer"
                title="Đặt lại 100%"
                aria-label="Đặt lại 100%"
              >
                {zoomPct}%
              </button>
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.min(300, z + 25))}
                disabled={zoomPct >= 300}
                className="w-8 h-8 rounded-full text-[15px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                aria-label="Phóng to"
              >
                +
              </button>
            </div>

            <button
              type="button"
              onClick={onAddPages}
              className="h-9 px-3.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13px] font-semibold flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <SFPlus size={14} />
              <span className="hidden sm:inline">Thêm trang</span>
            </button>
          </div>
        </div>
      </div>

      {/* Continuous Vertical Document Viewer */}
      <div className={cn('mt-6 space-y-5', zoomPct > 100 ? 'w-full' : 'max-w-4xl mx-auto')}>
        {loadingPages && pages.length === 0 ? (
          <div className="py-16 text-center text-[14px] text-[#6e6e73] dark:text-[#98989f]">
            Đang tải các trang tài liệu...
          </div>
        ) : (
          pages.map((page, idx) => (
            <div
              key={page.id}
              ref={(el) => {
                pageRefs.current[page.id] = el;
              }}
              data-page-number={idx + 1}
              draggable
              onDragStart={() => setDraggedPageId(page.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => void handleDropReorder(page.id)}
              className={cn(
                'rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/10 overflow-hidden shadow-sm transition-opacity duration-150',
                draggedPageId === page.id && 'opacity-50'
              )}
            >
              {/* Per-page Header Controls */}
              <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-black/[0.05] dark:border-white/10 bg-[#fafafa] dark:bg-[#242426]">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center min-w-[26px] h-6 px-2 rounded-full bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#2997ff] text-[12px] font-bold tabular-nums">
                    Trang {idx + 1}
                  </span>
                  <span className="text-[11.5px] text-[#86868b] tabular-nums hidden sm:inline">
                    {page.width} × {page.height}px
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  {pages.length > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void handleMovePage(idx, -1)}
                        className="h-7 px-2 rounded-lg text-[12px] font-semibold text-[#6e6e73] dark:text-[#98989f] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                        title="Di chuyển lên"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => void handleMovePage(idx, 1)}
                        className="h-7 px-2 rounded-lg text-[12px] font-semibold text-[#6e6e73] dark:text-[#98989f] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                        title="Di chuyển xuống"
                      >
                        ↓
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onEditPage(page)}
                    className="h-7 px-2.5 rounded-lg text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-1 cursor-pointer"
                  >
                    <SFCrop size={12} />
                    <span>Sửa</span>
                  </button>
                  <button
                    type="button"
                    disabled={rotatingPageId === page.id}
                    onClick={() => void handleRotateQuick(page)}
                    className="h-7 px-2.5 rounded-lg text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    title="Xoay 90°"
                  >
                    <SFRotateRight size={12} />
                    <span className="hidden sm:inline">Xoay</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDeletePageId(page.id)}
                    className="h-7 px-2 rounded-lg text-[12px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 active:scale-95 flex items-center transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
                    title="Xóa trang"
                    aria-label={`Xóa trang ${idx + 1}`}
                  >
                    <SFTrash size={12} />
                  </button>
                </div>
              </div>

              {/* Page Image Surface */}
              <div
                className={cn(
                  'p-3 sm:p-5 bg-[#ececef] dark:bg-[#111113] overflow-auto',
                  zoomPct > 100 && 'max-h-[82vh]'
                )}
              >
                <div
                  style={{
                    width: zoomPct > 100 ? `${Math.round((820 * zoomPct) / 100)}px` : `${zoomPct}%`,
                    minWidth: zoomPct > 100 ? `${Math.round((820 * zoomPct) / 100)}px` : undefined,
                  }}
                  className="mx-auto transition-[width] duration-150"
                >
                  <LazyBlobImage
                    blob={page.processedBlob}
                    alt={`${doc.title} trang ${idx + 1}`}
                    className="w-full h-auto rounded-[8px] shadow-md bg-white dark:bg-white block mx-auto"
                  />
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Sticky Bottom Action Bar (optically centered in main content pane) */}
      <div className="fixed bottom-4 left-1/2 md:left-[calc(50%+var(--sidebar-width,228px)/2)] -translate-x-1/2 z-30 max-w-[95vw]">
        <div className="flex items-center gap-1 sm:gap-1.5 px-2.5 py-2 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.12] shadow-2xl apple-modal-enter">
          <button
            type="button"
            onClick={onAddPages}
            className="h-9 px-3 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 transition-colors duration-150 cursor-pointer whitespace-nowrap"
          >
            <SFPlus size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
            <span>Thêm trang</span>
          </button>

          <button
            type="button"
            disabled={!activePage}
            onClick={() => activePage && onEditPage(activePage)}
            className="h-9 px-3 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 disabled:opacity-40 transition-colors duration-150 cursor-pointer whitespace-nowrap"
          >
            <SFCrop size={14} />
            <span>Chỉnh sửa</span>
          </button>

          <button
            type="button"
            onClick={onOpenShare}
            className="h-9 px-3.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors duration-150 cursor-pointer whitespace-nowrap"
          >
            <SFSquareAndArrowUp size={14} />
            <span>Chia sẻ</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRunOcr()}
            className="h-9 px-3 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 transition-colors duration-150 cursor-pointer whitespace-nowrap"
          >
            <SFTextViewfinder size={14} className="text-emerald-600 dark:text-emerald-400" />
            <span>Trích xuất chữ</span>
          </button>

          <button
            type="button"
            onClick={() => setRenameOpen(true)}
            className="h-9 px-3 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 transition-colors duration-150 cursor-pointer whitespace-nowrap"
          >
            <SFPencil size={13} />
            <span>Đổi tên</span>
          </button>
        </div>
      </div>

      {/* Smart Rename Modal */}
      {shouldRenderRename &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Đổi tên tài liệu"
            className="fixed inset-0 z-modal flex items-center justify-center p-4"
          >
            <div
              onClick={() => setRenameOpen(false)}
              className={cn(
                'fixed inset-0 bg-black/50 will-change-[opacity]',
                isRenameExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter'
              )}
            />
            <form
              onSubmit={handleSaveRename}
              className={cn(
                'relative z-10 w-full max-w-[460px] rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/10 shadow-2xl p-6 space-y-4 will-change-[transform,opacity]',
                isRenameExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter'
              )}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Đổi tên tài liệu
                </h2>
                <CloseButton onClick={() => setRenameOpen(false)} size="sm" label="Đóng" />
              </div>

              <div className="space-y-2.5">
                <input
                  ref={renameInputRef}
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  placeholder="Tên NCC - Loại chứng từ"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/10 text-[14px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] outline-none focus:ring-2 focus:ring-[#0071e3]/40 focus:border-[#0071e3]"
                />

                {/* PO Supplier Quick-Pick Autocomplete */}
                {supplierSuggestions.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#86868b]">
                      Gợi ý nhà cung cấp từ PO
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {supplierSuggestions.map((supplier) => (
                        <button
                          key={supplier}
                          type="button"
                          onClick={() => applySupplierSuggestion(supplier)}
                          className="h-7 px-2.5 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] transition-colors duration-150 cursor-pointer truncate max-w-[200px]"
                        >
                          {supplier}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 1-tap Smart Chips (single-suffix toggle/swapper) */}
                <div className="flex flex-wrap gap-1.5">
                  {SMART_RENAME_CHIPS.map((chip) => {
                    const isActive = activeRenameChip === chip;
                    return (
                      <button
                        key={chip}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => applyRenameChip(chip)}
                        className={cn(
                          'h-7 px-3 rounded-full text-[12px] font-semibold transition-colors duration-150 cursor-pointer flex items-center gap-1',
                          isActive
                            ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                            : 'bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/18'
                        )}
                      >
                        {isActive ? <SFCheckmark size={10} /> : <span>+</span>}
                        <span>{chip}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Real-time Duplicate Detection */}
                {isDuplicateName && (
                  <div className="p-3 rounded-[12px] bg-amber-500/12 border border-amber-500/25 text-[12.5px] text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
                    <span>Tên này đã tồn tại trong thư viện.</span>
                    <button
                      type="button"
                      onClick={() => setRenameValue(suggestedName)}
                      className="shrink-0 font-bold text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer"
                    >
                      Dùng tên &quot;{suggestedName}&quot;
                    </button>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRenameOpen(false)}
                  className="h-9 px-4 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <SFCheckmark size={13} />
                  <span>Lưu tên</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* OCR Extraction Modal */}
      {shouldRenderOcr &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Trích xuất chữ OCR"
            className="fixed inset-0 z-modal flex items-center justify-center p-4"
          >
            <div
              onClick={handleCloseOcr}
              className={cn(
                'fixed inset-0 bg-black/50 will-change-[opacity]',
                isOcrExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter'
              )}
            />
            <div
              className={cn(
                'relative z-10 w-full max-w-[600px] max-h-[85vh] flex flex-col rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/10 shadow-2xl overflow-hidden will-change-[transform,opacity]',
                isOcrExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter'
              )}
            >
              <div className="px-6 py-4 border-b border-black/[0.06] dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
                    Trích xuất chữ
                  </h2>
                  <CloseButton onClick={handleCloseOcr} size="sm" label="Đóng" />
                </div>
                <SegmentedNavigation
                  label="Chế độ trích xuất chữ"
                  activeId={ocrMode}
                  onChange={(nextMode) => {
                    const typed = nextMode as 'local' | 'ai';
                    setOcrMode(typed);
                    void handleRunOcr(typed, typed === 'ai');
                  }}
                  items={[
                    { id: 'local', label: 'OCR cục bộ', icon: <SFTextViewfinder size={14} /> },
                    { id: 'ai', label: 'Trích xuất AI', icon: <SFSparkles size={14} /> },
                  ]}
                />
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-3">
                {ocrMode === 'ai' && !hasGeminiKey ? (
                  <div className="p-4 rounded-[14px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/10 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] space-y-2">
                    <p className="font-semibold">Chưa cấu hình Gemini API Key</p>
                    <p className="text-[#6e6e73] dark:text-[#98989f] leading-relaxed">
                      Thêm Gemini API Key trong Cài đặt để dùng trích xuất AI giữ cấu trúc bảng và chữ viết tay.
                    </p>
                  </div>
                ) : ocrRunning ? (
                  <div className="py-10 max-w-sm mx-auto flex flex-col items-center gap-4 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center animate-pulse">
                      <SFTextViewfinder size={24} />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[14.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
                        Đang nhận diện trang {ocrStep.current}/{Math.max(1, ocrStep.total)}...
                      </p>
                      <p className="text-[12.5px] text-[#6e6e73] dark:text-[#98989f]">
                        {ocrMode === 'ai'
                          ? 'Đang trích xuất bằng Gemini Vision giữ cấu trúc bảng và chữ viết tay'
                          : 'Xử lý OCR trực tiếp trên thiết bị'}
                      </p>
                    </div>
                    <div className="w-full h-2 rounded-full bg-black/[0.07] dark:bg-white/[0.1] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0071e3] dark:bg-[#0a84ff] transition-[width] duration-300 ease-spring"
                        style={{
                          width: `${Math.min(100, Math.max(12, Math.round((ocrStep.current / Math.max(1, ocrStep.total)) * 100)))}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <textarea
                    value={ocrText}
                    onChange={(e) => setOcrText(e.target.value)}
                    rows={12}
                    placeholder="Chưa có văn bản được nhận diện..."
                    className="w-full p-3.5 rounded-[14px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/10 text-[13.5px] leading-relaxed text-[#1d1d1f] dark:text-[#f5f5f7] outline-none focus:ring-2 focus:ring-[#0071e3]/40 resize-none"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-black/[0.06] dark:border-white/10">
                {ocrRunning ? (
                  <button
                    type="button"
                    onClick={handleCloseOcr}
                    className="h-9 px-4 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95 text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
                  >
                    Hủy
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!ocrText.trim()}
                      onClick={() => void handleCopyOcr()}
                      className="h-9 px-4 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95 disabled:opacity-45 text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 transition-[background-color,transform,opacity] duration-hover ease-spring cursor-pointer"
                    >
                      <SFSquareOnSquare size={14} />
                      <span>Sao chép</span>
                    </button>
                    <button
                      type="button"
                      disabled={!ocrText.trim()}
                      onClick={() => void handleCreateNoteFromOcr()}
                      className="h-9 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] active:scale-95 disabled:opacity-45 text-white text-[13px] font-semibold flex items-center gap-1.5 transition-[background-color,transform,opacity] duration-hover ease-spring cursor-pointer"
                    >
                      <SFSquareAndPencil size={14} />
                      <span>Tạo ghi chú</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Page Confirmation */}
      <ConfirmDeleteDialog
        isOpen={Boolean(pendingDeletePageId)}
        onClose={() => !deletingPage && setPendingDeletePageId(null)}
        onConfirm={async () => {
          if (!pendingDeletePageId || deletingPage) return;
          setDeletingPage(true);
          try {
            await onDeletePage(pendingDeletePageId);
            setPendingDeletePageId(null);
          } finally {
            setDeletingPage(false);
          }
        }}
        title="Xóa trang này?"
        description="Trang đã quét sẽ bị xóa khỏi tài liệu hiện tại và không thể hoàn tác."
        isLoading={deletingPage}
      />
    </div>
  );
};

export async function rotateScannedPageClockwise(page: ScannedPage) {
  const nextRotation = (((page.rotation || 0) + 90) % 360) as ScanRotation;
  const [rotatedFull, rotatedThumb] = await Promise.all([
    rotateImageBlobClockwise(page.processedBlob, 90, 0.9),
    rotateImageBlobClockwise(page.thumbBlob, 90, 0.75),
  ]);
  return {
    rotation: nextRotation,
    processedBlob: rotatedFull.blob,
    thumbBlob: rotatedThumb.blob,
    width: rotatedFull.width,
    height: rotatedFull.height,
  };
}
