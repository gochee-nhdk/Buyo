import React, { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  SFArrowClockwise,
  SFArrowUpDocument,
  SFBanknote,
  SFBellBadgeFill,
  SFCheckmark,
  SFCheckmarkCircleFill,
  SFChevronDown,
  SFClock,
  SFClockFill,
  SFExclamationmarkTriangle,
  SFFolder,
  SFKey,
  SFMagnifyingglass,
  SFPinFill,
  SFPlus,
  SFShippingbox,
  SFShippingboxFill,
  SFTablecells,
  SFTrash,
  SFTrayAndArrowUp,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { zIndexTokens } from '@/lib/designTokens';
import { useAppleTabSpring, motionTokens } from '@/lib/motion';
import { cn } from '@/lib/utils';
import type { POComputedStatus, POProjectFolder, PurchaseOrderRecord } from '@/types/po';
import {
  addDaysToISO,
  computePOStatus,
  formatISODateVi,
  getVietnamTodayISO,
  stripPOPrefix,
} from '@/services/poParser';
import { poService } from '@/services/poService';
import { usePOStore } from '@/stores/po-store';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { PODetailDrawer } from './PODetailDrawer';
import { POFolderBar, writeDraggedPOs, type POFolderStat } from './POFolderBar';
import { POFolderModal } from './POFolderModal';
import { POManualFormModal } from './POManualFormModal';
import { POReminderSettingsModal } from './POReminderSettingsModal';
import type { PreparedPORow } from './POTableRow';
import { POListSection, POSupplierSection, type SupplierPOGroup } from './POViewSections';
import {
  POActiveFilterStrip,
  type POAmountTier,
  type PODatePreset,
  type POSortDir,
  type POSortKey,
  type POUnreceivedCheckFilter,
} from './POActiveFilterStrip';
import {
  POColumnFilterPopover,
  type POColumnFilterCounts,
  type POColumnPopoverKey,
} from './POColumnFilterPopover';
import {
  buildPoSeriesBuckets,
  EMPTY_PO_NUMBER_FILTER,
  getPoNumericBounds,
  hasActivePoNumberFilter,
  createPoNumberMatcher,
  type PONumberFilterState,
} from './poNumberFilterUtils';

interface SelectedFolderMembership {
  countsByFolderId: Record<string, number>;
  assignedCount: number;
}

interface BulkMoveFolderControlProps {
  selectedCount: number;
  selectedFolderMembership: SelectedFolderMembership;
  folders: POProjectFolder[];
  folderStats: Record<string, POFolderStat>;
  onSelectDestination: (targetId: string) => void;
}

const BulkMoveFolderControl: React.FC<BulkMoveFolderControlProps> = ({
  selectedCount,
  selectedFolderMembership,
  folders,
  folderStats,
  onSelectDestination,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 150);
  const coords = useAnchoredPopover({
    active: shouldRender,
    anchorEl: triggerRef.current,
    popoverWidth: 260,
    preferredHeight: 300,
    align: 'end',
    gap: 6,
    margin: 12,
    onAnchorHidden: open ? () => setOpen(false) : undefined,
  });

  const close = useCallback(() => {
    setOpen(false);
    setSearch('');
  }, []);

  useEffect(() => {
    if (!open || folders.length < 5) return;
    if (typeof window !== 'undefined' && window.innerWidth < 640) return;
    const raf = requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, folders.length]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) return;
      if (triggerRef.current && target && triggerRef.current.contains(target)) return;
      close();
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open, close]);

  const filteredFolders = useMemo(() => {
    const q = search
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!q) return folders;
    return folders.filter((f) =>
      f.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .includes(q)
    );
  }, [folders, search]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="h-[36px] px-3.5 rounded-full bg-white dark:bg-[#2c2c2e] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3c] text-[#0066cc] dark:text-[#64d2ff] shadow-[0_1px_3px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_6px_rgba(0,0,0,0.3)] text-[13px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 active:scale-[0.97] transition-[transform,background-color] duration-hover cursor-pointer shrink-0"
      >
        <SFFolder size={14} className="shrink-0" />
        <span>Chuyển thư mục ({selectedCount})</span>
        <SFChevronDown
          size={11}
          className={cn('shrink-0 transition-transform duration-hover', open && 'rotate-180')}
        />
      </button>

      {shouldRender &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="menu"
            aria-label="Chọn thư mục đích cho đơn PO đã chọn"
            style={{
              position: 'fixed',
              top: coords.placement === 'bottom' ? coords.top : undefined,
              bottom: coords.placement === 'top' ? coords.bottom : undefined,
              left: coords.left,
              width: Math.min(260, coords.width),
              maxHeight: Math.min(340, coords.maxHeight),
              zIndex: zIndexTokens.dropdown,
              transformOrigin: `${coords.originX} ${coords.originY}`,
            }}
            className={cn(
              'w-[260px] max-w-[calc(100vw-2rem)] rounded-[18px] bg-white dark:bg-[#1c1c1e] shadow-[0_18px_48px_rgba(0,0,0,0.14)] dark:shadow-[0_22px_56px_rgba(0,0,0,0.65)] p-1.5 flex flex-col overflow-hidden select-none',
              isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter pointer-events-auto'
            )}
          >
            {folders.length >= 5 && (
              <div className="p-1 pb-1.5">
                <div className="relative">
                  <SFMagnifyingglass
                    size={12.5}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6e6e73] dark:text-[#98989f] pointer-events-none"
                  />
                  <input
                    ref={searchRef}
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm thư mục..."
                    aria-label="Tìm thư mục đích"
                    className="w-full h-8 pl-7.5 pr-2.5 rounded-[10px] bg-[#f2f2f7] dark:bg-[#2c2c2e] focus:bg-[#e8f0fe]/60 dark:focus:bg-[#2c2c2e] apple-input-focus text-[16px] sm:text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] dark:placeholder:text-[#98989f]"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain apple-thin-scrollbar space-y-0.5">
              {filteredFolders.length === 0 ? (
                <div className="py-4 text-center text-[12px] text-[#6e6e73] dark:text-[#98989f]">
                  Không có thư mục phù hợp
                </div>
              ) : (
                filteredFolders.map((folder) => {
                  const count = folderStats[folder.id]?.total ?? 0;
                  const inFolderCount = selectedFolderMembership.countsByFolderId[folder.id] ?? 0;
                  const isAllInFolder = selectedCount > 0 && inFolderCount === selectedCount;
                  const isPartialInFolder = inFolderCount > 0 && inFolderCount < selectedCount;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      role="menuitem"
                      disabled={isAllInFolder}
                      aria-disabled={isAllInFolder}
                      onClick={() => {
                        if (isAllInFolder) return;
                        close();
                        onSelectDestination(folder.id);
                      }}
                      className={cn(
                        'w-full px-2.5 py-2 rounded-[11px] text-[13px] font-medium flex items-center gap-2.5 transition-colors duration-micro text-left',
                        isAllInFolder
                          ? 'bg-[#0071e3]/8 dark:bg-[#0a84ff]/14 text-[#0066cc] dark:text-[#64d2ff] cursor-default'
                          : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.09] cursor-pointer'
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: folder.color || '#0071e3' }}
                      />
                      <span className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="truncate">{folder.name}</span>
                        {folder.pinned && (
                          <SFPinFill size={9.5} className="text-[#f59e0b] shrink-0" />
                        )}
                      </span>
                      {isAllInFolder ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0066cc] dark:text-[#64d2ff] shrink-0 whitespace-nowrap">
                          <SFCheckmark size={11} />
                          <span>Đã ở đây</span>
                        </span>
                      ) : isPartialInFolder ? (
                        <span className="min-w-[28px] h-[19px] px-1.5 inline-flex items-center justify-center rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0066cc] dark:text-[#64d2ff] text-[11px] font-semibold tabular-nums shrink-0">
                          {inFolderCount}/{selectedCount}
                        </span>
                      ) : (
                        <span className="min-w-[19px] h-[19px] px-1.5 inline-flex items-center justify-center rounded-full bg-black/[0.055] dark:bg-white/[0.09] text-[#555558] dark:text-[#c7c7cc] text-[11px] font-semibold tabular-nums shrink-0">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="my-1.5 h-px bg-black/[0.045] dark:bg-white/[0.06] mx-1.5" />

            {(() => {
              const hasAssigned = selectedFolderMembership.assignedCount > 0;
              return (
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasAssigned}
                  aria-disabled={!hasAssigned}
                  onClick={() => {
                    if (!hasAssigned) return;
                    close();
                    onSelectDestination('__none__');
                  }}
                  className={cn(
                    'w-full px-2.5 py-2 rounded-[11px] text-[13px] font-medium flex items-center gap-2.5 transition-colors duration-micro text-left',
                    hasAssigned
                      ? 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#ff3b30] dark:hover:text-[#ff453a] hover:bg-[#ff3b30]/10 dark:hover:bg-[#ff453a]/16 cursor-pointer'
                      : 'text-[#86868b] dark:text-[#636366] opacity-65 cursor-default'
                  )}
                >
                  <span className="relative inline-flex items-center justify-center w-4 h-4 shrink-0">
                    <SFFolder size={13.5} />
                  </span>
                  <span className="truncate">
                    {hasAssigned ? 'Bỏ khỏi thư mục' : 'Chưa thuộc thư mục nào'}
                  </span>
                </button>
              );
            })()}
          </div>,
          document.body
        )}
    </>
  );
};

type POFilterTab =
  | 'all'
  | 'action_needed'
  | 'due_today'
  | 'overdue'
  | 'upcoming'
  | 'needs_review'
  | 'received';

type POViewMode = 'list' | 'supplier';

const FILTER_TABS: Array<{ id: POFilterTab; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'action_needed', label: 'Cần xử lý' },
  { id: 'due_today', label: 'Hôm nay' },
  { id: 'overdue', label: 'Quá hạn' },
  { id: 'upcoming', label: 'Chờ giao' },
  { id: 'needs_review', label: 'Cần kiểm tra' },
  { id: 'received', label: 'Đã về' },
];

const PO_TAB_COLOR_THEME: Record<
  POFilterTab,
  { badge: string; badgeActive?: string }
> = {
  all: {
    badge: 'bg-black/[0.08] dark:bg-white/[0.12] text-[#3a3a3f] dark:text-[#e5e5ea]',
    badgeActive: 'bg-[#0066cc]/12 dark:bg-white/[0.18] text-[#0055b3] dark:text-white',
  },
  action_needed: {
    badge: 'bg-[#10b981]/16 dark:bg-[#10b981]/24 text-[#065f46] dark:text-[#6ee7b7]',
  },
  due_today: {
    badge: 'bg-[#f59e0b]/18 dark:bg-[#f59e0b]/24 text-[#92400e] dark:text-[#fcd34d]',
  },
  overdue: {
    badge: 'bg-[#ff3b30]/15 dark:bg-[#ff453a]/24 text-[#c40014] dark:text-[#ff8a80]',
  },
  upcoming: {
    badge: 'bg-[#0071e3]/15 dark:bg-[#0a84ff]/24 text-[#0055b3] dark:text-[#7dd3fc]',
  },
  needs_review: {
    badge: 'bg-[#5856d6]/15 dark:bg-[#5e5ce6]/26 text-[#4338ca] dark:text-[#c4b5fd]',
  },
  received: {
    badge: 'bg-black/[0.08] dark:bg-white/[0.12] text-[#3a3a3f] dark:text-[#e5e5ea]',
    badgeActive: 'bg-[#0066cc]/12 dark:bg-white/[0.18] text-[#0055b3] dark:text-white',
  },
};

const STATUS_SORT_ORDER: Record<POComputedStatus, number> = {
  overdue: 0,
  due_today: 1,
  partially_received: 2,
  scheduled: 3,
  received: 4,
  cancelled: 5,
};

const PO_PAGE_SIZE = 25;
const SUPPLIER_GROUP_PAGE_SIZE = 10;
const SUPPLIER_INITIAL_EXPANDED_COUNT = 2;

const VI_NUMBER_FORMAT = new Intl.NumberFormat('vi-VN');
const VI_COMPACT_DECIMAL_FORMAT = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const VI_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });
const VI_COLLATOR = new Intl.Collator('vi');
const VI_NUMERIC_COLLATOR = new Intl.Collator('vi', { numeric: true });

