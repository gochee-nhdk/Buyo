import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  SFCheckmark,
  SFDocumentViewfinder,
  SFListBullet,
  SFMagnifyingglass,
  SFPencil,
  SFPhotoOnRectangle,
  SFPlus,
  SFSquareAndArrowUp,
  SFSquareGrid2x2,
  SFTrash,
} from 'sf-symbols-lib';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { cn } from '@/lib/utils';
import {
  DEFAULT_SCAN_ADJUSTMENTS,
  FULL_FRAME_QUAD,
  SCAN_LIBRARY_TAGS,
  formatBytesCompact,
  type ScannedDocument,
  type ScannedPage,
} from '@/types/scanner';
import { useScannerStore } from '@/stores/scanner-store';
import type { NewScannedPageInput } from '@/services/scannerStorageService';
import { detectQuadFromBlob } from '@/services/scanner/edgeDetector';
import { processScanPage } from '@/services/scanner/imageProcessor';
import { renderPdfFileToImageBlobs } from '@/services/scanner/pdfExporter';
import { BlobImage } from './useBlobUrl';
import { ScannerCameraModal } from './ScannerCameraModal';
import {
  ScanPageEditorModal,
  type ScanPageEditorSavePayload,
} from './ScanPageEditorModal';
import {
  ScanDocumentDetailView,
  rotateScannedPageClockwise,
} from './ScanDocumentDetailView';
import { ScanShareModal } from './ScanShareModal';

export interface ScannerPageProps {
  isActive?: boolean;
  routeSearch?: string;
}

const normalizeVi = (val: string): string =>
  val
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

function formatRelativeDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export const ScannerPage: React.FC<ScannerPageProps> = ({ isActive = true, routeSearch = '' }) => {
  const documents = useScannerStore((s) => s.documents);
  const pagesByDocId = useScannerStore((s) => s.pagesByDocId);
  const loading = useScannerStore((s) => s.loading);
  const loadingDocId = useScannerStore((s) => s.loadingDocId);
  const activeDocId = useScannerStore((s) => s.activeDocId);
  const loadDocuments = useScannerStore((s) => s.loadDocuments);
  const loadPagesForDoc = useScannerStore((s) => s.loadPagesForDoc);
  const setActiveDocId = useScannerStore((s) => s.setActiveDocId);
  const createDocument = useScannerStore((s) => s.createDocument);
  const appendPages = useScannerStore((s) => s.appendPages);
  const updatePage = useScannerStore((s) => s.updatePage);
  const bulkUpdatePages = useScannerStore((s) => s.bulkUpdatePages);
  const reorderPages = useScannerStore((s) => s.reorderPages);
  const deletePage = useScannerStore((s) => s.deletePage);
  const renameDocument = useScannerStore((s) => s.renameDocument);
  const updateDocumentOcr = useScannerStore((s) => s.updateDocumentOcr);
  const deleteDocuments = useScannerStore((s) => s.deleteDocuments);
  const mergeDocuments = useScannerStore((s) => s.mergeDocuments);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string>('Tất cả');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [importing, setImporting] = useState(false);

  // Modals
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraTargetDocId, setCameraTargetDocId] = useState<string | null>(null);
  const [editingPage, setEditingPage] = useState<ScannedPage | null>(null);
  const [shareDocId, setShareDocId] = useState<string | null>(null);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);

  // Initial load + cross-tab refresh listener
  useEffect(() => {
    void loadDocuments();
    const onRefresh = () => {
      void loadDocuments(true);
    };
    window.addEventListener('fm:workspace-refresh', onRefresh);
    return () => window.removeEventListener('fm:workspace-refresh', onRefresh);
  }, [loadDocuments]);

  // Deep-link support from Spotlight (?doc=<id>)
  useEffect(() => {
    if (!routeSearch) return;
    const params = new URLSearchParams(routeSearch);
    const docParam = params.get('doc');
    if (docParam) {
      setActiveDocId(docParam);
      void loadPagesForDoc(docParam);
    }
  }, [routeSearch, setActiveDocId, loadPagesForDoc]);

  // Lazy-load pages whenever activeDocId or shareDocId changes
  useEffect(() => {
    if (activeDocId) {
      void loadPagesForDoc(activeDocId);
    }
  }, [activeDocId, loadPagesForDoc]);

  useEffect(() => {
    if (shareDocId) {
      void loadPagesForDoc(shareDocId);
    }
  }, [shareDocId, loadPagesForDoc]);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) || null,
    [documents, activeDocId]
  );
  const activePages = activeDoc ? pagesByDocId[activeDoc.id] || [] : [];

  const shareDoc = useMemo(
    () => documents.find((d) => d.id === shareDocId) || null,
    [documents, shareDocId]
  );
  const sharePages = shareDoc ? pagesByDocId[shareDoc.id] || [] : [];

  const filteredDocs = useMemo(() => {
    const q = normalizeVi(searchQuery);
    return documents.filter((doc) => {
      if (activeTag !== 'Tất cả') {
        if (activeTag === 'Khác') {
          const known = new Set(['HĐMB', 'ĐNTT', 'Báo giá', 'Hóa đơn']);
          if (doc.tags.some((t) => known.has(t))) return false;
        } else if (!doc.tags.includes(activeTag)) {
          return false;
        }
      }
      if (!q) return true;
      const haystack = normalizeVi(`${doc.title} ${doc.tags.join(' ')} ${doc.ocrSummary || ''}`);
      return haystack.includes(q);
    });
  }, [documents, activeTag, searchQuery]);

  // Convert imported images / PDF files into processed ScannedPages
  const handleImportFiles = useCallback(
    async (files: File[], targetDocId: string | null = null) => {
      if (!files.length || importing) return;
      setImporting(true);
      const toastId = toast.loading('Đang xử lý tệp nhập vào Quét tài liệu...');
      try {
        const inputs: NewScannedPageInput[] = [];
        let firstBaseTitle = '';

        for (const file of files) {
          if (!firstBaseTitle) {
            firstBaseTitle = file.name.replace(/\.[^.]+$/, '').trim();
          }

          if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
            const pdfImages = await renderPdfFileToImageBlobs(file, 50);
            for (const item of pdfImages) {
              const processed = await processScanPage(item.blob, {
                quad: FULL_FRAME_QUAD,
                filter: 'original',
                rotation: 0,
                adjustments: DEFAULT_SCAN_ADJUSTMENTS,
                resolution: 'large',
                jpegQuality: 0.9,
              });
              inputs.push({
                originalBlob: item.blob,
                processedBlob: processed.processedBlob,
                thumbBlob: processed.thumbBlob,
                quad: FULL_FRAME_QUAD,
                filter: 'original',
                rotation: 0,
                adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
                width: processed.width,
                height: processed.height,
              });
            }
          } else if (file.type.startsWith('image/')) {
            const detected = await detectQuadFromBlob(file);
            const quad = detected.detected ? detected.quad : FULL_FRAME_QUAD;
            const processed = await processScanPage(file, {
              quad,
              filter: 'magic_color',
              rotation: 0,
              adjustments: DEFAULT_SCAN_ADJUSTMENTS,
              resolution: 'large',
              jpegQuality: 0.9,
            });
            inputs.push({
              originalBlob: file,
              processedBlob: processed.processedBlob,
              thumbBlob: processed.thumbBlob,
              quad,
              filter: 'magic_color',
              rotation: 0,
              adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
              width: processed.width,
              height: processed.height,
            });
          }
        }

        if (!inputs.length) {
          toast.error('Không tìm thấy tệp ảnh hoặc PDF hợp lệ', { id: toastId });
          return;
        }

        if (targetDocId) {
          await appendPages(targetDocId, inputs);
          toast.success(`Đã thêm ${inputs.length} trang vào tài liệu`, { id: toastId });
        } else {
          const created = await createDocument({
            title: firstBaseTitle || undefined,
            pages: inputs,
          });
          setActiveDocId(created.doc.id);
          toast.success(`Đã tạo tài liệu ${inputs.length} trang`, { id: toastId });
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không thể nhập tệp', { id: toastId });
      } finally {
        setImporting(false);
      }
    },
    [importing, appendPages, createDocument, setActiveDocId]
  );

  // Global Ctrl+V clipboard paste when ScannerPage is active
  useEffect(() => {
    if (!isActive || cameraOpen || Boolean(editingPage) || Boolean(shareDocId)) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && (f.type.startsWith('image/') || f.type === 'application/pdf')) {
            pastedFiles.push(f);
          }
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        void handleImportFiles(pastedFiles, activeDocId);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isActive, cameraOpen, editingPage, shareDocId, activeDocId, handleImportFiles]);

  const handleCameraComplete = async (
    pages: NewScannedPageInput[],
    openEditorAfter = false
  ) => {
    try {
      if (cameraTargetDocId) {
        const res = await appendPages(cameraTargetDocId, pages);
        toast.success(`Đã thêm ${pages.length} trang mới`);
        if (openEditorAfter && res.pages.length > 0) {
          setEditingPage(res.pages[res.pages.length - 1]);
        }
      } else {
        const res = await createDocument({ pages });
        setActiveDocId(res.doc.id);
        toast.success(`Đã lưu tài liệu ${res.doc.pageCount} trang`);
        if (openEditorAfter && res.pages.length > 0) {
          setEditingPage(res.pages[0]);
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu tài liệu quét');
    } finally {
      setCameraTargetDocId(null);
    }
  };

  const handleSavePageEdit = async (payload: ScanPageEditorSavePayload) => {
    if (!editingPage) return;
    const docId = editingPage.docId;
    if (payload.applyToAllPages) {
      const allPages = pagesByDocId[docId] || (await loadPagesForDoc(docId));
      const updatedList: ScannedPage[] = [];
      for (const p of allPages) {
        if (p.id === editingPage.id) {
          updatedList.push({
            ...p,
            quad: payload.quad,
            filter: payload.filter,
            rotation: payload.rotation,
            adjustments: payload.adjustments,
            processedBlob: payload.processedBlob,
            thumbBlob: payload.thumbBlob,
            width: payload.width,
            height: payload.height,
          });
        } else {
          const reprocessed = await processScanPage(p.originalBlob, {
            quad: p.quad,
            filter: payload.filter,
            rotation: p.rotation,
            adjustments: payload.adjustments,
            resolution: 'large',
            jpegQuality: 0.9,
          });
          updatedList.push({
            ...p,
            filter: payload.filter,
            adjustments: payload.adjustments,
            processedBlob: reprocessed.processedBlob,
            thumbBlob: reprocessed.thumbBlob,
            width: reprocessed.width,
            height: reprocessed.height,
          });
        }
      }
      await bulkUpdatePages(docId, updatedList);
      toast.success(`Đã áp dụng bộ lọc cho cả ${updatedList.length} trang`);
    } else {
      await updatePage(editingPage.id, {
        quad: payload.quad,
        filter: payload.filter,
        rotation: payload.rotation,
        adjustments: payload.adjustments,
        processedBlob: payload.processedBlob,
        thumbBlob: payload.thumbBlob,
        width: payload.width,
        height: payload.height,
      });
      toast.success('Đã lưu chỉnh sửa trang');
    }
  };

  const toggleSelectDoc = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleBulkMerge = async () => {
    if (selectedDocIds.length < 2) {
      toast.error('Chọn ít nhất 2 tài liệu để gộp PDF');
      return;
    }
    try {
      const merged = await mergeDocuments(selectedDocIds);
      setSelectedDocIds([]);
      setActiveDocId(merged.doc.id);
      toast.success(`Đã gộp thành "${merged.doc.title}" (${merged.doc.pageCount} trang)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gộp tài liệu');
    }
  };

  const handleBulkDelete = async () => {
    if (!selectedDocIds.length || bulkDeleting) return;
    setBulkDeleting(true);
    try {
      await deleteDocuments(selectedDocIds);
      toast.success(`Đã xóa ${selectedDocIds.length} tài liệu`);
      setSelectedDocIds([]);
      setBulkDeleteConfirmOpen(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleBulkRename = () => {
    if (selectedDocIds.length !== 1) return;
    const targetId = selectedDocIds[0];
    setSelectedDocIds([]);
    setActiveDocId(targetId);
  };

  const handleBulkShare = () => {
    if (selectedDocIds.length === 1) {
      setShareDocId(selectedDocIds[0]);
      setSelectedDocIds([]);
    } else if (selectedDocIds.length > 1) {
      void handleBulkMerge();
    }
  };

  const isAllSelected = filteredDocs.length > 0 && selectedDocIds.length === filteredDocs.length;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFile) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) {
          void handleImportFiles(files, activeDocId);
        }
      }}
      className="relative w-full min-h-[calc(100vh-140px)]"
    >
      <input
        ref={importInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) void handleImportFiles(files, activeDocId);
        }}
      />

      {/* Full-page Drag-and-Drop Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-4 z-50 rounded-[28px] border-2 border-dashed border-[#0071e3] bg-white/95 dark:bg-[#1c1c1e]/95 flex flex-col items-center justify-center gap-3 pointer-events-none shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-[#0071e3]/12 text-[#0071e3] flex items-center justify-center">
            <SFDocumentViewfinder size={28} />
          </div>
          <p className="text-[18px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
            Thả ảnh hoặc PDF vào đây để quét ngay
          </p>
          <p className="text-[13px] text-[#6e6e73] dark:text-[#98989f]">
            Hỗ trợ chọn nhiều ảnh cùng lúc hoặc tệp PDF nhiều trang
          </p>
        </div>
      )}

      {activeDoc ? (
        <ScanDocumentDetailView
          doc={activeDoc}
          allDocs={documents}
          pages={activePages}
          loadingPages={loadingDocId === activeDoc.id}
          onBack={() => setActiveDocId(null)}
          onAddPages={() => {
            setCameraTargetDocId(activeDoc.id);
            setCameraOpen(true);
          }}
          onEditPage={(page) => setEditingPage(page)}
          onQuickRotatePage={async (page) => {
            const rotated = await rotateScannedPageClockwise(page);
            await updatePage(page.id, rotated);
            toast.success('Đã xoay trang 90°');
          }}
          onDeletePage={async (pageId) => {
            await deletePage(activeDoc.id, pageId);
            toast.success('Đã xóa trang');
          }}
          onReorderPages={async (orderedIds) => {
            await reorderPages(activeDoc.id, orderedIds);
          }}
          onRenameDocument={async (nextTitle) => {
            await renameDocument(activeDoc.id, nextTitle);
          }}
          onUpdateOcr={async (ocrMap) => {
            await updateDocumentOcr(activeDoc.id, ocrMap);
          }}
          onOpenShare={() => setShareDocId(activeDoc.id)}
        />
      ) : (
        <div className="w-full space-y-5 pb-24 page-glide-enter">
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-[24px] sm:text-[28px] font-bold tracking-[-0.03em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Quét tài liệu
              </h1>
              <p className="text-[13.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                Quét hợp đồng nhiều trang chống mờ, xuất PDF không đóng dấu mờ, lưu cục bộ 100%
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
                className="h-10 px-4 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.12] hover:bg-[#e8e8ed] dark:hover:bg-[#2c2c2e] active:scale-[0.98] text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-2 transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
              >
                <SFPhotoOnRectangle size={15} className="text-[#0071e3] dark:text-[#2997ff]" />
                <span>Nhập ảnh / PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCameraTargetDocId(null);
                  setCameraOpen(true);
                }}
                className="h-10 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] active:scale-[0.98] text-white text-[13.5px] font-semibold flex items-center gap-2 transition-[transform,background-color] duration-hover ease-spring cursor-pointer"
              >
                <SFPlus size={15} />
                <span>Quét tài liệu</span>
              </button>
            </div>
          </div>

          {/* Search, Tag Filter Pills & View Switcher */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <SFMagnifyingglass
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6e6e73] dark:text-[#a1a1a6] pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên tài liệu, thẻ, nội dung OCR..."
                className="w-full h-10 pl-10 pr-9 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.12] text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#8e8e93] outline-none focus:ring-2 focus:ring-[#0071e3]/35 focus:border-[#0071e3] transition-colors duration-hover"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-black/[0.08] dark:bg-white/[0.14] hover:bg-black/[0.14] dark:hover:bg-white/[0.22] text-[#1d1d1f] dark:text-white text-[11px] font-bold flex items-center justify-center transition-colors duration-micro cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                {SCAN_LIBRARY_TAGS.map((tag) => {
                  const active = activeTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag(tag)}
                      className={cn(
                        'h-8 px-3 rounded-full text-[12.5px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap',
                        active
                          ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                          : 'bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/10 text-[#1d1d1f] dark:text-[#d1d1d6] hover:bg-[#e8e8ed] dark:hover:bg-[#2c2c2e]'
                      )}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>

              <SegmentedNavigation
                label="Chế độ hiển thị thư viện"
                activeId={viewMode}
                onChange={(id) => setViewMode(id as 'grid' | 'list')}
                items={[
                  { id: 'list', label: 'Danh sách', icon: <SFListBullet size={14} /> },
                  { id: 'grid', label: 'Lưới', icon: <SFSquareGrid2x2 size={14} /> },
                ]}
              />
            </div>
          </div>

          {/* Empty State or Library Content */}
          {loading && documents.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/[0.06] dark:border-white/10 p-3 space-y-3"
                >
                  <div className="aspect-[3/4] rounded-[14px] bg-black/[0.05] dark:bg-white/[0.06]" />
                  <div className="h-3.5 w-3/4 rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
                  <div className="h-3 w-1/2 rounded-full bg-black/[0.04] dark:bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="rounded-[24px] bg-white dark:bg-[#1c1c1e] border border-black/[0.06] dark:border-white/10 px-6 py-16 text-center max-w-2xl mx-auto">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center mb-4">
                <SFDocumentViewfinder size={28} />
              </div>
              <h2 className="text-[18px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
                {documents.length === 0
                  ? 'Chưa có tài liệu quét nào'
                  : 'Không tìm thấy tài liệu phù hợp'}
              </h2>
              <p className="text-[13.5px] text-[#6e6e73] dark:text-[#98989f] mt-1.5 max-w-md mx-auto">
                {documents.length === 0
                  ? 'Nhấn Quét tài liệu để chụp trực tiếp bằng camera, kéo thả ảnh hoặc PDF vào trang này, hoặc nhấn Ctrl+V để dán ảnh.'
                  : 'Thử đổi từ khóa tìm kiếm hoặc chọn thẻ Tất cả.'}
              </p>
              {documents.length === 0 && (
                <div className="flex items-center justify-center gap-2.5 mt-5">
                  <button
                    type="button"
                    onClick={() => {
                      setCameraTargetDocId(null);
                      setCameraOpen(true);
                    }}
                    className="h-10 px-5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <SFPlus size={14} />
                    <span>Quét tài liệu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="h-10 px-4 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer"
                  >
                    Nhập ảnh / PDF
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {filteredDocs.map((doc) => {
                const selected = selectedDocIds.includes(doc.id);
                return (
                  <div
                    key={doc.id}
                    className={cn(
                      'group relative rounded-[20px] bg-white dark:bg-[#1c1c1e] border overflow-hidden transform-gpu hover:-translate-y-0.5 transition-[transform,border-color,box-shadow] duration-hover ease-spring',
                      selected
                        ? 'border-[#0071e3] dark:border-[#0a84ff] ring-2 ring-[#0071e3]/25 shadow-md'
                        : 'border-black/[0.07] dark:border-white/10 hover:border-black/15 dark:hover:border-white/20 hover:shadow-md'
                    )}
                  >
                    {/* Selection Checkbox */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectDoc(doc.id);
                      }}
                      aria-label={`Chọn ${doc.title}`}
                      className={cn(
                        'absolute top-2.5 left-2.5 z-10 w-6 h-6 rounded-full flex items-center justify-center transition-opacity duration-150 cursor-pointer',
                        selected
                          ? 'bg-[#0071e3] text-white opacity-100'
                          : 'bg-black/45 text-transparent border border-white/75 opacity-0 group-hover:opacity-100'
                      )}
                    >
                      <SFCheckmark size={12} />
                    </button>

                    {/* Share quick button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShareDocId(doc.id);
                      }}
                      aria-label={`Chia sẻ ${doc.title}`}
                      className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-white shadow-sm flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150 cursor-pointer"
                    >
                      <SFSquareAndArrowUp size={13} />
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveDocId(doc.id)}
                      className="w-full text-left cursor-pointer"
                    >
                      <div className="aspect-[3/4] w-full bg-[#f5f5f7] dark:bg-[#111113] overflow-hidden relative">
                        <BlobImage
                          blob={doc.coverThumbBlob}
                          alt={doc.title}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/75 text-white text-[11px] font-bold tabular-nums">
                          {doc.pageCount} trang
                        </span>
                      </div>
                      <div className="p-3.5 space-y-1.5">
                        <h3 className="text-[14px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                          {doc.title}
                        </h3>
                        <div className="flex items-center justify-between text-[11.5px] text-[#6e6e73] dark:text-[#98989f] tabular-nums">
                          <span>{formatRelativeDate(doc.updatedAt)}</span>
                          <span>{formatBytesCompact(doc.totalSizeBytes)}</span>
                        </div>
                        {doc.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {doc.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 text-[#0071e3] dark:text-[#2997ff] text-[10.5px] font-semibold"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/10 overflow-hidden divide-y divide-black/[0.06] dark:divide-white/10">
              {filteredDocs.map((doc) => {
                const selected = selectedDocIds.includes(doc.id);
                return (
                  <div
                    key={doc.id}
                    className={cn(
                      'flex items-center gap-3.5 px-4 py-3 transition-colors duration-150',
                      selected
                        ? 'bg-[#0071e3]/8 dark:bg-[#0a84ff]/12'
                        : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSelectDoc(doc.id)}
                      aria-label={`Chọn ${doc.title}`}
                      className={cn(
                        'w-5 h-5 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-colors duration-150',
                        selected
                          ? 'bg-[#0071e3] border-[#0071e3] text-white'
                          : 'border-black/25 dark:border-white/25 text-transparent'
                      )}
                    >
                      <SFCheckmark size={11} />
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveDocId(doc.id)}
                      className="flex items-center gap-3.5 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="w-11 h-14 rounded-[8px] overflow-hidden bg-[#f5f5f7] dark:bg-[#111113] shrink-0 border border-black/[0.06] dark:border-white/10">
                        <BlobImage
                          blob={doc.coverThumbBlob}
                          alt={doc.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[14.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                          {doc.title}
                        </h3>
                        <div className="flex items-center flex-wrap gap-2 text-[12px] text-[#6e6e73] dark:text-[#98989f] mt-0.5 tabular-nums">
                          <span>{doc.pageCount} trang</span>
                          <span>·</span>
                          <span>{formatBytesCompact(doc.totalSizeBytes)}</span>
                          <span>·</span>
                          <span>{formatRelativeDate(doc.updatedAt)}</span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShareDocId(doc.id)}
                      className="h-8 px-3 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <SFSquareAndArrowUp size={13} />
                      <span className="hidden sm:inline">Chia sẻ</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Multi-select Floating Bottom Bar */}
          {selectedDocIds.length > 0 && (
            <div className="fixed bottom-5 left-1/2 md:left-[calc(50%+var(--sidebar-width,228px)/2)] -translate-x-1/2 z-30 max-w-[95vw]">
              <div className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#1d1d1f] dark:bg-[#2c2c2e] text-white shadow-2xl border border-white/15 apple-modal-enter">
                <span className="px-2 text-[12.5px] font-bold tabular-nums text-[#38bdf8]">
                  Đã chọn {selectedDocIds.length}
                </span>

                <button
                  type="button"
                  onClick={() =>
                    setSelectedDocIds(isAllSelected ? [] : filteredDocs.map((d) => d.id))
                  }
                  className="h-8 px-3 rounded-full hover:bg-white/10 active:scale-95 text-[12.5px] font-semibold transition-[background-color,transform] duration-hover ease-spring cursor-pointer whitespace-nowrap"
                >
                  {isAllSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
                </button>

                <button
                  type="button"
                  disabled={selectedDocIds.length < 2}
                  onClick={() => void handleBulkMerge()}
                  className="h-8 px-3 rounded-full bg-[#0a84ff] hover:bg-[#0071e3] active:scale-95 disabled:opacity-40 text-[12.5px] font-semibold transition-[background-color,transform] duration-hover ease-spring cursor-pointer whitespace-nowrap"
                >
                  Gộp PDF
                </button>

                <button
                  type="button"
                  onClick={handleBulkShare}
                  className="h-8 px-3 rounded-full hover:bg-white/10 active:scale-95 text-[12.5px] font-semibold flex items-center gap-1 transition-[background-color,transform] duration-hover ease-spring cursor-pointer whitespace-nowrap"
                >
                  <SFSquareAndArrowUp size={13} />
                  <span>Chia sẻ</span>
                </button>

                {selectedDocIds.length === 1 && (
                  <button
                    type="button"
                    onClick={handleBulkRename}
                    className="h-8 px-3 rounded-full hover:bg-white/10 active:scale-95 text-[12.5px] font-semibold flex items-center gap-1 transition-[background-color,transform] duration-hover ease-spring cursor-pointer whitespace-nowrap"
                  >
                    <SFPencil size={12} />
                    <span>Đổi tên</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setBulkDeleteConfirmOpen(true)}
                  className="h-8 px-3 rounded-full bg-red-500/85 hover:bg-red-500 active:scale-95 text-white text-[12.5px] font-semibold flex items-center gap-1 transition-[background-color,transform] duration-hover ease-spring cursor-pointer whitespace-nowrap"
                >
                  <SFTrash size={12} />
                  <span>Xóa</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Camera Modal */}
      <ScannerCameraModal
        isOpen={cameraOpen}
        onClose={() => {
          setCameraOpen(false);
          setCameraTargetDocId(null);
        }}
        onComplete={handleCameraComplete}
      />

      {/* Page Editor Modal */}
      <ScanPageEditorModal
        isOpen={Boolean(editingPage)}
        page={editingPage}
        pageCount={editingPage ? (pagesByDocId[editingPage.docId]?.length || 1) : 1}
        onClose={() => setEditingPage(null)}
        onSave={handleSavePageEdit}
      />

      {/* Share / Export Modal */}
      <ScanShareModal
        isOpen={Boolean(shareDoc)}
        doc={shareDoc}
        pages={sharePages}
        onClose={() => setShareDocId(null)}
        onRenameTitle={async (nextTitle) => {
          if (shareDoc) await renameDocument(shareDoc.id, nextTitle);
        }}
      />

      {/* Bulk Delete Confirmation */}
      <ConfirmDeleteDialog
        isOpen={bulkDeleteConfirmOpen}
        onClose={() => !bulkDeleting && setBulkDeleteConfirmOpen(false)}
        onConfirm={handleBulkDelete}
        title={`Xóa ${selectedDocIds.length} tài liệu đã chọn?`}
        description="Các tài liệu quét đã chọn sẽ bị xóa khỏi thiết bị và không thể hoàn tác."
        isLoading={bulkDeleting}
      />
    </div>
  );
};

export default ScannerPage;
