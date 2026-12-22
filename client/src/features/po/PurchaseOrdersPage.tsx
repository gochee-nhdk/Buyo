import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  SFArrowClockwise,
  SFArrowUpArrowDown,
  SFArrowUpDocument,
  SFBellBadgeFill,
  SFCheckmark,
  SFCheckmarkCircleFill,
  SFChevronDown,
  SFChevronUp,
  SFClockFill,
  SFExclamationmarkTriangleFill,
  SFLine3HorizontalDecrease,
  SFMagnifyingglass,
  SFShippingboxFill,
  SFTablecells,
  SFTrash,
  SFTrayAndArrowUp,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { useAppleTabSpring, motionTokens } from '@/lib/motion';
import { cn } from '@/lib/utils';
import type { POComputedStatus, PurchaseOrderRecord } from '@/types/po';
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
import { PODetailDrawer } from './PODetailDrawer';
import { POReminderSettingsModal } from './POReminderSettingsModal';
import { QuickCopyChip } from './QuickCopyChip';
import {
  POActiveFilterStrip,
  type POAmountTier,
  type PODatePreset,
  type POSortDir,
  type POSortKey,
} from './POActiveFilterStrip';
import { POColumnFilterPopover, type POColumnPopoverKey } from './POColumnFilterPopover';

type POFilterTab = 'all' | 'due_today' | 'overdue' | 'upcoming' | 'needs_review' | 'received';

const FILTER_TABS: Array<{ id: POFilterTab; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'due_today', label: 'Hôm nay' },
  { id: 'overdue', label: 'Quá hạn' },
  { id: 'upcoming', label: 'Chờ giao' },
  { id: 'needs_review', label: 'Cần kiểm tra' },
  { id: 'received', label: 'Đã về' },
];

const STATUS_SORT_ORDER: Record<POComputedStatus, number> = {
  overdue: 0,
  due_today: 1,
  partially_received: 2,
  scheduled: 3,
  received: 4,
  cancelled: 5,
};

const AMOUNT_TIERS: Array<{ id: POAmountTier; label: string }> = [
  { id: 'all', label: 'Tất cả giá trị' },
  { id: 'under_5m', label: 'Dưới 5 triệu' },
  { id: '5m_20m', label: '5 - 20 triệu' },
  { id: '20m_50m', label: '20 - 50 triệu' },
  { id: 'over_50m', label: 'Trên 50 triệu' },
];

const DATE_PRESETS: Array<{ id: PODatePreset; label: string }> = [
  { id: 'all', label: 'Mọi ngày giao' },
  { id: 'today', label: 'Hôm nay' },
  { id: 'next_7_days', label: '7 ngày tới' },
  { id: 'this_month', label: 'Tháng này' },
  { id: 'overdue', label: 'Quá hạn' },
];

const formatVND = (amount: number): string =>
  `${Math.round(amount || 0).toLocaleString('vi-VN')} ₫`;

const STATUS_BADGE: Record<POComputedStatus, { label: string; className: string }> = {
  due_today: {
    label: 'Giao hôm nay',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30',
  },
  overdue: {
    label: 'Quá hạn',
    className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
  },
  scheduled: {
    label: 'Chờ giao',
    className: 'bg-[#0071e3]/12 text-[#0066cc] dark:text-[#4da6ff] border border-[#0071e3]/25',
  },
  partially_received: {
    label: 'Về một phần',
    className: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30',
  },
  received: {
    label: 'Đã nhận đủ',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
  },
  cancelled: {
    label: 'Đã huỷ',
    className: 'bg-black/[0.06] dark:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] border border-black/10 dark:border-white/10',
  },
};

const ALL_STATUS_KEYS: POComputedStatus[] = [
  'overdue',
  'due_today',
  'scheduled',
  'partially_received',
  'received',
  'cancelled',
];

export interface PurchaseOrdersPageProps {
  isActive?: boolean;
}