const formatVND = (amount: number): string =>
  `${VI_NUMBER_FORMAT.format(Math.round(amount || 0))} ₫`;

const formatCompactVND = (amount: number): string => {
  const val = Math.round(amount || 0);
  if (Math.abs(val) >= 1_000_000_000) {
    return `${VI_COMPACT_DECIMAL_FORMAT.format(val / 1_000_000_000)} tỷ ₫`;
  }
  return formatVND(val);
};

const formatShortCheckTime = (iso?: string | null): string => {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return VI_TIME_FORMAT.format(dt);
};

const PREPARED_ROW_CACHE = new WeakMap<PurchaseOrderRecord, { todayISO: string; row: PreparedPORow }>();

const calcOverdueDays = (deliveryISO: string, todayISO: string): number => {
  if (!deliveryISO || deliveryISO >= todayISO) return 0;
  const d1 = new Date(`${deliveryISO}T00:00:00Z`).getTime();
  const d2 = new Date(`${todayISO}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.max(0, Math.round((d2 - d1) / 86_400_000));
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}



const normalizeViText = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export interface PurchaseOrdersPageProps {
  isActive?: boolean;
  routeSearch?: string;
}

export const PurchaseOrdersPage: React.FC<PurchaseOrdersPageProps> = React.memo(({ isActive = true, routeSearch = '' }) => {
  const {
    orders,
    folders,
    activeFolderId,
    setActiveFolderId,
    loading,
    initialized,
    isUploading,
    uploadQueue,
    loadOrders,
    uploadFiles,
    clearUploadQueue,
    createManualPO,
    updateOrder,
    markReceived,
    toggleUnreceivedChecked,
    deleteBatchOrders,
    createFolder,
    updateFolder,
    deleteFolder,
    batchAssignPOsToFolder,
  } = usePOStore(
    useShallow((s) => ({
      orders: s.orders,
      folders: s.folders,
      activeFolderId: s.activeFolderId,
      setActiveFolderId: s.setActiveFolderId,
      loading: s.loading,
      initialized: s.initialized,
      isUploading: s.isUploading,
      uploadQueue: s.uploadQueue,
      loadOrders: s.loadOrders,
      uploadFiles: s.uploadFiles,
      clearUploadQueue: s.clearUploadQueue,
      createManualPO: s.createManualPO,
      updateOrder: s.updateOrder,
      markReceived: s.markReceived,
      toggleUnreceivedChecked: s.toggleUnreceivedChecked,
      deleteBatchOrders: s.deleteBatchOrders,
      createFolder: s.createFolder,
      updateFolder: s.updateFolder,
      deleteFolder: s.deleteFolder,
      batchAssignPOsToFolder: s.batchAssignPOsToFolder,
    }))
  );

  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<POFilterTab>('all');
  const [viewMode, setViewMode] = useState<POViewMode>('list');
  const [hasMountedSupplier, setHasMountedSupplier] = useState<boolean>(false);
  const [vendorExpandOverride, setVendorExpandOverride] = useState<Record<string, boolean>>({});
  const [visibleGroupCount, setVisibleGroupCount] = useState<number>(SUPPLIER_GROUP_PAGE_SIZE);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [isBatchDeleting, setIsBatchDeleting] = useState(false);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [manualFormState, setManualFormState] = useState<{ open: boolean; editingPo: PurchaseOrderRecord | null }>({ open: false, editingPo: null });
  const [folderModalState, setFolderModalState] = useState<{ open: boolean; editingFolder: POProjectFolder | null }>({ open: false, editingFolder: null });
  const [deletingFolder, setDeletingFolder] = useState<POProjectFolder | null>(null);
  const [isDeletingFolder, setIsDeletingFolder] = useState(false);
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);

  // Column Sorting & Filtering State (Apple HIG Table Header Filters)
  const [sortKey, setSortKey] = useState<POSortKey | null>(null);
  const [sortDir, setSortDir] = useState<POSortDir>('asc');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [vendorSearch, setVendorSearch] = useState('');
  const [datePreset, setDatePreset] = useState<PODatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [amountTier, setAmountTier] = useState<POAmountTier>('all');
  const [statusFilters, setStatusFilters] = useState<POComputedStatus[]>([]);
  const [checkFilter, setCheckFilter] = useState<POUnreceivedCheckFilter>('all');
  const [poNumberFilter, setPoNumberFilter] = useState<PONumberFilterState>(EMPTY_PO_NUMBER_FILTER);
  const [openPopover, setOpenPopover] = useState<POColumnPopoverKey | null>(null);
  const [popoverAnchorEl, setPopoverAnchorEl] = useState<HTMLElement | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(PO_PAGE_SIZE);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const deferredActiveTab = useDeferredValue(activeTab);
  const deferredSortKey = useDeferredValue(sortKey);
  const deferredSortDir = useDeferredValue(sortDir);

  const handleSwitchViewMode = useCallback((nextMode: POViewMode) => {
    setViewMode((prev) => (prev === nextMode ? prev : nextMode));
    if (nextMode === 'supplier') {
      startTransition(() => {
        setHasMountedSupplier(true);
      });
    }
  }, []);
  const isDesktop = useIsDesktop();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const tabTrackRef = useRef<HTMLDivElement>(null);
  const tabPillRef = useRef<HTMLDivElement>(null);
  const viewTrackRef = useRef<HTMLDivElement>(null);
  const viewPillRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const loadMoreGroupsRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(tabTrackRef, tabPillRef, activeTab, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  useAppleTabSpring(viewTrackRef, viewPillRef, viewMode, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  // Close column filter popover on outside click, Escape, or viewport scroll/resize
  useEffect(() => {
    if (!openPopover) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (popoverRef.current?.contains(target)) return;
      if (target?.closest('[data-po-filter-trigger="true"]')) return;
      setOpenPopover(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPopover(null);
    };
    const handleResize = () => setOpenPopover(null);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [openPopover]);

  // Press '/' to focus PO search input (1:1 parity with WorkspaceSearchBar)
  useEffect(() => {
    if (!isActive) return;
    const handleSlashShortcut = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isEditable) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleSlashShortcut);
    return () => window.removeEventListener('keydown', handleSlashShortcut);
  }, [isActive]);

  useEffect(() => {
    if (!initialized) {
      void loadOrders();
    }
  }, [initialized, loadOrders]);

  // Support deep link ?po=<id>&q=<search>&folder=<folderId> without subscribing to React Router LocationContext
  useEffect(() => {
    if (!isActive || !routeSearch) return;
    const params = new URLSearchParams(routeSearch);
    const poParam = params.get('po');
    const qParam = params.get('q');
    const folderParam = params.get('folder');
    let consumed = false;

    if (qParam !== null) {
      setSearchQuery(qParam);
      params.delete('q');
      consumed = true;
    }

    if (folderParam) {
      if (folderParam === 'all' || folderParam === 'unassigned' || folders.some((f) => f.id === folderParam)) {
        setActiveFolderId(folderParam);
        params.delete('folder');
        consumed = true;
      }
    }

    if (poParam && orders.some((o) => o.id === poParam)) {
      setSelectedPoId(poParam);
      params.delete('po');
      consumed = true;
    }

    if (consumed) {
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, [isActive, routeSearch, orders, folders, setActiveFolderId]);

  const handleFilesSelected = useCallback(
    async (rawFiles: FileList | File[]) => {
      const files = Array.from(rawFiles).filter((f) => {
        const lower = f.name.toLowerCase();
        return (
          f.type === 'application/pdf' ||
          lower.endsWith('.pdf') ||
          f.type.startsWith('image/') ||
          /\.(png|jpe?g|webp)$/i.test(lower)
        );
      });

      if (files.length === 0) {
        toast.error('Vui lòng chọn tệp PDF hoặc ảnh chụp PO (JPG, PNG, WEBP)');
        return;
      }

      const summary = await uploadFiles(files);
      const parts: string[] = [];
      if (summary.created > 0) parts.push(`+${summary.created} đơn mới`);
      if (summary.updated > 0) parts.push(`${summary.updated} cập nhật`);
      if (summary.duplicates > 0) parts.push(`${summary.duplicates} trùng`);
      if (summary.errors > 0) parts.push(`${summary.errors} lỗi`);

      if (summary.created > 0 || summary.updated > 0) {
        toast.success(`Quét xong ${files.length} tệp: ${parts.join(' · ')}`);
      } else if (summary.errors > 0) {
        toast.error(`Không thể trích xuất ${summary.errors} tệp PO`);
      } else {
        toast(`Tất cả ${summary.duplicates} tệp PO đã tồn tại trong hệ thống`);
      }
    },
    [uploadFiles]
  );

  // Allow Ctrl+V pasting PO screenshots directly when page is active
  useEffect(() => {
    if (!isActive) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const pastedFiles = Array.from(e.clipboardData?.files ?? []);
      if (pastedFiles.length > 0) {
        e.preventDefault();
        void handleFilesSelected(pastedFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isActive, handleFilesSelected]);

  const todayISO = getVietnamTodayISO();

  const folderById = useMemo(() => {
    const map = new Map<string, POProjectFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const preparedRows = useMemo<PreparedPORow[]>(() => {
    return orders.map((po) => {
      const folder = po.folderId ? folderById.get(po.folderId) : undefined;
      const cached = PREPARED_ROW_CACHE.get(po);
      if (
        cached &&
        cached.todayISO === todayISO &&
        cached.row.folderName === folder?.name &&
        cached.row.folderColor === folder?.color
      ) {
        return cached.row;
      }
      const status = computePOStatus(po, todayISO);
      const cleanPoNumber = stripPOPrefix(po.poNumber);
      let totalQty = 0;
      const itemParts: string[] = [];
      for (let i = 0; i < po.items.length; i++) {
        const it = po.items[i];
        totalQty += it.qtyOrdered || 0;
        if (it.internalCode) itemParts.push(it.internalCode);
        if (it.barcode) itemParts.push(it.barcode);
        if (it.itemName) itemParts.push(it.itemName);
      }
      const firstItemCode = po.items[0]?.internalCode?.trim() || '';
      const firstItemName = po.items[0]?.itemName || '-';
      const branchLabel = (po.branchCode || po.note || '').trim();
      const vendorNameTrimmed = (po.vendorName || '').trim();
      const searchBlob = normalizeViText(
        [
          cleanPoNumber,
          po.poNumber,
          vendorNameTrimmed,
          po.vendorCode,
          po.note || '',
          po.branchCode || '',
          po.branchAddress || '',
          folder?.name || '',
          ...itemParts,
        ].join(' ')
      );
      const isPending = po.status === 'scheduled' || po.status === 'partially_received';
      const row: PreparedPORow = {
        po,
        status,
        cleanPoNumber,
        totalQty,
        totalQtyLabel: VI_NUMBER_FORMAT.format(totalQty),
        firstItemCode,
        firstItemName,
        deliveryDateLabel: formatISODateVi(po.deliveryDate),
        documentDateLabel: formatISODateVi(po.documentDate),
        grandTotalLabel: formatVND(po.grandTotal),
        checkedTimeLabel: isPending && po.unreceivedCheckedAt ? formatShortCheckTime(po.unreceivedCheckedAt) : '',
        isPending,
        overdueDays: status === 'overdue' ? calcOverdueDays(po.deliveryDate, todayISO) : 0,
        branchLabel,
        vendorNameTrimmed,
        folderName: folder?.name,
        folderColor: folder?.color,
        searchBlob,
      };
      PREPARED_ROW_CACHE.set(po, { todayISO, row });
      return row;
    });
  }, [orders, todayISO, folderById]);

  const { folderStats, unassignedCount } = useMemo(() => {
    const stats: Record<string, POFolderStat> = {};
    let unassigned = 0;
    for (const row of preparedRows) {
      const fid = row.po.folderId;
      if (!fid || !folderById.has(fid)) {
        unassigned++;
        continue;
      }
      if (!stats[fid]) stats[fid] = { total: 0, urgent: 0 };
      stats[fid].total++;
      if (row.status === 'overdue' || row.status === 'due_today') {
        stats[fid].urgent++;
      }
    }
    return { folderStats: stats, unassignedCount: unassigned };
  }, [preparedRows, folderById]);

  const folderScopedRows = useMemo(() => {
    if (activeFolderId === 'all') return preparedRows;
    if (activeFolderId === 'unassigned') {
      return preparedRows.filter((row) => !row.po.folderId || !folderById.has(row.po.folderId));
    }
    return preparedRows.filter((row) => row.po.folderId === activeFolderId);
  }, [preparedRows, activeFolderId, folderById]);

  const metrics = useMemo(() => {
    let actionNeeded = 0;
    let dueToday = 0;
    let overdue = 0;
    let upcoming = 0;
    let needsReview = 0;
    let received = 0;
    let openValue = 0;

    for (const row of folderScopedRows) {
      const st = row.status;
      if (st === 'due_today') dueToday++;
      else if (st === 'overdue') overdue++;
      else if (st === 'scheduled' || st === 'partially_received') upcoming++;
      else if (st === 'received') received++;

      const isReview = row.po.needsReview || row.po.confidence < 0.85;
      if (isReview) needsReview++;
      if (st !== 'received' && (row.isPending || isReview)) actionNeeded++;
      if (row.isPending) {
        openValue += row.po.grandTotal || 0;
      }
    }

    return { actionNeeded, dueToday, overdue, upcoming, needsReview, received, openValue };
  }, [folderScopedRows]);

  const uniqueBranches = useMemo(() => {
    const map = new Map<string, number>();
    for (const { po } of folderScopedRows) {
      const label = (po.branchCode || po.note || '').trim();
      if (!label) continue;
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
  }, [folderScopedRows]);

  const uniqueVendors = useMemo(() => {
    const map = new Map<string, number>();
    for (const { po } of folderScopedRows) {
      const name = (po.vendorName || '').trim();
      if (!name) continue;
      map.set(name, (map.get(name) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
  }, [folderScopedRows]);

  const filteredVendorsForPopover = useMemo(() => {
    const q = normalizeViText(vendorSearch.trim());
    if (!q) return uniqueVendors;
    return uniqueVendors.filter((v) => normalizeViText(v.name).includes(q));
  }, [uniqueVendors, vendorSearch]);

  const filterCounts = useMemo<POColumnFilterCounts>(() => {
    const next7ISO = addDaysToISO(todayISO, 7);
    const monthPrefix = todayISO.slice(0, 7);
    const counts: POColumnFilterCounts = {
      total: folderScopedRows.length,
      needsReview: 0,
      withNotes: 0,
      uncheckedPending: 0,
      checkedUnreceived: 0,
      date: {
        all: folderScopedRows.length,
        today: 0,
        next_7_days: 0,
        this_month: 0,
        overdue: 0,
      },
      amount: {
        all: folderScopedRows.length,
        under_5m: 0,
        '5m_20m': 0,
        '20m_50m': 0,
        over_50m: 0,
      },
      status: {
        overdue: 0,
        due_today: 0,
        scheduled: 0,
        partially_received: 0,
        received: 0,
        cancelled: 0,
      },
      byDate: {},
    };

    for (let i = 0; i < folderScopedRows.length; i++) {
      const { po, status: st, isPending } = folderScopedRows[i];
      if (po.needsReview || po.confidence < 0.85) counts.needsReview++;
      if (po.note?.trim() || po.trackingNote?.trim()) counts.withNotes++;
      if (isPending) {
        if (po.unreceivedCheckedAt) counts.checkedUnreceived++;
        else counts.uncheckedPending++;
      }

      if (po.deliveryDate) {
        counts.byDate[po.deliveryDate] = (counts.byDate[po.deliveryDate] || 0) + 1;
      }
      if (po.deliveryDate === todayISO) counts.date.today++;
      if (po.deliveryDate && po.deliveryDate >= todayISO && po.deliveryDate <= next7ISO) {
        counts.date.next_7_days++;
      }
      if (po.deliveryDate && po.deliveryDate.startsWith(monthPrefix)) {
        counts.date.this_month++;
      }
      if (st === 'overdue') counts.date.overdue++;

      const total = po.grandTotal || 0;
      if (total < 5_000_000) counts.amount.under_5m++;
      else if (total <= 20_000_000) counts.amount['5m_20m']++;
      else if (total <= 50_000_000) counts.amount['20m_50m']++;
      else counts.amount.over_50m++;

      if (counts.status[st] !== undefined) {
        counts.status[st]++;
      }
    }

    return counts;
  }, [folderScopedRows, todayISO]);

  const poSeriesBuckets = useMemo(
    () => buildPoSeriesBuckets(folderScopedRows.map((r) => r.cleanPoNumber), poNumberFilter.prefix),
    [folderScopedRows, poNumberFilter.prefix]
  );

  const poNumericBounds = useMemo(
    () => getPoNumericBounds(folderScopedRows.map((r) => r.cleanPoNumber)),
    [folderScopedRows]
  );

  const isPoNumberFiltered = useMemo(
    () => hasActivePoNumberFilter(poNumberFilter),
    [poNumberFilter]
  );

  const handleClearPoNumberFilterPart = useCallback(
    (part: 'query' | 'range' | 'prefix' | 'note') => {
      setPoNumberFilter((prev) => {
        if (part === 'query') return { ...prev, query: '' };
        if (part === 'range') return { ...prev, from: '', to: '' };
        if (part === 'prefix') return { ...prev, prefix: 'all' };
        return { ...prev, hasNoteOnly: false };
      });
    },
    []
  );

  const activeColumnFilterCount = useMemo(() => {
    let count = 0;
    if (branchFilter !== 'all') count++;
    if (vendorFilter !== 'all') count++;
    if (datePreset !== 'all' || dateFrom || dateTo) count++;
    if (amountTier !== 'all') count++;
    if (statusFilters.length > 0) count++;
    if (checkFilter !== 'all') count++;
    if (isPoNumberFiltered) count++;
    return count;
  }, [branchFilter, vendorFilter, datePreset, dateFrom, dateTo, amountTier, statusFilters, checkFilter, isPoNumberFiltered]);

  const resetColumnFilters = useCallback(() => {
    setActiveTab('all');
    setSearchQuery('');
    setBranchFilter('all');
    setVendorFilter('all');
    setVendorSearch('');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setAmountTier('all');
    setStatusFilters([]);
    setCheckFilter('all');
    setPoNumberFilter(EMPTY_PO_NUMBER_FILTER);
    setSortKey(null);
    setSortDir('asc');
    setOpenPopover(null);
  }, []);

  const handleSetSort = useCallback((key: POSortKey | null, dir: POSortDir) => {
    setSortKey(key);
    setSortDir(dir);
  }, []);

  const handleOpenColumnPopover = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, key: POColumnPopoverKey) => {
      e.stopPropagation();
      if (openPopover === key) {
        setOpenPopover(null);
        return;
      }
      setPopoverAnchorEl(e.currentTarget);
      setOpenPopover(key);
    },
    [openPopover]
  );

  const toggleStatusFilter = useCallback((st: POComputedStatus) => {
    setStatusFilters((prev) =>
      prev.includes(st) ? prev.filter((item) => item !== st) : [...prev, st]
    );
  }, []);

  const filteredRows = useMemo(() => {
    const q = normalizeViText(deferredSearchQuery.trim());
    const qStripped = normalizeViText(stripPOPrefix(deferredSearchQuery));
    const next7ISO = addDaysToISO(todayISO, 7);
    const monthPrefix = todayISO.slice(0, 7);

    const poNumberMatcher = isPoNumberFiltered ? createPoNumberMatcher(poNumberFilter) : null;
    const matched = folderScopedRows.filter((row) => {
      const { po, status: st } = row;
      if (deferredActiveTab === 'action_needed' && (st === 'received' || (!row.isPending && !po.needsReview && po.confidence >= 0.85))) return false;
      if (deferredActiveTab === 'due_today' && st !== 'due_today') return false;
      if (deferredActiveTab === 'overdue' && st !== 'overdue') return false;
      if (deferredActiveTab === 'upcoming' && st !== 'scheduled' && st !== 'partially_received') return false;
      if (deferredActiveTab === 'needs_review' && !po.needsReview && po.confidence >= 0.85) return false;
      if (deferredActiveTab === 'received' && st !== 'received') return false;

      if (branchFilter !== 'all' && row.branchLabel !== branchFilter) return false;
      if (vendorFilter !== 'all' && row.vendorNameTrimmed !== vendorFilter) return false;

      if (datePreset === 'today' && po.deliveryDate !== todayISO) return false;
      if (datePreset === 'next_7_days') {
        if (!po.deliveryDate || po.deliveryDate < todayISO || po.deliveryDate > next7ISO) return false;
      }
      if (datePreset === 'this_month') {
        if (!po.deliveryDate || !po.deliveryDate.startsWith(monthPrefix)) return false;
      }
      if (datePreset === 'overdue' && st !== 'overdue') return false;
      if (dateFrom && (!po.deliveryDate || po.deliveryDate < dateFrom)) return false;
      if (dateTo && (!po.deliveryDate || po.deliveryDate > dateTo)) return false;

      const total = po.grandTotal || 0;
      if (amountTier === 'under_5m' && total >= 5_000_000) return false;
      if (amountTier === '5m_20m' && (total < 5_000_000 || total > 20_000_000)) return false;
      if (amountTier === '20m_50m' && (total < 20_000_000 || total > 50_000_000)) return false;
      if (amountTier === 'over_50m' && total <= 50_000_000) return false;

      if (statusFilters.length > 0 && !statusFilters.includes(st)) return false;
      if (checkFilter === 'checked_unreceived' && (!row.isPending || !po.unreceivedCheckedAt)) return false;
      if (checkFilter === 'unchecked' && (!row.isPending || Boolean(po.unreceivedCheckedAt))) return false;
      if (poNumberMatcher && !poNumberMatcher(row.cleanPoNumber, Boolean(po.note?.trim() || po.trackingNote?.trim()))) return false;

      if (!q) return true;
      return row.searchBlob.includes(q) || (Boolean(qStripped) && row.searchBlob.includes(qStripped));
    });

    if (!deferredSortKey) return matched;

    const dir = deferredSortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      let cmp = 0;
      if (deferredSortKey === 'poNumber') {
        cmp = VI_NUMERIC_COLLATOR.compare(a.cleanPoNumber, b.cleanPoNumber);
      } else if (deferredSortKey === 'branch') {
        cmp = VI_COLLATOR.compare(a.po.note || a.branchLabel || '', b.po.note || b.branchLabel || '');
      } else if (deferredSortKey === 'vendorName') {
        cmp = VI_COLLATOR.compare(a.vendorNameTrimmed, b.vendorNameTrimmed);
      } else if (deferredSortKey === 'deliveryDate') {
        cmp = (a.po.deliveryDate || '9999-99-99').localeCompare(b.po.deliveryDate || '9999-99-99');
      } else if (deferredSortKey === 'grandTotal') {
        cmp = (a.po.grandTotal || 0) - (b.po.grandTotal || 0);
      } else if (deferredSortKey === 'status') {
        const sa = STATUS_SORT_ORDER[a.status] ?? 9;
        const sb = STATUS_SORT_ORDER[b.status] ?? 9;
        cmp = sa - sb;
      }
      return cmp * dir;
    });
  }, [
    folderScopedRows,
    deferredActiveTab,
    deferredSearchQuery,
    todayISO,
    branchFilter,
    vendorFilter,
    datePreset,
    dateFrom,
    dateTo,
    amountTier,
    statusFilters,
    checkFilter,
    isPoNumberFiltered,
    poNumberFilter,
    deferredSortKey,
    deferredSortDir,
  ]);

  const filteredOrders = useMemo(() => filteredRows.map((r) => r.po), [filteredRows]);

  useEffect(() => {
    setVisibleCount(PO_PAGE_SIZE);
    setVisibleGroupCount(SUPPLIER_GROUP_PAGE_SIZE);
  }, [
    activeTab,
    deferredSearchQuery,
    branchFilter,
    vendorFilter,
    datePreset,
    dateFrom,
    dateTo,
    amountTier,
    statusFilters,
    checkFilter,
    poNumberFilter,
    sortKey,
    sortDir,
  ]);

  const hasMoreRows = viewMode === 'list' && visibleCount < filteredRows.length;
  const handleLoadMoreRows = useCallback(() => {
    setVisibleCount((prev) => Math.min(prev + PO_PAGE_SIZE, filteredRows.length));
  }, [filteredRows.length]);
  useEffect(() => {
    if (!hasMoreRows || !isActive) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(prev + PO_PAGE_SIZE, filteredRows.length));
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreRows, isActive, filteredRows.length]);

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleCount),
    [filteredRows, visibleCount]
  );

  const selectedPo = useMemo(
    () => (selectedPoId ? orders.find((o) => o.id === selectedPoId) ?? null : null),
    [orders, selectedPoId]
  );

  const handleSelectPo = useCallback((id: string) => {
    setSelectedPoId(id);
  }, []);

  const handleQuickMarkReceived = useCallback(
    async (e: React.MouseEvent, po: PurchaseOrderRecord) => {
      e.stopPropagation();
      setQuickBusyId(po.id);
      try {
        await markReceived(po.id);
        toast.success(`Đã nhận đủ ${stripPOPrefix(po.poNumber)}`);
      } catch {
        toast.error('Không thể cập nhật trạng thái');
      } finally {
        setQuickBusyId(null);
      }
    },
    [markReceived]
  );

  const handleToggleUnreceivedChecked = useCallback(async (e: React.MouseEvent, po: PurchaseOrderRecord) => {
    e.stopPropagation();
    try {
      const nextChecked = !po.unreceivedCheckedAt;
      await toggleUnreceivedChecked(po.id, nextChecked);
      toast.success(
        nextChecked
          ? `Đã check xác nhận chưa giao · ${stripPOPrefix(po.poNumber)}`
          : `Đã bỏ đánh dấu chưa giao · ${stripPOPrefix(po.poNumber)}`
      );
    } catch {
      toast.error('Không thể cập nhật trạng thái kiểm tra');
    }
  }, [toggleUnreceivedChecked]);

  const handleToggleCheck = useCallback((e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const visibleCheckedOrders = useMemo(
    () => filteredOrders.filter((o) => checkedIds.has(o.id)),
    [filteredOrders, checkedIds]
  );

  const visibleCheckedIds = useMemo(
    () => visibleCheckedOrders.map((o) => o.id),
    [visibleCheckedOrders]
  );

  const selectedFolderMembership = useMemo<SelectedFolderMembership>(() => {
    const countsByFolderId: Record<string, number> = {};
    let assignedCount = 0;
    for (const po of visibleCheckedOrders) {
      const fid = po.folderId || null;
      if (fid) {
        countsByFolderId[fid] = (countsByFolderId[fid] ?? 0) + 1;
        assignedCount++;
      }
    }
    return { countsByFolderId, assignedCount };
  }, [visibleCheckedOrders]);

  useEffect(() => {
    if (
      !isActive ||
      checkedIds.size === 0 ||
      selectedPoId ||
      reminderModalOpen ||
      confirmBatchDeleteOpen ||
      manualFormState.open ||
      folderModalState.open ||
      deletingFolder ||
      openPopover
    ) {
      return;
    }
    const handleEscClearSelection = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      setCheckedIds(new Set());
    };
    window.addEventListener('keydown', handleEscClearSelection);
    return () => window.removeEventListener('keydown', handleEscClearSelection);
  }, [
    isActive,
    checkedIds.size,
    selectedPoId,
    reminderModalOpen,
    confirmBatchDeleteOpen,
    manualFormState.open,
    folderModalState.open,
    deletingFolder,
    openPopover,
  ]);

  const batchDeleteItemLabel = useMemo(() => {
    if (visibleCheckedOrders.length === 0) return undefined;
    const preview = visibleCheckedOrders
      .slice(0, 3)
      .map((o) => o.poNumber)
      .join(', ');
    const remaining = visibleCheckedOrders.length - 3;
    return remaining > 0 ? `${preview} (+${remaining} đơn khác)` : preview;
  }, [visibleCheckedOrders]);

  const allVisibleChecked =
    filteredOrders.length > 0 && visibleCheckedIds.length === filteredOrders.length;
  const someVisibleChecked = visibleCheckedIds.length > 0 && !allVisibleChecked;

  const visibleCheckedIdsRef = useRef<string[]>(visibleCheckedIds);
  visibleCheckedIdsRef.current = visibleCheckedIds;

  const handleToggleCheckAll = useCallback(() => {
    if (allVisibleChecked) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(filteredOrders.map((o) => o.id)));
    }
  }, [allVisibleChecked, filteredOrders]);

  const handleDragStartPO = useCallback((e: React.DragEvent, poId: string) => {
    const selected = visibleCheckedIdsRef.current;
    if (selected.length > 1 && selected.includes(poId)) {
      writeDraggedPOs(e.dataTransfer, selected);
    } else {
      writeDraggedPOs(e.dataTransfer, [poId]);
    }
  }, []);

  const handleBatchDelete = async () => {
    if (visibleCheckedIds.length === 0 || isBatchDeleting) return;
    setIsBatchDeleting(true);
    try {
      await deleteBatchOrders(visibleCheckedIds);
      setCheckedIds(new Set());
      toast.success(`Đã xoá ${visibleCheckedIds.length} đơn PO`);
    } catch {
      toast.error('Không thể xoá các đơn PO đã chọn');
    } finally {
      setIsBatchDeleting(false);
    }
  };

  const handleExportExcel = async () => {
    if (filteredOrders.length === 0) {
      toast.error('Không có đơn PO nào để xuất Excel');
      return;
    }
    try {
      await poService.exportPOsToExcel(filteredOrders);
      toast.success(`Đã xuất ${filteredOrders.length} đơn PO ra file Excel`);
    } catch {
      toast.error('Xuất file Excel thất bại');
    }
  };

  const movePOsToFolderWithUndo = useCallback(
    async (poIds: string[], targetFolderId: string | null) => {
      const uniqueIds = Array.from(new Set(poIds.filter(Boolean)));
      if (uniqueIds.length === 0) return;
      const orderById = new Map(orders.map((o) => [o.id, o]));
      const previousAssignments = new Map<string, string | null>();
      const changedIds: string[] = [];
      for (const id of uniqueIds) {
        const existing = orderById.get(id);
        if (!existing) continue;
        const currentFolderId = existing.folderId || null;
        if (currentFolderId === targetFolderId) continue;
        changedIds.push(id);
        previousAssignments.set(id, currentFolderId);
      }
      if (changedIds.length === 0) return;
      try {
        await batchAssignPOsToFolder(changedIds, targetFolderId);
        setCheckedIds(new Set());
        const folderName = targetFolderId
          ? folderById.get(targetFolderId)?.name || 'thư mục'
          : 'Chưa phân loại';
        const message = targetFolderId
          ? `Đã chuyển ${changedIds.length} đơn PO vào thư mục ${folderName}`
          : `Đã gỡ ${changedIds.length} đơn PO sang Chưa phân loại`;

        toast(
          (t) => (
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                aria-hidden="true"
                className="w-6 h-6 rounded-full bg-[#34c759] text-white flex items-center justify-center shrink-0"
              >
                <SFCheckmarkCircleFill size={15} />
              </div>
              <span className="text-[13px] leading-snug font-medium text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
                {message}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toast.dismiss(t.id);
                  const groups = new Map<string | null, string[]>();
                  for (const [id, prevFolderId] of previousAssignments.entries()) {
                    const list = groups.get(prevFolderId) ?? [];
                    list.push(id);
                    groups.set(prevFolderId, list);
                  }
                  void Promise.all(
                    Array.from(groups.entries()).map(([prevFolderId, ids]) =>
                      batchAssignPOsToFolder(ids, prevFolderId)
                    )
                  )
                    .then(() => {
                      toast.success(`Đã hoàn tác chuyển ${changedIds.length} đơn PO`);
                    })
                    .catch(() => {
                      toast.error('Không thể hoàn tác chuyển thư mục');
                    });
                }}
                className="px-3 py-1 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/26 text-[#0071e3] dark:text-[#409cff] text-[12.5px] font-semibold active:scale-95 transition-[transform,background-color] duration-micro ease-spring transform-gpu cursor-pointer shrink-0"
              >
                Hoàn tác
              </button>
            </div>
          ),
          { duration: 6000, className: 'toast-action-pill' }
        );
      } catch {
        toast.error('Không thể chuyển thư mục cho đơn PO');
      }
    },
    [orders, batchAssignPOsToFolder, folderById]
  );

  const handleDropPOsOnFolder = useCallback(
    async (poIds: string[], targetFolderId: string | null) => {
      await movePOsToFolderWithUndo(poIds, targetFolderId);
    },
    [movePOsToFolderWithUndo]
  );

  const handleBatchMoveToFolder = useCallback(
    async (val: string) => {
      if (visibleCheckedOrders.length === 0 || !val) return;
      const targetFolderId = val === '__none__' ? null : val;
      const movableIds = visibleCheckedOrders
        .filter((po) => (po.folderId || null) !== targetFolderId)
        .map((po) => po.id);
      if (movableIds.length === 0) return;
      await movePOsToFolderWithUndo(movableIds, targetFolderId);
    },
    [visibleCheckedOrders, movePOsToFolderWithUndo]
  );

  const handleTogglePinFolder = useCallback(
    async (folder: POProjectFolder) => {
      try {
        await updateFolder(folder.id, { pinned: !folder.pinned });
        toast.success(folder.pinned ? `Đã bỏ ghim ${folder.name}` : `Đã ghim ${folder.name} lên đầu`);
      } catch {
        toast.error('Không thể cập nhật trạng thái ghim thư mục');
      }
    },
    [updateFolder]
  );

  const handleConfirmDeleteFolder = async () => {
    if (!deletingFolder || isDeletingFolder) return;
    setIsDeletingFolder(true);
    try {
      const name = deletingFolder.name;
      await deleteFolder(deletingFolder.id);
      setDeletingFolder(null);
      toast.success(`Đã xoá thư mục ${name} và giữ nguyên toàn bộ đơn PO`);
    } catch {
      toast.error('Không thể xoá thư mục dự án');
    } finally {
      setIsDeletingFolder(false);
    }
  };

  const supplierGroups = useMemo<SupplierPOGroup[]>(() => {
    if (!hasMountedSupplier) return [];
    const map = new Map<string, SupplierPOGroup>();
    for (let i = 0; i < filteredRows.length; i++) {
      const row = filteredRows[i];
      const code = (row.po.vendorCode || '').trim();
      const name = row.vendorNameTrimmed || 'Chưa rõ nhà cung cấp';
      const key = code || name;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          vendorCode: code,
          vendorName: name,
          rows: [],
          overdueCount: 0,
          uncheckedCount: 0,
          pendingCount: 0,
          totalValue: 0,
        };
        map.set(key, group);
      }
      group.rows.push(row);
      if (row.status === 'overdue') group.overdueCount++;
      if (row.isPending) {
        group.pendingCount++;
        if (!row.po.unreceivedCheckedAt) group.uncheckedCount++;
      }
      group.totalValue += row.po.grandTotal || 0;
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.overdueCount - a.overdueCount ||
        b.pendingCount - a.pendingCount ||
        b.totalValue - a.totalValue ||
        VI_COLLATOR.compare(a.vendorName, b.vendorName)
    );
  }, [filteredRows, hasMountedSupplier]);

  const hasMoreGroups = viewMode === 'supplier' && hasMountedSupplier && visibleGroupCount < supplierGroups.length;
  const handleLoadMoreGroups = useCallback(() => {
    setVisibleGroupCount((prev) => Math.min(prev + SUPPLIER_GROUP_PAGE_SIZE, supplierGroups.length));
  }, [supplierGroups.length]);
  useEffect(() => {
    if (!hasMoreGroups || !isActive) return;
    const sentinel = loadMoreGroupsRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleGroupCount((prev) => Math.min(prev + SUPPLIER_GROUP_PAGE_SIZE, supplierGroups.length));
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreGroups, isActive, supplierGroups.length]);

  const visibleSupplierGroups = useMemo(
    () => supplierGroups.slice(0, visibleGroupCount),
    [supplierGroups, visibleGroupCount]
  );

  const isVendorGroupExpanded = useCallback(
    (key: string, index: number): boolean => {
      const override = vendorExpandOverride[key];
      return override !== undefined ? override : index < SUPPLIER_INITIAL_EXPANDED_COUNT;
    },
    [vendorExpandOverride]
  );

  const handleToggleVendorGroup = useCallback((key: string, currentExpanded: boolean) => {
    setVendorExpandOverride((prev) => ({
      ...prev,
      [key]: !currentExpanded,
    }));
  }, []);


  const handleCollapseAllVendors = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (let i = 0; i < supplierGroups.length; i++) {
      next[supplierGroups[i].key] = false;
    }
    setVendorExpandOverride(next);
  }, [supplierGroups]);

  const handleCopySupplierZalo = useCallback(async (e: React.MouseEvent, group: SupplierPOGroup) => {
    e.stopPropagation();
    const targetRows = group.rows.filter((r) => r.isPending);
    const listRows = targetRows.length > 0 ? targetRows : group.rows;
    const lines = [
      `Chào anh/chị ${group.vendorName}, em gửi danh sách ${listRows.length} đơn PO cần kiểm tra lịch giao:`,
      ...listRows.slice(0, 15).map((r) => {
        const delayText = r.overdueDays > 0 ? ` - trễ ${r.overdueDays} ngày` : '';
        const itemSummary = `${r.firstItemName}${r.po.items.length > 1 ? ` (+${r.po.items.length - 1} SKU)` : ''}`;
        return `- PO ${r.cleanPoNumber} (giao ${r.deliveryDateLabel}${delayText}): ${itemSummary} · SL ${r.totalQtyLabel}`;
      }),
      listRows.length > 15 ? `- ... và ${listRows.length - 15} đơn PO khác` : '',
      'Nhờ anh/chị xác nhận giúp em thời gian giao hàng dự kiến của các đơn trên nhé. Em cảm ơn!',
    ].filter(Boolean);

    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) {
      toast.success(`Đã sao chép tin nhắn nhắc Zalo · ${group.vendorName}`);
    } else {
      toast.error('Không thể sao chép vào khay nhớ tạm');
    }
  }, []);

  const uploadDoneCount = uploadQueue.filter(
    (u) => u.status === 'done' || u.status === 'duplicate' || u.status === 'error'
  ).length;
  const uploadSuccessCount = uploadQueue.filter((u) => u.status === 'done').length;
  const uploadDuplicateCount = uploadQueue.filter((u) => u.status === 'duplicate').length;
  const uploadErrorItems = uploadQueue.filter((u) => u.status === 'error');
  const uploadErrorCount = uploadErrorItems.length;
  const uploadBatchOutcome: 'success' | 'partial' | 'failed' =
    uploadErrorCount === 0
      ? 'success'
      : uploadSuccessCount > 0 || uploadDuplicateCount > 0
      ? 'partial'
      : 'failed';
  const hasMissingApiKeyError = uploadErrorItems.some((u) =>
    /api key|cài đặt/i.test(u.error || '')
  );

  // Reset drag overlay safely if drag ends outside viewport or window loses focus
  useEffect(() => {
    if (!isDragOver) return;
    const resetDrag = () => setIsDragOver(false);
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('drop', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('drop', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, [isDragOver]);

  return (
    <div
      className="relative max-w-[1440px] mx-auto space-y-2.5"
      onDragOver={(e) => {
        const hasFiles = Array.from(e.dataTransfer?.types ?? []).includes('Files');
        if (!hasFiles) return;
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!isDragOver) return;
        e.preventDefault();
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        const hasFiles =
          Array.from(e.dataTransfer?.types ?? []).includes('Files') ||
          Boolean(e.dataTransfer?.files?.length);
        setIsDragOver(false);
        if (!hasFiles) return;
        e.preventDefault();
        if (e.dataTransfer?.files?.length) {
          void handleFilesSelected(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Full-Viewport Apple 2027 Solid-Surface Drop Sheet (portaled to body to escape contain: layout style) */}
      {isDragOver && orders.length > 0 && typeof document !== 'undefined' &&
        createPortal(
          <div
            role="presentation"
            aria-hidden="true"
            className="fixed inset-0 z-modal flex items-center justify-center p-4 sm:p-6 bg-black/35 dark:bg-black/55 pointer-events-none"
          >
            <div className="w-full max-w-[520px] rounded-[28px] bg-white dark:bg-[#1c1c1e] p-6 sm:p-8 shadow-fm-modal apple-popover-enter">
              <div className="rounded-[20px] border-2 border-dashed border-[#0071e3]/60 dark:border-[#0a84ff]/70 bg-[#0071e3]/[0.04] dark:bg-[#0a84ff]/[0.08] px-6 py-8 flex flex-col items-center text-center gap-3">
                <div className="w-14 h-14 rounded-[18px] bg-[#0071e3] dark:bg-[#0a84ff] text-white flex items-center justify-center shadow-[0_10px_24px_rgba(0,113,227,0.32)]">
                  <SFTrayAndArrowUp size={26} />
                </div>
                <div className="text-[19px] font-bold tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                  Thả tệp PO vào đây để quét ngay
                </div>
                <div className="text-[13.5px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed max-w-[360px]">
                  Hỗ trợ hàng loạt tệp PDF và ảnh chụp JPG, PNG, WEBP. Tự động tách NCC, số PO, ngày giao và mặt hàng.
                </div>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
                  {(['PDF', 'JPG', 'PNG', 'WEBP'] as const).map((fmt) => (
                    <span
                      key={fmt}
                      className="inline-flex items-center px-2.5 py-1 rounded-full text-[11.5px] font-semibold tracking-[0.02em] bg-black/[0.05] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7]"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Smart PO Project Folders Rail */}
      <POFolderBar
        folders={folders}
        activeFolderId={activeFolderId}
        totalOrdersCount={orders.length}
        unassignedCount={unassignedCount}
        folderStats={folderStats}
        onSelectFolder={(fid) => {
          setActiveFolderId(fid);
          setCheckedIds(new Set());
        }}
        onCreateFolder={() => setFolderModalState({ open: true, editingFolder: null })}
        onEditFolder={(folder) => setFolderModalState({ open: true, editingFolder: folder })}
        onTogglePinFolder={handleTogglePinFolder}
        onDeleteFolder={(folder) => setDeletingFolder(folder)}
        onDropPOsOnFolder={handleDropPOsOnFolder}
      />

      {/* Compact Apple 2027 Solid-Surface Metric Strip (symmetric 2x2 on mobile, 4-col on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
        {(() => {
          const totalOpenCount = metrics.dueToday + metrics.overdue + metrics.upcoming;
          const pct = (count: number) =>
            totalOpenCount > 0 ? `${Math.round((count / totalOpenCount) * 100)}% đơn mở` : '0% đơn mở';

          return (
            [
              {
                tab: 'due_today' as const,
                label: 'Giao hôm nay',
                value: String(metrics.dueToday),
                unit: 'đơn',
                contextLabel: pct(metrics.dueToday),
                activePillClass: 'bg-[#f59e0b]/16 text-[#b45309] dark:bg-[#f59e0b]/24 dark:text-[#fbbf24]',
                Icon: SFClock,
                activeCard: 'bg-[#fff6e8] dark:bg-[#2a2013] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.07)] dark:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.55)]',
                iconIdle: 'bg-[#f59e0b]/14 text-[#b45309] dark:text-[#fbbf24]',
                iconActive: 'bg-[#f59e0b] text-white',
                valueColor: 'text-[#b45309] dark:text-[#fbbf24]',
                isCurrency: false,
                title: 'Nhấn để lọc các đơn giao hôm nay',
              },
              {
                tab: 'overdue' as const,
                label: 'Quá hạn chưa về',
                value: String(metrics.overdue),
                unit: 'đơn',
                contextLabel: metrics.overdue === 0 ? 'Không trễ' : pct(metrics.overdue),
                activePillClass: 'bg-[#ff3b30]/16 text-[#d70015] dark:bg-[#ff453a]/24 dark:text-[#ff6961]',
                Icon: SFExclamationmarkTriangle,
                activeCard: 'bg-[#fff0f0] dark:bg-[#2c1619] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.07)] dark:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.55)]',
                iconIdle: 'bg-[#ff3b30]/14 text-[#d70015] dark:text-[#ff6961]',
                iconActive: 'bg-[#ff3b30] text-white',
                valueColor: 'text-[#d70015] dark:text-[#ff6961]',
                isCurrency: false,
                title: 'Nhấn để lọc các đơn quá hạn chưa về',
              },
              {
                tab: 'upcoming' as const,
                label: 'Chờ giao hàng',
                value: String(metrics.upcoming),
                unit: 'đơn',
                contextLabel: pct(metrics.upcoming),
                activePillClass: 'bg-[#0071e3]/15 text-[#0071e3] dark:bg-[#0a84ff]/24 dark:text-[#5ac8fa]',
                Icon: SFShippingbox,
                activeCard: 'bg-[#edf5ff] dark:bg-[#132336] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.07)] dark:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.55)]',
                iconIdle: 'bg-[#0071e3]/13 text-[#0071e3] dark:text-[#5ac8fa]',
                iconActive: 'bg-[#0071e3] dark:bg-[#0a84ff] text-white',
                valueColor: 'text-[#0071e3] dark:text-[#5ac8fa]',
                isCurrency: false,
                title: 'Nhấn để lọc các đơn chờ giao hàng',
              },
              {
                tab: 'action_needed' as const,
                label: 'Giá trị chờ giao',
                value: formatVND(metrics.openValue),
                compactValue: formatCompactVND(metrics.openValue),
                unit: '',
                contextLabel: `${metrics.actionNeeded} đơn mở`,
                activePillClass: 'bg-[#10b981]/16 text-[#047857] dark:bg-[#10b981]/24 dark:text-[#34d399]',
                Icon: SFBanknote,
                activeCard: 'bg-[#ecfaf2] dark:bg-[#12291f] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.07)] dark:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.55)]',
                iconIdle: 'bg-[#10b981]/14 text-[#047857] dark:text-[#34d399]',
                iconActive: 'bg-[#10b981] text-white',
                valueColor: 'text-[#047857] dark:text-[#34d399]',
                isCurrency: true,
                title: `Nhấn để lọc tất cả đơn đang chờ xử lý: ${formatVND(metrics.openValue)}`,
              },
            ] as const
          ).map((item) => {
            const { tab, label, value, unit, contextLabel, activePillClass, Icon, activeCard, iconIdle, iconActive, valueColor, isCurrency, title } = item;
            const compactValue = 'compactValue' in item ? item.compactValue : value;
            const showCompactOnMobile = isCurrency && compactValue !== value;
            const isActive = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={isActive}
                aria-label={`${label}: ${value}${unit ? ` ${unit}` : ''}`}
                title={title}
                onClick={() => {
                  setActiveTab((prev) => {
                    const next = prev === tab ? 'all' : tab;
                    if (next !== 'all' && searchQuery.trim()) {
                      setSearchQuery('');
                    }
                    return next;
                  });
                }}
                className={cn(
                  'group relative h-full flex items-center justify-between gap-2 sm:gap-3 px-2.5 py-2 sm:px-3.5 sm:py-2.5 rounded-[18px] border-0 text-left select-none touch-manipulation cursor-pointer min-w-0 transition-[transform,background-color] duration-micro ease-spring active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#070709]',
                  isActive
                    ? activeCard
                    : 'bg-[var(--fm-surface-card)] shadow-[var(--fm-shadow-sm)] hover:bg-[var(--fm-surface-row-hover)]'
                )}
              >
                <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-[background-color,color] duration-micro',
                      isActive ? iconActive : iconIdle
                    )}
                  >
                    <Icon size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        'text-[11.5px] tracking-[-0.01em] truncate leading-tight',
                        isActive
                          ? 'font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]'
                          : 'font-medium text-[#6e6e73] dark:text-[#a1a1a6] group-hover:text-[#1d1d1f] dark:group-hover:text-[#f5f5f7]'
                      )}
                    >
                      {label}
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                      {showCompactOnMobile ? (
                        <>
                          <span
                            className={cn(
                              'sm:hidden font-bold tracking-[-0.02em] tabular-nums leading-tight text-[18px] whitespace-nowrap',
                              valueColor
                            )}
                          >
                            {compactValue}
                          </span>
                          <span
                            className={cn(
                              'hidden sm:inline font-bold tracking-[-0.02em] tabular-nums leading-tight text-[18px] sm:text-[20px] truncate',
                              valueColor
                            )}
                          >
                            {value}
                          </span>
                        </>
                      ) : (
                        <span
                          className={cn(
                            'font-bold tracking-[-0.02em] tabular-nums leading-tight text-[18px] sm:text-[20px] truncate',
                            valueColor
                          )}
                        >
                          {value}
                        </span>
                      )}
                      {unit && (
                        <span className="text-[11.5px] font-medium text-[#86868b] dark:text-[#8e8e93] leading-none shrink-0">
                          {unit}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={cn(
                    'items-center px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 transition-colors duration-micro',
                    isActive
                      ? cn('inline-flex', activePillClass)
                      : 'hidden sm:inline-flex bg-black/[0.045] dark:bg-white/[0.07] text-[#6e6e73] dark:text-[#a1a1a6] group-hover:bg-black/[0.07] dark:group-hover:bg-white/[0.11]'
                  )}
                >
                  {isActive ? 'Đang lọc' : contextLabel}
                </span>
              </button>
            );
          });
        })()}
      </div>

      {/* Full Bulk PO Dropzone shown inline ONLY when workspace is empty */}
      {orders.length === 0 && (
        <div
          className={cn(
            'relative overflow-hidden rounded-[20px] border border-dashed px-5 py-4 transition-[border-color,background-color] duration-micro ease-smooth',
            isDragOver
              ? 'border-[#0071e3] bg-[#0071e3]/[0.055] dark:bg-[#0a84ff]/[0.14] ring-[3px] ring-[#0071e3]/18 shadow-[0_14px_36px_rgba(0,113,227,0.16)]'
              : 'border-black/[0.12] dark:border-white/[0.14] bg-[var(--fm-surface-card)] shadow-[var(--fm-shadow-sm),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[var(--fm-shadow-sm),0_0_0_1px_rgba(255,255,255,0.08)] hover:border-[#0071e3]/40 dark:hover:border-[#0a84ff]/40'
          )}
        >
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={cn(
                  'w-10 h-10 rounded-[13px] flex items-center justify-center shrink-0 transition-[transform,background-color,color] duration-micro ease-spring',
                  isDragOver
                    ? 'bg-[#0071e3] text-white scale-[1.06] shadow-[0_8px_20px_rgba(0,113,227,0.32)]'
                    : 'bg-[#0071e3]/[0.09] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#5ac8fa]'
                )}
              >
                {isUploading ? (
                  <SFArrowClockwise size={18} className="animate-spin" />
                ) : (
                  <SFTrayAndArrowUp size={18} />
                )}
              </div>
              <div className="min-w-0 text-center sm:text-left">
                <div className="text-[14px] font-bold tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                  {isUploading
                    ? `Đang quét hàng loạt (${uploadDoneCount}/${uploadQueue.length} tệp)...`
                    : isDragOver
                    ? 'Thả tệp PO vào đây để quét ngay'
                    : 'Kéo thả hàng loạt file PO (PDF hoặc ảnh chụp) vào đây'}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
                  <span>Tự động tách NCC, số PO, ngày giao, mã hàng, barcode, số lượng, tổng tiền</span>
                  <span className="hidden sm:inline text-black/20 dark:text-white/20">·</span>
                  <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1d1d1f]/80 dark:text-[#f5f5f7]/80">
                    <kbd className="px-1.5 py-0.5 rounded-[6px] bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[10px] font-semibold font-sans text-[#1d1d1f] dark:text-[#f5f5f7]">
                      Ctrl+V
                    </kbd>
                    <span>dán ảnh nhanh</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="liquiGlass"
                title="Tạo đơn PO thủ công"
                aria-label="Tạo đơn PO thủ công"
                className="h-[38px] px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
                onClick={() => setManualFormState({ open: true, editingPo: null })}
                icon={<SFPlus size={13.5} />}
              >
                Tạo PO
              </Button>
              <Button
                variant="primary"
                className="h-[38px] px-4 rounded-full text-[13px] leading-none font-semibold shadow-sm whitespace-nowrap shrink-0"
                onClick={() => fileInputRef.current?.click()}
                icon={<SFArrowUpDocument size={14} />}
              >
                Chọn tệp PO
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Live Streaming Upload Progress Strip (visible only while uploading or reviewing recent batch) */}
      {uploadQueue.length > 0 && (
        <div className="px-4 py-3 rounded-[18px] bg-[var(--fm-surface-card)] shadow-[var(--fm-shadow-sm),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[var(--fm-shadow-sm),0_0_0_1px_rgba(255,255,255,0.08)] space-y-2 page-glide-enter">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="inline-flex flex-wrap items-center gap-2">
              {isUploading && <SFArrowClockwise size={13} className="animate-spin text-[#0071e3]" />}
              <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Tiến trình nhập
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.09] text-[11px] font-semibold text-[#555558] dark:text-[#d1d1d6] tabular-nums">
                {uploadDoneCount}/{uploadQueue.length}
              </span>
              {!isUploading && uploadDoneCount === uploadQueue.length && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold',
                    uploadBatchOutcome === 'success'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : uploadBatchOutcome === 'partial'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-rose-500/14 text-rose-700 dark:text-rose-300'
                  )}
                >
                  {uploadBatchOutcome === 'success' ? (
                    <SFCheckmark size={9} />
                  ) : (
                    <SFExclamationmarkTriangle size={10} />
                  )}
                  {uploadBatchOutcome === 'success'
                    ? 'Thành công'
                    : uploadBatchOutcome === 'partial'
                    ? 'Một phần'
                    : 'Thất bại'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {!isUploading && hasMissingApiKeyError && (
                <button
                  type="button"
                  onClick={() => navigate('/settings?tab=ai')}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:hover:bg-[#1f8eff] text-white transition-colors duration-micro cursor-pointer"
                >
                  <SFKey size={11} />
                  Mở Cài đặt API Key
                </button>
              )}
              {!isUploading && (
                <button
                  type="button"
                  onClick={clearUploadQueue}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] font-medium transition-[color,background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                >
                  <SFXmark size={10} />
                  Ẩn danh sách
                </button>
              )}
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.09] overflow-hidden">
            <div
              className={cn(
                'h-full w-full rounded-full origin-left transition-[transform,background-color] duration-spatial ease-smooth',
                !isUploading && uploadDoneCount === uploadQueue.length
                  ? uploadBatchOutcome === 'success'
                    ? 'bg-[#34c759] dark:bg-[#30d158]'
                    : uploadBatchOutcome === 'partial'
                    ? 'bg-[#f59e0b] dark:bg-[#fbbf24]'
                    : 'bg-[#ff3b30] dark:bg-[#ff453a]'
                  : 'bg-[#0071e3] dark:bg-[#0a84ff]'
              )}
              style={{
                transform: `scaleX(${uploadQueue.length > 0 ? uploadDoneCount / uploadQueue.length : 0})`,
              }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto apple-thin-scrollbar">
            {uploadQueue.map((item) => (
              <span
                key={item.id}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums transition-[background-color,transform] duration-micro ease-spring',
                  item.status === 'done'
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : item.status === 'duplicate'
                    ? 'bg-black/[0.05] dark:bg-white/[0.09] text-[#555558] dark:text-[#d1d1d6]'
                    : item.status === 'error'
                    ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                    : 'bg-[#0071e3]/12 text-[#0066cc] dark:text-[#4da6ff]'
                )}
                title={item.error || item.fileName}
              >
                <span className="truncate max-w-[160px]">{item.poNumber || item.fileName}</span>
                {item.status === 'done' && <SFCheckmark size={9.5} />}
                {item.status === 'duplicate' && <span className="font-medium opacity-75">Trùng</span>}
                {item.status === 'error' && <span className="font-medium">Lỗi</span>}
                {item.status === 'ai_fallback' && <span className="font-medium">AI</span>}
              </span>
            ))}
          </div>
          {!isUploading && uploadErrorItems.length > 0 && (
            <div className="pt-1 space-y-1 border-t border-black/[0.06] dark:border-white/[0.08]">
              {uploadErrorItems.slice(0, 4).map((errItem) => (
                <div
                  key={`${errItem.id}-err`}
                  className="text-[11.5px] text-rose-700 dark:text-rose-300 leading-snug"
                >
                  <span className="font-semibold">{errItem.fileName}:</span>{' '}
                  <span>{errItem.error || 'Không thể trích xuất dữ liệu PO'}</span>
                </div>
              ))}
              {uploadErrorItems.length > 4 && (
                <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                  ... và {uploadErrorItems.length - 4} tệp lỗi khác (di chuột vào từng tệp để xem chi tiết).
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tier 1 Toolbar: Smart Filter Tabs (Left) + Global Page Actions (Always Right-Aligned) */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5">
        {/* Segmented Filter Control - edge-aware horizontal rail on mobile so first tab never clips */}
        <div className="w-full xl:w-auto min-w-0 max-w-full overflow-x-auto scrollbar-none flex justify-start px-0.5 py-0.5">
          <div
            ref={tabTrackRef}
            role="tablist"
            aria-label="Lọc trạng thái đơn mua hàng"
            className="liquid-glass-segmented-track touch-manipulation p-[3px] inline-flex w-max items-center self-start shrink-0 relative select-none"
          >
            <div
              ref={tabPillRef}
              aria-hidden="true"
              className="absolute inset-y-[3px] left-0 rounded-pill pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring"
            />
            {FILTER_TABS.map((tab) => {
              const count =
                tab.id === 'all'
                  ? folderScopedRows.length
                  : tab.id === 'action_needed'
                  ? metrics.actionNeeded
                  : tab.id === 'due_today'
                  ? metrics.dueToday
                  : tab.id === 'overdue'
                  ? metrics.overdue
                  : tab.id === 'upcoming'
                  ? metrics.upcoming
                  : tab.id === 'needs_review'
                  ? metrics.needsReview
                  : metrics.received;
              const active = activeTab === tab.id;
              const tabTheme = PO_TAB_COLOR_THEME[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-tab-id={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] items-center justify-center gap-1.5 whitespace-nowrap rounded-pill px-3 text-[12.5px] sm:text-[13px] leading-none select-none cursor-pointer active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
                    active
                      ? 'font-semibold text-[#0066cc] dark:text-white'
                      : 'font-medium text-[#48484d] dark:text-[#c4c4ce] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  )}
                >
                  <span className="inline-grid">
                    <span
                      aria-hidden="true"
                      className="col-start-1 row-start-1 invisible font-semibold select-none pointer-events-none"
                    >
                      {tab.label}
                    </span>
                    <span className="col-start-1 row-start-1">{tab.label}</span>
                  </span>
                  {count > 0 && (
                    <span
                      className={cn(
                        'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors duration-micro',
                        active && tabTheme.badgeActive ? tabTheme.badgeActive : tabTheme.badge
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Global Page Actions - always right-aligned on desktop, symmetric 2x2 grid on mobile */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end sm:ml-auto gap-2 w-full sm:w-auto shrink-0">
            <Button
              variant="liquiGlass"
              size="sm"
              onClick={() => setReminderModalOpen(true)}
              className="w-full sm:w-auto justify-center h-[38px] px-3 sm:px-4 rounded-full text-[12.5px] sm:text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
              icon={<SFBellBadgeFill size={14} className="text-amber-500" />}
            >
              Nhắc giao
            </Button>

            <Button
              variant="liquiGlass"
              size="sm"
              onClick={handleExportExcel}
              className="w-full sm:w-auto justify-center h-[38px] px-3 sm:px-4 rounded-full text-[12.5px] sm:text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
              icon={<SFTablecells size={14} className="text-emerald-600 dark:text-emerald-400" />}
            >
              Xuất Excel
            </Button>

            {orders.length > 0 && (
              <Button
                variant="liquiGlass"
                size="sm"
                title="Tạo đơn PO thủ công"
                aria-label="Tạo đơn PO thủ công"
                onClick={() => setManualFormState({ open: true, editingPo: null })}
                className="w-full sm:w-auto justify-center h-[38px] px-3 sm:px-4 rounded-full text-[12.5px] sm:text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
                icon={<SFPlus size={13.5} />}
              >
                Tạo PO
              </Button>
            )}

            {orders.length > 0 && (
              <Button
                variant="primary"
                disabled={isUploading}
                loading={isUploading}
                onClick={() => fileInputRef.current?.click()}
                title="Chọn tệp PDF/ảnh PO, kéo thả vào màn hình hoặc nhấn Ctrl+V để dán ảnh nhanh"
                className="w-full sm:w-auto justify-center h-[38px] px-3.5 sm:px-4 rounded-full text-[12.5px] sm:text-[13px] leading-none font-semibold shadow-sm whitespace-nowrap shrink-0"
                icon={!isUploading ? <SFArrowUpDocument size={14} /> : undefined}
              >
                {isUploading ? `${uploadDoneCount}/${uploadQueue.length}` : 'Nhập PO'}
              </Button>
            )}
        </div>
      </div>

      {/* Tier 2 Productivity Bar - 1:1 synced with WorkspaceSearchBar (glass-material + glass-input + '/' shortcut + liquid-lens-pill) */}
      <div className="relative z-sticky glass-material rounded-[18px] p-2.5 sm:px-3 sm:py-2.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-2.5 shadow-xs">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-80 md:w-96 shrink-0 group">
            <SFMagnifyingglass
              size={16}
              className="text-[#76767b] dark:text-[#a1a1a6] group-focus-within:text-[#0071e3] dark:group-focus-within:text-[#2997ff] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  if (searchQuery) {
                    e.preventDefault();
                    setSearchQuery('');
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
              placeholder="Tìm số PO, NCC, mã hàng, barcode..."
              className="glass-input apple-input-focus w-full text-[16px] sm:text-[13px] rounded-full pl-9 pr-9 py-2 placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f]"
            />
            {searchQuery ? (
              <CloseButton
                onClick={() => setSearchQuery('')}
                size="xs"
                className="absolute right-2.5 inset-y-0 my-auto"
                label="Xóa từ khóa tìm kiếm"
                title="Xóa"
              />
            ) : (
              <kbd
                aria-hidden="true"
                className="hidden md:inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-mono rounded-md bg-black/[0.05] dark:bg-white/[0.10] text-[#86868b] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              >
                /
              </kbd>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              aria-pressed={checkFilter === 'unchecked'}
              onClick={() =>
                React.startTransition(() =>
                  setCheckFilter((prev) => (prev === 'unchecked' ? 'all' : 'unchecked'))
                )
              }
              title="Lọc nhanh các đơn chờ giao chưa được check xác nhận"
              className={cn(
                'group h-9 inline-flex items-center gap-2 px-3.5 rounded-full text-[12.5px] font-medium whitespace-nowrap transform-gpu transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring active:duration-press hover:scale-[1.015] active:scale-[0.96] cursor-pointer select-none touch-manipulation',
                checkFilter === 'unchecked'
                  ? 'fm-tinted-pill-surface font-semibold'
                  : 'liquid-lens-pill text-[#1d1d1f] dark:text-[#f5f5f7]'
              )}
            >
              <SFClockFill
                size={13}
                className={checkFilter === 'unchecked' ? 'text-current' : 'text-[#8e8e93]'}
              />
              <span>Chưa check</span>
              {filterCounts.uncheckedPending > 0 && (
                <span
                  className={cn(
                    'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-[background-color,color] duration-hover ease-spring',
                    checkFilter === 'unchecked'
                      ? 'fm-tinted-pill-badge bg-[#0071e3]/15 dark:bg-[#2997ff]/20 text-[#0066cc] dark:text-[#64d2ff] group-hover:bg-white/20 group-hover:text-white'
                      : 'bg-black/[0.06] dark:bg-white/[0.11] text-[#555558] dark:text-[#d1d1d6]'
                  )}
                >
                  {filterCounts.uncheckedPending}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
          <span className="hidden md:inline text-[12px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
            {viewMode === 'supplier' && hasMountedSupplier
              ? `${supplierGroups.length} NCC · ${filteredRows.length} đơn`
              : `${filteredRows.length}/${orders.length} đơn PO`}
          </span>
          {viewMode === 'supplier' && supplierGroups.length > 0 && (
            <button
              type="button"
              onClick={handleCollapseAllVendors}
              className="inline-flex items-center min-h-[44px] sm:min-h-0 h-9 px-3 rounded-full liquid-lens-pill text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] transform-gpu transition-[transform,background-color,color] duration-hover ease-spring active:duration-press hover:scale-[1.015] active:scale-[0.96] cursor-pointer whitespace-nowrap select-none touch-manipulation"
            >
              Thu gọn tất cả
            </button>
          )}

          {/* View Mode Switcher - 1:1 synced with SegmentedNavigation (Settings & Workspace) */}
          <div
            ref={viewTrackRef}
            role="tablist"
            aria-label="Chế độ hiển thị danh sách PO"
            className="liquid-glass-segmented-track touch-manipulation p-[3px] inline-flex w-fit max-w-full items-center self-start shrink-0 relative select-none"
          >
            <div
              ref={viewPillRef}
              aria-hidden="true"
              className="absolute inset-y-[3px] left-0 rounded-pill pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring"
            />
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              data-tab-id="list"
              onClick={() => handleSwitchViewMode('list')}
              className={cn(
                'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] items-center justify-center rounded-pill px-3 text-[12.5px] sm:text-[13px] leading-none select-none cursor-pointer whitespace-nowrap active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
                viewMode === 'list'
                  ? 'font-semibold text-[#0066cc] dark:text-white'
                  : 'font-medium text-[#48484d] dark:text-[#c4c4ce] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              )}
            >
              <span className="inline-grid">
                <span
                  aria-hidden="true"
                  className="col-start-1 row-start-1 invisible font-semibold select-none pointer-events-none"
                >
                  Danh sách
                </span>
                <span className="col-start-1 row-start-1">Danh sách</span>
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'supplier'}
              data-tab-id="supplier"
              onClick={() => handleSwitchViewMode('supplier')}
              className={cn(
                'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] items-center justify-center rounded-pill px-3 text-[12.5px] sm:text-[13px] leading-none select-none cursor-pointer whitespace-nowrap active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
                viewMode === 'supplier'
                  ? 'font-semibold text-[#0066cc] dark:text-white'
                  : 'font-medium text-[#48484d] dark:text-[#c4c4ce] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              )}
            >
              <span className="inline-grid">
                <span
                  aria-hidden="true"
                  className="col-start-1 row-start-1 invisible font-semibold select-none pointer-events-none"
                >
                  Theo NCC
                </span>
                <span className="col-start-1 row-start-1">Theo NCC</span>
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Active Column Filter Chips Strip */}
      <POActiveFilterStrip
        branchFilter={branchFilter}
        vendorFilter={vendorFilter}
        datePreset={datePreset}
        dateFrom={dateFrom}
        dateTo={dateTo}
        amountTier={amountTier}
        statusFilters={statusFilters}
        checkFilter={checkFilter}
        poNumberFilter={poNumberFilter}
        sortKey={sortKey}
        sortDir={sortDir}
        filteredCount={filteredOrders.length}
        totalCount={orders.length}
        onClearBranch={() => setBranchFilter('all')}
        onClearVendor={() => setVendorFilter('all')}
        onClearDate={() => { setDatePreset('all'); setDateFrom(''); setDateTo(''); }}
        onClearAmount={() => setAmountTier('all')}
        onToggleStatus={toggleStatusFilter}
        onClearCheckFilter={() => setCheckFilter('all')}
        onClearPoNumberFilter={handleClearPoNumberFilterPart}
        onClearSort={() => setSortKey(null)}
        onResetAll={resetColumnFilters}
      />

      {/* Contextual Bulk Selection Bar - appears directly above the table without shifting Tier 1 global actions */}
      {visibleCheckedIds.length > 0 && (
        <div
          role="region"
          aria-label="Thao tác hàng loạt cho đơn PO đã chọn"
          className="rounded-[16px] bg-[#0071e3]/[0.07] dark:bg-[#0a84ff]/[0.14] px-3.5 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shadow-[0_2px_10px_rgba(0,113,227,0.06)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.28)] apple-panel-reveal-enter"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#0071e3] dark:bg-[#0a84ff] text-white shrink-0">
              <SFCheckmark size={11.5} />
            </span>
            <span className="text-[13px] font-semibold text-[#0066cc] dark:text-[#64d2ff] tabular-nums">
              Đã chọn {visibleCheckedIds.length} đơn PO
            </span>
            <span className="hidden sm:inline text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
              Nhấn Esc hoặc bỏ tích đầu bảng để hủy chọn
            </span>
          </div>
          <div className="flex items-center flex-wrap gap-2 sm:ml-auto">
            <BulkMoveFolderControl
              selectedCount={visibleCheckedIds.length}
              selectedFolderMembership={selectedFolderMembership}
              folders={folders}
              folderStats={folderStats}
              onSelectDestination={(val) => void handleBatchMoveToFolder(val)}
            />
            <Button
              variant="danger"
              size="sm"
              disabled={isBatchDeleting}
              onClick={() => setConfirmBatchDeleteOpen(true)}
              className="h-[36px] px-3.5 rounded-full text-[13px] leading-none font-semibold whitespace-nowrap shrink-0"
              icon={<SFTrash size={13.5} />}
            >
              Xóa ({visibleCheckedIds.length})
            </Button>
          </div>
        </div>
      )}

      {/* Main PO Table / Empty State - aligned 1:1 with Buyo elevated Layer-2 Solid-Surface */}
      <div className="rounded-[22px] bg-[var(--fm-surface-card)] overflow-hidden shadow-[var(--fm-shadow-md),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[var(--fm-shadow-md),0_0_0_1px_rgba(255,255,255,0.08)]">
        {loading && !initialized ? (
          <div className="p-10 text-center text-[13.5px] text-[#6e6e73] dark:text-[#a1a1a6]">
            Đang tải danh sách đơn mua hàng...
          </div>
        ) : (
          <>
            {orders.length > 0 && (
              <>
                <div className={viewMode === 'list' ? undefined : 'hidden'}>
                  <POListSection
                    isDesktop={isDesktop}
                    visibleRows={visibleRows}
                    totalFilteredCount={filteredRows.length}
                    hasMoreRows={hasMoreRows}
                    pageSize={PO_PAGE_SIZE}
                    loadMoreRef={loadMoreRef}
                    checkedIds={checkedIds}
                    visibleCheckedCount={visibleCheckedIds.length}
                    quickBusyId={quickBusyId}
                    allVisibleChecked={allVisibleChecked}
                    someVisibleChecked={someVisibleChecked}
                    openPopover={openPopover}
                    sortKey={sortKey}
                    sortDir={sortDir}
                    vendorFilter={vendorFilter}
                    datePreset={datePreset}
                    dateFrom={dateFrom}
                    dateTo={dateTo}
                    amountTier={amountTier}
                    statusFilters={statusFilters}
                    checkFilter={checkFilter}
                    isPoNumberFiltered={isPoNumberFiltered}
                    onToggleCheckAll={handleToggleCheckAll}
                    onOpenColumnPopover={handleOpenColumnPopover}
                    onSelectPo={handleSelectPo}
                    onToggleCheck={handleToggleCheck}
                    onDragStartPO={handleDragStartPO}
                    onQuickMarkReceived={handleQuickMarkReceived}
                    onToggleUnreceivedChecked={handleToggleUnreceivedChecked}
                    onLoadMoreRows={handleLoadMoreRows}
                  />
                </div>
                {hasMountedSupplier && (
                  <div className={viewMode === 'supplier' ? undefined : 'hidden'}>
                    <POSupplierSection
                      isDesktop={isDesktop}
                      visibleSupplierGroups={visibleSupplierGroups}
                      totalSupplierCount={supplierGroups.length}
                      hasMoreGroups={hasMoreGroups}
                      groupPageSize={SUPPLIER_GROUP_PAGE_SIZE}
                      loadMoreGroupsRef={loadMoreGroupsRef}
                      checkedIds={checkedIds}
                      visibleCheckedCount={visibleCheckedIds.length}
                      totalFilteredCount={filteredRows.length}
                      quickBusyId={quickBusyId}
                      allVisibleChecked={allVisibleChecked}
                      someVisibleChecked={someVisibleChecked}
                      openPopover={openPopover}
                      sortKey={sortKey}
                      sortDir={sortDir}
                      branchFilter={branchFilter}
                      datePreset={datePreset}
                      dateFrom={dateFrom}
                      dateTo={dateTo}
                      amountTier={amountTier}
                      statusFilters={statusFilters}
                      checkFilter={checkFilter}
                      isPoNumberFiltered={isPoNumberFiltered}
                      formatVND={formatVND}
                      isVendorGroupExpanded={isVendorGroupExpanded}
                      onToggleCheckAll={handleToggleCheckAll}
                      onOpenColumnPopover={handleOpenColumnPopover}
                      onToggleVendorGroup={handleToggleVendorGroup}
                      onCopySupplierZalo={handleCopySupplierZalo}
                      onSelectPo={handleSelectPo}
                      onToggleCheck={handleToggleCheck}
                      onDragStartPO={handleDragStartPO}
                      onQuickMarkReceived={handleQuickMarkReceived}
                      onToggleUnreceivedChecked={handleToggleUnreceivedChecked}
                      onLoadMoreGroups={handleLoadMoreGroups}
                    />
                  </div>
                )}
              </>
            )}
            {filteredOrders.length === 0 && (
              <div className="p-12 text-center animate-in fade-in duration-popover">
                <div className="w-12 h-12 rounded-2xl bg-[#0071e3]/10 text-[#0071e3] dark:text-[#4da6ff] flex items-center justify-center mx-auto">
                  <SFShippingboxFill size={22} />
                </div>
                <h3 className="mt-3 text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {orders.length === 0
                    ? 'Chưa có đơn mua hàng nào'
                    : 'Không tìm thấy đơn PO phù hợp'}
                </h3>
                <p className="mt-1 text-[13px] text-[#6e6e73] dark:text-[#a1a1a6] max-w-md mx-auto">
                  {orders.length === 0
                    ? 'Kéo thả hàng loạt file PO (PDF hoặc ảnh chụp) vào khung phía trên để tự động trích xuất và bật nhắc ngày giao hàng.'
                    : 'Thử đổi bộ lọc trạng thái hoặc nhập từ khoá khác (số PO, tên NCC, mã hàng, barcode).'}
                </p>
                {activeColumnFilterCount > 0 && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={resetColumnFilters}
                    className="mt-4 h-[36px] px-4 rounded-full text-[12.5px] font-semibold"
                    icon={<SFXmark size={10} />}
                  >
                    Đặt lại bộ lọc cột
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Apple HIG Solid-Surface Column Filter & Sort Popover */}
      <POColumnFilterPopover
        openPopover={openPopover}
        anchorEl={popoverAnchorEl}
        popoverRef={popoverRef}
        sortKey={sortKey}
        sortDir={sortDir}
        onSetSort={handleSetSort}
        counts={filterCounts}
        uniqueBranches={uniqueBranches}
        branchFilter={branchFilter}
        setBranchFilter={setBranchFilter}
        filteredVendors={filteredVendorsForPopover}
        vendorFilter={vendorFilter}
        setVendorFilter={setVendorFilter}
        vendorSearch={vendorSearch}
        setVendorSearch={setVendorSearch}
        datePreset={datePreset}
        setDatePreset={setDatePreset}
        dateFrom={dateFrom}
        setDateFrom={setDateFrom}
        dateTo={dateTo}
        setDateTo={setDateTo}
        amountTier={amountTier}
        setAmountTier={setAmountTier}
        statusFilters={statusFilters}
        onToggleStatus={toggleStatusFilter}
        onClearStatus={() => setStatusFilters([])}
        checkFilter={checkFilter}
        setCheckFilter={setCheckFilter}
        poNumberFilter={poNumberFilter}
        setPoNumberFilter={setPoNumberFilter}
        poSeriesBuckets={poSeriesBuckets}
        poNumericBounds={poNumericBounds}
        onClose={() => setOpenPopover(null)}
      />

      {/* Slide-Over Detail Drawer */}
      <ErrorBoundary compact resetKey={selectedPo?.id ?? null} fallbackTitle="Chi tiết đơn PO gặp sự cố hiển thị">
        <PODetailDrawer
          po={selectedPo}
          onClose={() => setSelectedPoId(null)}
          onEditManual={(poToEdit) => setManualFormState({ open: true, editingPo: poToEdit })}
        />
      </ErrorBoundary>

      {/* Manual Create / Edit PO Modal */}
      <POManualFormModal
        isOpen={manualFormState.open}
        editingOrder={manualFormState.editingPo}
        folders={folders}
        defaultFolderId={activeFolderId !== 'all' && activeFolderId !== 'unassigned' ? activeFolderId : null}
        onClose={() => setManualFormState({ open: false, editingPo: null })}
        onSubmit={async (payload) => {
          if (manualFormState.editingPo) {
            const updated = await updateOrder(manualFormState.editingPo.id, {
              poNumber: payload.poNumber,
              vendorName: payload.vendorName,
              vendorCode: payload.vendorCode ?? manualFormState.editingPo.vendorCode,
              branchCode: payload.branchCode,
              branchAddress: payload.branchAddress ?? manualFormState.editingPo.branchAddress,
              documentDate: payload.documentDate || manualFormState.editingPo.documentDate,
              deliveryDate: payload.deliveryDate,
              grandTotal: payload.grandTotal,
              items: payload.items,
              trackingNote: payload.trackingNote,
              folderId: payload.folderId,
            });
            toast.success(`Đã cập nhật PO ${updated.poNumber}`);
            setSelectedPoId(updated.id);
          } else {
            const created = await createManualPO(payload);
            toast.success(`Đã tạo PO ${created.poNumber}`);
            setSelectedPoId(created.id);
          }
        }}
      />

      {/* Project Folder Create / Edit Modal */}
      <ErrorBoundary compact resetKey={folderModalState.editingFolder?.id ?? (folderModalState.open ? 'new' : 'closed')} fallbackTitle="Không thể mở hộp thoại thư mục dự án">
        <POFolderModal
          isOpen={folderModalState.open}
          editingFolder={folderModalState.editingFolder}
          onClose={() => setFolderModalState({ open: false, editingFolder: null })}
          onSubmit={async (payload) => {
            if (folderModalState.editingFolder) {
              const updated = await updateFolder(folderModalState.editingFolder.id, payload);
              toast.success(`Đã cập nhật thư mục ${updated.name}`);
            } else {
              const created = await createFolder(payload);
              setActiveFolderId(created.id);
              toast.success(`Đã tạo thư mục ${created.name}`);
            }
          }}
        />
      </ErrorBoundary>

      {/* Safe Delete Project Folder Dialog (never deletes POs) */}
      <ConfirmDeleteDialog
        isOpen={Boolean(deletingFolder)}
        onClose={() => {
          if (!isDeletingFolder) setDeletingFolder(null);
        }}
        onConfirm={handleConfirmDeleteFolder}
        isLoading={isDeletingFolder}
        title="Xóa thư mục dự án?"
        itemLabel={deletingFolder?.name}
        description="Toàn bộ đơn PO bên trong thư mục này sẽ được giữ nguyên an toàn và chuyển về mục Chưa phân loại."
        confirmText="Xác nhận xóa thư mục"
        cancelText="Hủy bỏ"
      />

      {/* Reminder Settings Modal */}
      <POReminderSettingsModal
        open={reminderModalOpen}
        onClose={() => setReminderModalOpen(false)}
      />

      {/* Apple HIG Batch Delete Confirmation Dialog */}
      <ConfirmDeleteDialog
        isOpen={confirmBatchDeleteOpen}
        onClose={() => setConfirmBatchDeleteOpen(false)}
        onConfirm={handleBatchDelete}
        isLoading={isBatchDeleting}
        title={
          visibleCheckedIds.length === 1
            ? 'Xóa đơn PO đã chọn?'
            : `Xóa ${visibleCheckedIds.length} đơn PO đã chọn?`
        }
        itemLabel={batchDeleteItemLabel}
        description="Hành động này không thể hoàn tác. Các đơn mua hàng, danh sách mặt hàng và tệp PO gốc lưu cục bộ sẽ bị xóa vĩnh viễn."
        confirmText={
          visibleCheckedIds.length === 1
            ? 'Xác nhận xóa'
            : `Xóa ${visibleCheckedIds.length} đơn PO`
        }
        cancelText="Hủy bỏ"
      />
    </div>
  );
});
PurchaseOrdersPage.displayName = 'PurchaseOrdersPage';