export const PurchaseOrdersPage: React.FC<PurchaseOrdersPageProps> = ({ isActive = true }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const orders = usePOStore((s) => s.orders);
  const loading = usePOStore((s) => s.loading);
  const initialized = usePOStore((s) => s.initialized);
  const isUploading = usePOStore((s) => s.isUploading);
  const uploadQueue = usePOStore((s) => s.uploadQueue);
  const loadOrders = usePOStore((s) => s.loadOrders);
  const uploadFiles = usePOStore((s) => s.uploadFiles);
  const clearUploadQueue = usePOStore((s) => s.clearUploadQueue);
  const markReceived = usePOStore((s) => s.markReceived);
  const deleteBatchOrders = usePOStore((s) => s.deleteBatchOrders);

  const [activeTab, setActiveTab] = useState<POFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [isBatchDeleting, setIsBatchDeleting] = useState(false);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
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
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [openPopover, setOpenPopover] = useState<POColumnPopoverKey | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabTrackRef = useRef<HTMLDivElement>(null);
  const tabPillRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(tabTrackRef, tabPillRef, activeTab, {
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

  useEffect(() => {
    if (!initialized) {
      void loadOrders();
    }
  }, [initialized, loadOrders]);

  // Support deep link ?po=<id> from reminder toast / desktop notification
  useEffect(() => {
    const poParam = searchParams.get('po');
    if (poParam && orders.some((o) => o.id === poParam)) {
      setSelectedPoId(poParam);
      const next = new URLSearchParams(searchParams);
      next.delete('po');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, orders, setSearchParams]);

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

  const metrics = useMemo(() => {
    let dueToday = 0;
    let overdue = 0;
    let upcoming = 0;
    let needsReview = 0;
    let received = 0;
    let openValue = 0;

    for (const po of orders) {
      const st = computePOStatus(po, todayISO);
      if (st === 'due_today') dueToday++;
      else if (st === 'overdue') overdue++;
      else if (st === 'scheduled' || st === 'partially_received') upcoming++;
      else if (st === 'received') received++;

      if (po.needsReview || po.confidence < 0.85) needsReview++;
      if (po.status === 'scheduled' || po.status === 'partially_received') {
        openValue += po.grandTotal || 0;
      }
    }

    return { dueToday, overdue, upcoming, needsReview, received, openValue };
  }, [orders, todayISO]);

  const uniqueBranches = useMemo(() => {
    const map = new Map<string, number>();
    for (const po of orders) {
      const label = (po.branchCode || po.note || '').trim();
      if (!label) continue;
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
  }, [orders]);

  const uniqueVendors = useMemo(() => {
    const map = new Map<string, number>();
    for (const po of orders) {
      const name = (po.vendorName || '').trim();
      if (!name) continue;
      map.set(name, (map.get(name) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
  }, [orders]);

  const filteredVendorsForPopover = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    if (!q) return uniqueVendors;
    return uniqueVendors.filter((v) => v.name.toLowerCase().includes(q));
  }, [uniqueVendors, vendorSearch]);

  const activeColumnFilterCount = useMemo(() => {
    let count = 0;
    if (branchFilter !== 'all') count++;
    if (vendorFilter !== 'all') count++;
    if (datePreset !== 'all' || dateFrom || dateTo) count++;
    if (amountTier !== 'all') count++;
    if (statusFilters.length > 0) count++;
    if (onlyNeedsReview) count++;
    return count;
  }, [branchFilter, vendorFilter, datePreset, dateFrom, dateTo, amountTier, statusFilters, onlyNeedsReview]);

  const resetColumnFilters = useCallback(() => {
    setBranchFilter('all');
    setVendorFilter('all');
    setVendorSearch('');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setAmountTier('all');
    setStatusFilters([]);
    setOnlyNeedsReview(false);
    setSortKey(null);
    setSortDir('asc');
    setOpenPopover(null);
  }, []);

  const handleCycleSort = useCallback((key: POSortKey) => {
    setSortKey((prevKey) => {
      if (prevKey !== key) {
        setSortDir(key === 'grandTotal' ? 'desc' : 'asc');
        return key;
      }
      if (sortDir === 'asc') {
        setSortDir('desc');
        return key;
      }
      setSortDir('asc');
      return null;
    });
  }, [sortDir]);

  const handleOpenColumnPopover = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, key: POColumnPopoverKey) => {
      e.stopPropagation();
      if (openPopover === key) {
        setOpenPopover(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const popoverW = key === 'vendor' ? 288 : key === 'deliveryDate' ? 276 : 244;
      const clampedLeft = Math.max(
        12,
        Math.min(rect.left, window.innerWidth - popoverW - 12)
      );
      const top = Math.min(rect.bottom + 8, window.innerHeight - 340);
      setPopoverPos({ top: Math.max(12, top), left: clampedLeft });
      setOpenPopover(key);
    },
    [openPopover]
  );

  const toggleStatusFilter = useCallback((st: POComputedStatus) => {
    setStatusFilters((prev) =>
      prev.includes(st) ? prev.filter((item) => item !== st) : [...prev, st]
    );
  }, []);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qStripped = stripPOPrefix(searchQuery).toLowerCase();
    const next7ISO = addDaysToISO(todayISO, 7);
    const monthPrefix = todayISO.slice(0, 7);

    const matched = orders.filter((po) => {
      const st = computePOStatus(po, todayISO);
      if (activeTab === 'due_today' && st !== 'due_today') return false;
      if (activeTab === 'overdue' && st !== 'overdue') return false;
      if (activeTab === 'upcoming' && st !== 'scheduled' && st !== 'partially_received') return false;
      if (activeTab === 'needs_review' && !po.needsReview && po.confidence >= 0.85) return false;
      if (activeTab === 'received' && st !== 'received') return false;

      // Column filter: Branch / Warehouse / Note
      if (branchFilter !== 'all') {
        const poBranch = (po.branchCode || po.note || '').trim();
        if (poBranch !== branchFilter) return false;
      }

      // Column filter: Vendor
      if (vendorFilter !== 'all' && (po.vendorName || '').trim() !== vendorFilter) {
        return false;
      }

      // Column filter: Delivery Date preset & custom range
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

      // Column filter: Grand Total tier
      const total = po.grandTotal || 0;
      if (amountTier === 'under_5m' && total >= 5_000_000) return false;
      if (amountTier === '5m_20m' && (total < 5_000_000 || total > 20_000_000)) return false;
      if (amountTier === '20m_50m' && (total < 20_000_000 || total > 50_000_000)) return false;
      if (amountTier === 'over_50m' && total <= 50_000_000) return false;

      // Column filter: Statuses & Review flag
      if (statusFilters.length > 0 && !statusFilters.includes(st)) return false;
      if (onlyNeedsReview && !po.needsReview && po.confidence >= 0.85) return false;

      if (!q) return true;
      const cleanPoNum = stripPOPrefix(po.poNumber).toLowerCase();
      if (cleanPoNum.includes(q) || (qStripped && cleanPoNum.includes(qStripped))) return true;
      if (po.poNumber.toLowerCase().includes(q)) return true;
      if (po.vendorName.toLowerCase().includes(q)) return true;
      if (po.vendorCode.toLowerCase().includes(q)) return true;
      if ((po.note || '').toLowerCase().includes(q)) return true;
      if ((po.branchCode || '').toLowerCase().includes(q)) return true;
      if ((po.branchAddress || '').toLowerCase().includes(q)) return true;
      return po.items.some(
        (it) =>
          it.internalCode.toLowerCase().includes(q) ||
          it.barcode.toLowerCase().includes(q) ||
          it.itemName.toLowerCase().includes(q)
      );
    });

    if (!sortKey) return matched;

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'poNumber') {
        cmp = stripPOPrefix(a.poNumber).localeCompare(stripPOPrefix(b.poNumber), 'vi', {
          numeric: true,
        });
      } else if (sortKey === 'vendorName') {
        cmp = (a.vendorName || '').localeCompare(b.vendorName || '', 'vi');
      } else if (sortKey === 'deliveryDate') {
        cmp = (a.deliveryDate || '9999-99-99').localeCompare(b.deliveryDate || '9999-99-99');
      } else if (sortKey === 'grandTotal') {
        cmp = (a.grandTotal || 0) - (b.grandTotal || 0);
      } else if (sortKey === 'status') {
        const sa = STATUS_SORT_ORDER[computePOStatus(a, todayISO)] ?? 9;
        const sb = STATUS_SORT_ORDER[computePOStatus(b, todayISO)] ?? 9;
        cmp = sa - sb;
      }
      return cmp * dir;
    });
  }, [
    orders,
    activeTab,
    searchQuery,
    todayISO,
    branchFilter,
    vendorFilter,
    datePreset,
    dateFrom,
    dateTo,
    amountTier,
    statusFilters,
    onlyNeedsReview,
    sortKey,
    sortDir,
  ]);

  const selectedPo = useMemo(
    () => (selectedPoId ? orders.find((o) => o.id === selectedPoId) ?? null : null),
    [orders, selectedPoId]
  );

  const handleQuickMarkReceived = async (e: React.MouseEvent, po: PurchaseOrderRecord) => {
    e.stopPropagation();
    setQuickBusyId(po.id);
    try {
      await markReceived(po.id);
      toast.success(`Đã nhận đủ ${po.poNumber}`);
    } catch {
      toast.error('Không thể cập nhật trạng thái');
    } finally {
      setQuickBusyId(null);
    }
  };

  const handleToggleCheck = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleCheckedOrders = useMemo(
    () => filteredOrders.filter((o) => checkedIds.has(o.id)),
    [filteredOrders, checkedIds]
  );

  const visibleCheckedIds = useMemo(
    () => visibleCheckedOrders.map((o) => o.id),
    [visibleCheckedOrders]
  );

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

  const handleToggleCheckAll = () => {
    if (allVisibleChecked) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(filteredOrders.map((o) => o.id)));
    }
  };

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

  const uploadDoneCount = uploadQueue.filter(
    (u) => u.status === 'done' || u.status === 'duplicate' || u.status === 'error'
  ).length;

  return (
    <div className="max-w-[1440px] mx-auto space-y-4">
      {/* Top Action Header & KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setActiveTab((prev) => (prev === 'due_today' ? 'all' : 'due_today'))}
          className={cn(
            'text-left p-4 rounded-[20px] bg-white dark:bg-[#141418]/95 border shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.28)] transition-[border-color,box-shadow,transform] duration-micro ease-spring hover:-translate-y-[1px] hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] active:scale-[0.985] cursor-pointer',
            activeTab === 'due_today'
              ? 'border-amber-500 ring-1 ring-amber-500/30'
              : 'border-white/70 dark:border-white/10 hover:border-amber-500/40'
          )}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Giao hôm nay
            </span>
            <span className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <SFClockFill size={14} />
            </span>
          </div>
          <div className="mt-2 text-[24px] font-bold tracking-tight tabular-nums text-amber-600 dark:text-amber-400">
            {metrics.dueToday}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab((prev) => (prev === 'overdue' ? 'all' : 'overdue'))}
          className={cn(
            'text-left p-4 rounded-[20px] bg-white dark:bg-[#141418]/95 border shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.28)] transition-[border-color,box-shadow,transform] duration-micro ease-spring hover:-translate-y-[1px] hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] active:scale-[0.985] cursor-pointer',
            activeTab === 'overdue'
              ? 'border-rose-500 ring-1 ring-rose-500/30'
              : 'border-white/70 dark:border-white/10 hover:border-rose-500/40'
          )}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Quá hạn chưa về
            </span>
            <span className="w-7 h-7 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <SFExclamationmarkTriangleFill size={14} />
            </span>
          </div>
          <div className="mt-2 text-[24px] font-bold tracking-tight tabular-nums text-rose-600 dark:text-rose-400">
            {metrics.overdue}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab((prev) => (prev === 'upcoming' ? 'all' : 'upcoming'))}
          className={cn(
            'text-left p-4 rounded-[20px] bg-white dark:bg-[#141418]/95 border shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.28)] transition-[border-color,box-shadow,transform] duration-micro ease-spring hover:-translate-y-[1px] hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] active:scale-[0.985] cursor-pointer',
            activeTab === 'upcoming'
              ? 'border-[#0071e3] ring-1 ring-[#0071e3]/30'
              : 'border-white/70 dark:border-white/10 hover:border-[#0071e3]/40'
          )}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Chờ giao hàng
            </span>
            <span className="w-7 h-7 rounded-xl bg-[#0071e3]/12 text-[#0071e3] dark:text-[#4da6ff] flex items-center justify-center">
              <SFShippingboxFill size={14} />
            </span>
          </div>
          <div className="mt-2 text-[24px] font-bold tracking-tight tabular-nums text-[#0071e3] dark:text-[#4da6ff]">
            {metrics.upcoming}
          </div>
        </button>

        <div className="p-4 rounded-[20px] bg-white dark:bg-[#141418]/95 border border-white/70 dark:border-white/10 shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.28)]">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Giá trị đang chờ giao
            </span>
            <span className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <SFCheckmarkCircleFill size={14} />
            </span>
          </div>
          <div className="mt-2 text-[20px] sm:text-[22px] font-bold tracking-tight tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            {formatVND(metrics.openValue)}
          </div>
        </div>
      </div>

      {/* Ultra-Fast Bulk PO Dropzone - Apple HIG Solid-Surface Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragOver(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          if (e.dataTransfer?.files?.length) {
            void handleFilesSelected(e.dataTransfer.files);
          }
        }}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={cn(
          'group relative overflow-hidden rounded-[22px] border px-5 py-4 transition-[border-color,background-color,box-shadow,transform] duration-micro ease-spring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/45',
          isDragOver
            ? 'border-[#0071e3] bg-[#0071e3]/[0.055] dark:bg-[#0a84ff]/[0.14] ring-[3px] ring-[#0071e3]/18 shadow-[0_14px_36px_rgba(0,113,227,0.16)] scale-[1.005]'
            : 'border-black/[0.08] dark:border-white/[0.11] bg-white dark:bg-[#141418] shadow-[0_4px_20px_rgba(0,0,0,0.035)] dark:shadow-[0_6px_24px_rgba(0,0,0,0.36)] hover:border-[#0071e3]/45 hover:shadow-[0_10px_28px_rgba(0,113,227,0.09)] dark:hover:border-[#0a84ff]/45 dark:hover:shadow-[0_10px_28px_rgba(0,0,0,0.48)] active:scale-[0.997]'
        )}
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
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={cn(
                'w-12 h-12 rounded-[16px] flex items-center justify-center shrink-0 transition-[transform,background-color,box-shadow,color] duration-micro ease-spring',
                isDragOver
                  ? 'bg-[#0071e3] text-white scale-[1.06] -translate-y-0.5 shadow-[0_8px_20px_rgba(0,113,227,0.34)]'
                  : 'bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#5ac8fa] group-hover:scale-[1.05] group-hover:-translate-y-0.5 group-hover:bg-[#0071e3]/[0.14]'
              )}
            >
              {isUploading ? (
                <SFArrowClockwise size={20} className="animate-spin" />
              ) : (
                <SFTrayAndArrowUp size={20} />
              )}
            </div>
            <div className="min-w-0 text-center sm:text-left">
              <div className="text-[15px] font-bold tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                {isUploading
                  ? `Đang quét hàng loạt (${uploadDoneCount}/${uploadQueue.length} tệp)...`
                  : isDragOver
                  ? 'Thả tệp PO vào đây để quét ngay'
                  : 'Kéo thả hàng loạt file PO (PDF hoặc ảnh chụp) vào đây'}
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6]">
                <span>Tự động tách NCC, số PO, ngày giao, mã hàng, barcode, số lượng, tổng tiền</span>
                <span className="hidden sm:inline text-black/20 dark:text-white/20">·</span>
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1d1d1f]/80 dark:text-[#f5f5f7]/80">
                  <kbd className="px-1.5 py-0.5 rounded-[6px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] text-[10.5px] font-semibold font-sans text-[#1d1d1f] dark:text-[#f5f5f7]">
                    Ctrl+V
                  </kbd>
                  <span>dán ảnh nhanh</span>
                </span>
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 h-9.5 px-4.5 rounded-full bg-[#0071e3] group-hover:bg-[#0077ed] text-white text-[13px] font-semibold tracking-[-0.01em] shrink-0 shadow-[0_3px_10px_rgba(0,113,227,0.26)] group-hover:shadow-[0_6px_16px_rgba(0,113,227,0.34)] transition-[background-color,transform,box-shadow] duration-micro ease-spring group-active:scale-[0.96]">
            <SFArrowUpDocument size={14} />
            Chọn tệp PO
          </span>
        </div>

        {/* Live Streaming Upload Progress Strip - Apple HIG borderless soft-tinted chips */}
        {uploadQueue.length > 0 && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mt-4 pt-3.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5 animate-fade-in-up"
          >
            <div className="flex items-center justify-between text-[12px]">
              <div className="inline-flex items-center gap-2">
                <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
                  Tiến trình nhập ({uploadDoneCount}/{uploadQueue.length})
                </span>
                {!isUploading && uploadDoneCount === uploadQueue.length && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                    <SFCheckmark size={9} />
                    Hoàn tất
                  </span>
                )}
              </div>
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
            <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.09] overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-[width,background-color] duration-300 ease-smooth',
                  !isUploading && uploadDoneCount === uploadQueue.length
                    ? 'bg-[#34c759] dark:bg-[#30d158]'
                    : 'bg-[#0071e3] dark:bg-[#0a84ff]'
                )}
                style={{
                  width: `${uploadQueue.length > 0 ? Math.round((uploadDoneCount / uploadQueue.length) * 100) : 0}%`,
                }}
              />
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto scrollbar-thin">
              {uploadQueue.map((item) => (
                <span
                  key={item.id}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold tabular-nums transition-[background-color,transform] duration-micro ease-spring',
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
                  {item.status === 'done' && <SFCheckmark size={10} />}
                  {item.status === 'duplicate' && <span className="font-medium opacity-75">Trùng</span>}
                  {item.status === 'error' && <span className="font-medium">Lỗi</span>}
                  {item.status === 'ai_fallback' && <span className="font-medium">AI</span>}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Filter & Search Toolbar - Apple HIG Solid-Surface Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        {/* Segmented Filter Control with 120fps Apple Spring Pill */}
        <div className="overflow-x-auto scrollbar-none">
          <div
            ref={tabTrackRef}
            className="relative inline-flex items-center p-1 rounded-full bg-[#e8e8ed]/85 dark:bg-[#1c1c1e] border border-black/[0.06] dark:border-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)]"
          >
            <div
              ref={tabPillRef}
              aria-hidden="true"
              className="absolute top-1 bottom-1 left-0 rounded-full bg-white dark:bg-[#2c2c2e] shadow-[0_1px_4px_rgba(0,0,0,0.09),0_1px_1px_rgba(0,0,0,0.04)] pointer-events-none z-0"
              style={{ opacity: 0 }}
            />
            {FILTER_TABS.map((tab) => {
              const count =
                tab.id === 'all'
                  ? orders.length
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
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-tab-id={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'relative z-10 inline-flex items-center gap-1.5 px-3.5 h-8 rounded-full text-[12.5px] whitespace-nowrap transition-[color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
                    active
                      ? 'font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]'
                      : 'font-medium text-[#555558] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
                  )}
                >
                  <span>{tab.label}</span>
                  {count > 0 && (
                    <span
                      className={cn(
                        'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors duration-micro',
                        tab.id === 'overdue'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : tab.id === 'due_today'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : active
                          ? 'bg-black/[0.07] dark:bg-white/14 text-[#1d1d1f] dark:text-[#f5f5f7]'
                          : 'bg-black/[0.06] dark:bg-white/10 text-[#555558] dark:text-[#d1d1d6]'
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

        {/* Search + Right Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-72 sm:flex-none">
            <SFMagnifyingglass
              size={14}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6e6e73] dark:text-[#a1a1a6] pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm số PO, NCC, mã hàng, barcode..."
              className="w-full h-9.5 pl-9.5 pr-8 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.12] text-[16px] sm:text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] shadow-[0_1px_3px_rgba(0,0,0,0.03)] outline-none transition-[border-color,box-shadow] duration-micro ease-smooth focus:border-[#0071e3] focus:ring-[3px] focus:ring-[#0071e3]/15"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xoá từ khoá tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center bg-black/[0.06] dark:bg-white/[0.12] text-[#6e6e73] dark:text-[#d1d1d6] hover:bg-black/[0.12] dark:hover:bg-white/[0.2] transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
              >
                <SFXmark size={9.5} />
              </button>
            )}
          </div>

          {visibleCheckedIds.length > 0 && (
            <button
              type="button"
              disabled={isBatchDeleting}
              onClick={() => setConfirmBatchDeleteOpen(true)}
              className="inline-flex items-center gap-1.5 h-9.5 px-3.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[12.5px] font-semibold shadow-[0_2px_8px_rgba(225,29,72,0.24)] transition-[background-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] disabled:opacity-60 cursor-pointer"
            >
              <SFTrash size={13} />
              Xoá ({visibleCheckedIds.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => setReminderModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-9.5 px-3.5 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.12] hover:border-black/[0.16] dark:hover:border-white/[0.2] hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e] text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-[background-color,border-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
          >
            <SFBellBadgeFill size={14} className="text-amber-500" />
            Nhắc giao hàng
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 h-9.5 px-3.5 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.12] hover:border-black/[0.16] dark:hover:border-white/[0.2] hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e] text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-[background-color,border-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
          >
            <SFTablecells size={14} className="text-emerald-600 dark:text-emerald-400" />
            Xuất Excel
          </button>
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
        onlyNeedsReview={onlyNeedsReview}
        sortKey={sortKey}
        sortDir={sortDir}
        filteredCount={filteredOrders.length}
        totalCount={orders.length}
        onClearBranch={() => setBranchFilter('all')}
        onClearVendor={() => setVendorFilter('all')}
        onClearDate={() => { setDatePreset('all'); setDateFrom(''); setDateTo(''); }}
        onClearAmount={() => setAmountTier('all')}
        onToggleStatus={toggleStatusFilter}
        onClearNeedsReview={() => setOnlyNeedsReview(false)}
        onClearSort={() => setSortKey(null)}
        onResetAll={resetColumnFilters}
      />

      {/* Main PO Table / Empty State - aligned 1:1 with Buyo WorkspaceTables Apple HIG surface */}
      <div className="rounded-[22px] border border-white/70 dark:border-white/10 bg-white dark:bg-[#141418]/95 overflow-hidden shadow-[0_8px_28px_rgba(0,0,0,0.04)] dark:shadow-[0_8px_28px_rgba(0,0,0,0.4)]">
        {loading && !initialized ? (
          <div className="p-10 text-center text-[13.5px] text-[#6e6e73] dark:text-[#a1a1a6]">
            Đang tải danh sách đơn mua hàng...
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-12 text-center">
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
              <button
                type="button"
                onClick={resetColumnFilters}
                className="mt-4 inline-flex items-center gap-1.5 h-8.5 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12.5px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
              >
                <SFXmark size={10} />
                Đặt lại bộ lọc cột
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto scrollbar-thin">
              <table className="w-full text-left border-collapse text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                <thead className="bg-[#f8f8fa] dark:bg-[#19191f] border-b border-black/[0.06] dark:border-white/[0.08] text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] select-none">
                  <tr>
                    <th className="w-10 px-2 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleChecked}
                        onChange={handleToggleCheckAll}
                        aria-label="Chọn tất cả đơn PO"
                        className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 align-middle"
                      />
                    </th>
                    <th className="py-2.5 px-3.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCycleSort('poNumber')}
                          className="inline-flex items-center gap-1 py-1 px-1.5 -ml-1.5 rounded-[8px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                        >
                          <span>Số PO</span>
                          {sortKey === 'poNumber' ? (
                            sortDir === 'asc' ? <SFChevronUp size={10} className="text-[#0071e3]" /> : <SFChevronDown size={10} className="text-[#0071e3]" />
                          ) : (
                            <SFArrowUpArrowDown size={10} className="opacity-40" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-po-filter-trigger="true"
                          onClick={(e) => handleOpenColumnPopover(e, 'branch')}
                          title="Lọc theo kho & đối soát"
                          aria-label="Lọc cột Số PO"
                          className={cn(
                            'w-6 h-6 rounded-[7px] inline-flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                            branchFilter !== 'all' || onlyNeedsReview || openPopover === 'branch'
                              ? 'bg-[#0071e3]/14 text-[#0071e3] dark:bg-[#0a84ff]/22 dark:text-[#64b5ff]'
                              : 'text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          )}
                        >
                          <SFLine3HorizontalDecrease size={11} />
                        </button>
                      </div>
                    </th>
                    <th className="py-2.5 px-3.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCycleSort('vendorName')}
                          className="inline-flex items-center gap-1 py-1 px-1.5 -ml-1.5 rounded-[8px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                        >
                          <span>Nhà Cung Cấp</span>
                          {sortKey === 'vendorName' ? (
                            sortDir === 'asc' ? <SFChevronUp size={10} className="text-[#0071e3]" /> : <SFChevronDown size={10} className="text-[#0071e3]" />
                          ) : (
                            <SFArrowUpArrowDown size={10} className="opacity-40" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-po-filter-trigger="true"
                          onClick={(e) => handleOpenColumnPopover(e, 'vendor')}
                          title="Lọc theo nhà cung cấp"
                          aria-label="Lọc cột Nhà Cung Cấp"
                          className={cn(
                            'w-6 h-6 rounded-[7px] inline-flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                            vendorFilter !== 'all' || openPopover === 'vendor'
                              ? 'bg-[#0071e3]/14 text-[#0071e3] dark:bg-[#0a84ff]/22 dark:text-[#64b5ff]'
                              : 'text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          )}
                        >
                          <SFLine3HorizontalDecrease size={11} />
                        </button>
                      </div>
                    </th>
                    <th className="py-2.5 px-3.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCycleSort('deliveryDate')}
                          className="inline-flex items-center gap-1 py-1 px-1.5 -ml-1.5 rounded-[8px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                        >
                          <span>Ngày Giao</span>
                          {sortKey === 'deliveryDate' ? (
                            sortDir === 'asc' ? <SFChevronUp size={10} className="text-[#0071e3]" /> : <SFChevronDown size={10} className="text-[#0071e3]" />
                          ) : (
                            <SFArrowUpArrowDown size={10} className="opacity-40" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-po-filter-trigger="true"
                          onClick={(e) => handleOpenColumnPopover(e, 'deliveryDate')}
                          title="Lọc theo ngày giao"
                          aria-label="Lọc cột Ngày Giao"
                          className={cn(
                            'w-6 h-6 rounded-[7px] inline-flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                            datePreset !== 'all' || openPopover === 'deliveryDate'
                              ? 'bg-[#0071e3]/14 text-[#0071e3] dark:bg-[#0a84ff]/22 dark:text-[#64b5ff]'
                              : 'text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          )}
                        >
                          <SFLine3HorizontalDecrease size={11} />
                        </button>
                      </div>
                    </th>
                    <th className="py-2.5 px-3.5 whitespace-nowrap">Mặt Hàng & Mã Hàng</th>
                    <th className="py-2.5 px-3.5 whitespace-nowrap text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => handleCycleSort('grandTotal')}
                          className="inline-flex items-center gap-1 py-1 px-1.5 rounded-[8px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                        >
                          <span>Tổng Tiền Hàng</span>
                          {sortKey === 'grandTotal' ? (
                            sortDir === 'asc' ? <SFChevronUp size={10} className="text-[#0071e3]" /> : <SFChevronDown size={10} className="text-[#0071e3]" />
                          ) : (
                            <SFArrowUpArrowDown size={10} className="opacity-40" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-po-filter-trigger="true"
                          onClick={(e) => handleOpenColumnPopover(e, 'grandTotal')}
                          title="Lọc theo khoảng tổng tiền"
                          aria-label="Lọc cột Tổng Tiền Hàng"
                          className={cn(
                            'w-6 h-6 rounded-[7px] inline-flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                            amountTier !== 'all' || openPopover === 'grandTotal'
                              ? 'bg-[#0071e3]/14 text-[#0071e3] dark:bg-[#0a84ff]/22 dark:text-[#64b5ff]'
                              : 'text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          )}
                        >
                          <SFLine3HorizontalDecrease size={11} />
                        </button>
                      </div>
                    </th>
                    <th className="py-2.5 px-3.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCycleSort('status')}
                          className="inline-flex items-center gap-1 py-1 px-1.5 -ml-1.5 rounded-[8px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                        >
                          <span>Trạng Thái</span>
                          {sortKey === 'status' ? (
                            sortDir === 'asc' ? <SFChevronUp size={10} className="text-[#0071e3]" /> : <SFChevronDown size={10} className="text-[#0071e3]" />
                          ) : (
                            <SFArrowUpArrowDown size={10} className="opacity-40" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-po-filter-trigger="true"
                          onClick={(e) => handleOpenColumnPopover(e, 'status')}
                          title="Lọc theo trạng thái"
                          aria-label="Lọc cột Trạng Thái"
                          className={cn(
                            'w-6 h-6 rounded-[7px] inline-flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                            statusFilters.length > 0 || openPopover === 'status'
                              ? 'bg-[#0071e3]/14 text-[#0071e3] dark:bg-[#0a84ff]/22 dark:text-[#64b5ff]'
                              : 'text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          )}
                        >
                          <SFLine3HorizontalDecrease size={11} />
                        </button>
                      </div>
                    </th>
                    <th className="py-2.5 px-4 whitespace-nowrap text-right border-l border-black/[0.06] dark:border-white/[0.08]">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                  {filteredOrders.map((po) => {
                    const st = computePOStatus(po, todayISO);
                    const badge = STATUS_BADGE[st];
                    const totalQty = po.items.reduce((sum, it) => sum + (it.qtyOrdered || 0), 0);
                    const isPending = po.status === 'scheduled' || po.status === 'partially_received';
                    const firstItemCode = po.items[0]?.internalCode?.trim() || '';
                    return (
                      <tr
                        key={po.id}
                        onClick={() => setSelectedPoId(po.id)}
                        className="hover:bg-[#f5f7fa]/85 dark:hover:bg-white/[0.03] transition-colors duration-micro cursor-pointer"
                      >
                        <td className="w-10 px-2 py-3 text-center" onClick={(e) => handleToggleCheck(e, po.id)}>
                          <input
                            type="checkbox"
                            checked={checkedIds.has(po.id)}
                            onChange={() => {}}
                            aria-label={`Chọn đơn ${po.poNumber}`}
                            className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 align-middle"
                          />
                        </td>
                        <td className="py-3 px-3.5 align-middle">
                          <div className="flex items-center gap-1.5">
                            <QuickCopyChip
                              value={stripPOPrefix(po.poNumber)}
                              copyValue={stripPOPrefix(po.poNumber)}
                              label="số PO"
                              size="sm"
                              stopPropagation
                            />
                            {po.needsReview && (
                              <span title="Cần kiểm tra đối soát toán học">
                                <SFExclamationmarkTriangleFill
                                  size={13}
                                  className="text-amber-500 shrink-0"
                                />
                              </span>
                            )}
                          </div>
                          {po.note && (
                            <div className="mt-0.5 pl-1.5 text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate max-w-[155px]">
                              {po.note}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3.5 align-middle max-w-[260px]">
                          <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                            {po.vendorName || 'Chưa rõ NCC'}
                          </div>
                          <div className="mt-0.5">
                            {po.vendorCode ? (
                              <QuickCopyChip
                                value={po.vendorCode}
                                label="mã NCC"
                                size="xs"
                                stopPropagation
                              />
                            ) : (
                              <span className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6]">-</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 align-middle whitespace-nowrap">
                          <div
                            className={cn(
                              'font-semibold tabular-nums',
                              st === 'overdue'
                                ? 'text-rose-600 dark:text-rose-400'
                                : st === 'due_today'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                            )}
                          >
                            {formatISODateVi(po.deliveryDate)}
                          </div>
                          <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                            Đặt: {formatISODateVi(po.documentDate)}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 align-middle max-w-[250px]">
                          <div className="text-[#1d1d1f] dark:text-[#f5f5f7] truncate font-medium">
                            {po.items[0]?.itemName || '-'}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                            {firstItemCode && (
                              <QuickCopyChip
                                value={firstItemCode}
                                label="mã hàng"
                                size="xs"
                                stopPropagation
                              />
                            )}
                            <span>
                              {po.items.length} SKU · SL {totalQty.toLocaleString('vi-VN')}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3.5 align-middle text-right font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                          {formatVND(po.grandTotal)}
                        </td>
                        <td className="py-3 px-3.5 align-middle whitespace-nowrap">
                          <span className={cn('px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold', badge.className)}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-middle text-right whitespace-nowrap border-l border-black/[0.045] dark:border-white/[0.055]">
                          {isPending ? (
                            <button
                              type="button"
                              disabled={quickBusyId === po.id}
                              onClick={(e) => handleQuickMarkReceived(e, po)}
                              className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] disabled:opacity-60 cursor-pointer"
                            >
                              <SFCheckmark size={11} />
                              Đã về đủ
                            </button>
                          ) : (
                            <span className="text-[12px] font-semibold text-[#0071e3] dark:text-[#4da6ff]">
                              Chi tiết
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
              {filteredOrders.map((po) => {
                const st = computePOStatus(po, todayISO);
                const badge = STATUS_BADGE[st];
                const isPending = po.status === 'scheduled' || po.status === 'partially_received';
                const firstItemCode = po.items[0]?.internalCode?.trim() || '';
                return (
                  <div
                    key={po.id}
                    onClick={() => setSelectedPoId(po.id)}
                    className="p-4 space-y-2 active:bg-black/[0.03] dark:active:bg-white/[0.04] cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <QuickCopyChip
                        value={stripPOPrefix(po.poNumber)}
                        copyValue={stripPOPrefix(po.poNumber)}
                        label="số PO"
                        size="sm"
                        stopPropagation
                      />
                      <span className={cn('px-2.5 py-0.5 rounded-full text-[11px] font-semibold', badge.className)}>
                        {badge.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                        {po.vendorName || 'Chưa rõ NCC'}
                      </span>
                      {po.vendorCode && (
                        <QuickCopyChip
                          value={po.vendorCode}
                          label="mã NCC"
                          size="xs"
                          stopPropagation
                        />
                      )}
                    </div>
                    {firstItemCode && (
                      <div className="flex items-center gap-1.5">
                        <QuickCopyChip
                          value={firstItemCode}
                          label="mã hàng"
                          size="xs"
                          stopPropagation
                        />
                        <span className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
                          {po.items[0]?.itemName}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6]">
                      <span>Giao: {formatISODateVi(po.deliveryDate)}</span>
                      <span className="font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
                        {formatVND(po.grandTotal)}
                      </span>
                    </div>
                    {isPending && (
                      <div className="pt-1">
                        <button
                          type="button"
                          disabled={quickBusyId === po.id}
                          onClick={(e) => handleQuickMarkReceived(e, po)}
                          className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-emerald-600 text-white text-[12px] font-semibold transition-transform duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                        >
                          <SFCheckmark size={11} />
                          Xác nhận đã về đủ
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Apple HIG Solid-Surface Column Filter Popover */}
      <POColumnFilterPopover
        openPopover={openPopover}
        popoverPos={popoverPos}
        popoverRef={popoverRef}
        uniqueBranches={uniqueBranches.map((b) => b.name)}
        branchFilter={branchFilter}
        setBranchFilter={setBranchFilter}
        filteredVendors={filteredVendorsForPopover.map((v) => v.name)}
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
        onlyNeedsReview={onlyNeedsReview}
        setOnlyNeedsReview={setOnlyNeedsReview}
        onClose={() => setOpenPopover(null)}
      />

      {/* Slide-Over Detail Drawer */}
      <PODetailDrawer po={selectedPo} onClose={() => setSelectedPoId(null)} />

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
            ? 'Xoá đơn PO đã chọn?'
            : `Xoá ${visibleCheckedIds.length} đơn PO đã chọn?`
        }
        itemLabel={batchDeleteItemLabel}
        description="Hành động này không thể hoàn tác. Các đơn mua hàng, danh sách mặt hàng và tệp PO gốc lưu cục bộ sẽ bị xoá vĩnh viễn."
        confirmText={
          visibleCheckedIds.length === 1
            ? 'Xác nhận xoá'
            : `Xoá ${visibleCheckedIds.length} đơn PO`
        }
        cancelText="Huỷ bỏ"
      />
    </div>
  );
};
