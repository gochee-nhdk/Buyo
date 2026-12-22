import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  SFArrowClockwise,
  SFArrowUpDocument,
  SFBellBadgeFill,
  SFCheckmark,
  SFCheckmarkCircleFill,
  SFChevronDown,
  SFChevronUp,
  SFClockFill,
  SFExclamationmarkTriangleFill,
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
import { PODesktopRow, POMobileCard, type PreparedPORow } from './POTableRow';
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

const PO_PAGE_SIZE = 40;

const formatVND = (amount: number): string =>
  `${Math.round(amount || 0).toLocaleString('vi-VN')} ₫`;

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
  const toggleUnreceivedChecked = usePOStore((s) => s.toggleUnreceivedChecked);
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
  const [checkFilter, setCheckFilter] = useState<POUnreceivedCheckFilter>('all');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [openPopover, setOpenPopover] = useState<POColumnPopoverKey | null>(null);
  const [popoverAnchorEl, setPopoverAnchorEl] = useState<HTMLElement | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(PO_PAGE_SIZE);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const isDesktop = useIsDesktop();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabTrackRef = useRef<HTMLDivElement>(null);
  const tabPillRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);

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

  const preparedRows = useMemo<PreparedPORow[]>(() => {
    return orders.map((po) => {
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
          ...itemParts,
        ].join(' ')
      );

      return {
        po,
        status,
        cleanPoNumber,
        totalQty,
        totalQtyLabel: totalQty.toLocaleString('vi-VN'),
        firstItemCode,
        firstItemName,
        deliveryDateLabel: formatISODateVi(po.deliveryDate),
        documentDateLabel: formatISODateVi(po.documentDate),
        grandTotalLabel: formatVND(po.grandTotal),
        isPending: po.status === 'scheduled' || po.status === 'partially_received',
        branchLabel,
        vendorNameTrimmed,
        searchBlob,
      };
    });
  }, [orders, todayISO]);

  const metrics = useMemo(() => {
    let dueToday = 0;
    let overdue = 0;
    let upcoming = 0;
    let needsReview = 0;
    let received = 0;
    let openValue = 0;

    for (const row of preparedRows) {
      const st = row.status;
      if (st === 'due_today') dueToday++;
      else if (st === 'overdue') overdue++;
      else if (st === 'scheduled' || st === 'partially_received') upcoming++;
      else if (st === 'received') received++;

      if (row.po.needsReview || row.po.confidence < 0.85) needsReview++;
      if (row.isPending) {
        openValue += row.po.grandTotal || 0;
      }
    }

    return { dueToday, overdue, upcoming, needsReview, received, openValue };
  }, [preparedRows]);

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
    const q = normalizeViText(vendorSearch.trim());
    if (!q) return uniqueVendors;
    return uniqueVendors.filter((v) => normalizeViText(v.name).includes(q));
  }, [uniqueVendors, vendorSearch]);

  const filterCounts = useMemo<POColumnFilterCounts>(() => {
    const next7ISO = addDaysToISO(todayISO, 7);
    const monthPrefix = todayISO.slice(0, 7);
    const counts: POColumnFilterCounts = {
      total: preparedRows.length,
      needsReview: 0,
      uncheckedPending: 0,
      checkedUnreceived: 0,
      date: {
        all: preparedRows.length,
        today: 0,
        next_7_days: 0,
        this_month: 0,
        overdue: 0,
      },
      amount: {
        all: preparedRows.length,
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

    for (let i = 0; i < preparedRows.length; i++) {
      const { po, status: st, isPending } = preparedRows[i];
      if (po.needsReview || po.confidence < 0.85) counts.needsReview++;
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
  }, [preparedRows, todayISO]);

  const activeColumnFilterCount = useMemo(() => {
    let count = 0;
    if (branchFilter !== 'all') count++;
    if (vendorFilter !== 'all') count++;
    if (datePreset !== 'all' || dateFrom || dateTo) count++;
    if (amountTier !== 'all') count++;
    if (statusFilters.length > 0) count++;
    if (checkFilter !== 'all') count++;
    if (onlyNeedsReview) count++;
    return count;
  }, [branchFilter, vendorFilter, datePreset, dateFrom, dateTo, amountTier, statusFilters, checkFilter, onlyNeedsReview]);

  const resetColumnFilters = useCallback(() => {
    setBranchFilter('all');
    setVendorFilter('all');
    setVendorSearch('');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setAmountTier('all');
    setStatusFilters([]);
    setCheckFilter('all');
    setOnlyNeedsReview(false);
    setSortKey(null);
    setSortDir('asc');
    setOpenPopover(null);
  }, []);

  const handleSetSort = useCallback((key: POSortKey | null, dir: POSortDir) => {
    React.startTransition(() => {
      setSortKey(key);
      setSortDir(dir);
    });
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

    const matched = preparedRows.filter((row) => {
      const { po, status: st } = row;
      if (activeTab === 'due_today' && st !== 'due_today') return false;
      if (activeTab === 'overdue' && st !== 'overdue') return false;
      if (activeTab === 'upcoming' && st !== 'scheduled' && st !== 'partially_received') return false;
      if (activeTab === 'needs_review' && !po.needsReview && po.confidence >= 0.85) return false;
      if (activeTab === 'received' && st !== 'received') return false;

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
      if (onlyNeedsReview && !po.needsReview && po.confidence >= 0.85) return false;

      if (!q) return true;
      return row.searchBlob.includes(q) || (Boolean(qStripped) && row.searchBlob.includes(qStripped));
    });

    if (!sortKey) return matched;

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'poNumber') {
        cmp = a.cleanPoNumber.localeCompare(b.cleanPoNumber, 'vi', { numeric: true });
      } else if (sortKey === 'vendorName') {
        cmp = a.vendorNameTrimmed.localeCompare(b.vendorNameTrimmed, 'vi');
      } else if (sortKey === 'deliveryDate') {
        cmp = (a.po.deliveryDate || '9999-99-99').localeCompare(b.po.deliveryDate || '9999-99-99');
      } else if (sortKey === 'grandTotal') {
        cmp = (a.po.grandTotal || 0) - (b.po.grandTotal || 0);
      } else if (sortKey === 'status') {
        const sa = STATUS_SORT_ORDER[a.status] ?? 9;
        const sb = STATUS_SORT_ORDER[b.status] ?? 9;
        cmp = sa - sb;
      }
      return cmp * dir;
    });
  }, [
    preparedRows,
    activeTab,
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
    onlyNeedsReview,
    sortKey,
    sortDir,
  ]);

  const filteredOrders = useMemo(() => filteredRows.map((r) => r.po), [filteredRows]);

  useEffect(() => {
    setVisibleCount(PO_PAGE_SIZE);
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
    onlyNeedsReview,
    sortKey,
    sortDir,
  ]);

  const hasMoreRows = visibleCount < filteredRows.length;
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
    setQuickBusyId(po.id);
    try {
      const nextChecked = !Boolean(po.unreceivedCheckedAt);
      await toggleUnreceivedChecked(po.id, nextChecked);
      toast.success(
        nextChecked
          ? `Đã check xác nhận chưa giao · ${stripPOPrefix(po.poNumber)}`
          : `Đã bỏ đánh dấu chưa giao · ${stripPOPrefix(po.poNumber)}`
      );
    } catch {
      toast.error('Không thể cập nhật trạng thái kiểm tra');
    } finally {
      setQuickBusyId(null);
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
        className={cn(
          'relative overflow-hidden rounded-[22px] border border-dashed px-5 py-4 transition-[border-color,background-color,box-shadow] duration-micro ease-smooth',
          isDragOver
            ? 'border-[#0071e3] bg-[#0071e3]/[0.055] dark:bg-[#0a84ff]/[0.14] ring-[3px] ring-[#0071e3]/18 shadow-[0_14px_36px_rgba(0,113,227,0.16)]'
            : 'border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#141418] shadow-[0_4px_20px_rgba(0,0,0,0.03)] dark:shadow-[0_6px_24px_rgba(0,0,0,0.36)] hover:border-[#0071e3]/40 dark:hover:border-[#0a84ff]/40'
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
                'w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0 transition-[transform,background-color,box-shadow,color] duration-micro ease-spring',
                isDragOver
                  ? 'bg-[#0071e3] text-white scale-[1.06] shadow-[0_8px_20px_rgba(0,113,227,0.32)]'
                  : 'bg-[#0071e3]/[0.09] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#5ac8fa]'
              )}
            >
              {isUploading ? (
                <SFArrowClockwise size={19} className="animate-spin" />
              ) : (
                <SFTrayAndArrowUp size={19} />
              )}
            </div>
            <div className="min-w-0 text-center sm:text-left">
              <div className="text-[14.5px] font-bold tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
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

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-9.5 px-4.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13px] font-semibold tracking-[-0.01em] shrink-0 shadow-[0_3px_10px_rgba(0,113,227,0.24)] hover:shadow-[0_6px_16px_rgba(0,113,227,0.32)] transition-[background-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
          >
            <SFArrowUpDocument size={14} />
            Chọn tệp PO
          </button>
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
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-2.5">
        {/* Segmented Filter Control with 120fps Apple Spring Pill */}
        <div className="shrink-0 max-w-full overflow-x-auto scrollbar-none">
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
                  onClick={() => React.startTransition(() => setActiveTab(tab.id))}
                  className={cn(
                    'relative z-10 inline-flex items-center gap-1.5 px-3 h-8 rounded-full text-[12.5px] whitespace-nowrap transition-[color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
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
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 2xl:shrink-0">
          <div className="relative flex-1 min-w-[200px] sm:max-w-[340px] 2xl:w-64 2xl:flex-none">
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
              className="inline-flex items-center gap-1.5 h-9.5 px-3.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[12.5px] font-semibold whitespace-nowrap shrink-0 shadow-[0_2px_8px_rgba(225,29,72,0.24)] transition-[background-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] disabled:opacity-60 cursor-pointer"
            >
              <SFTrash size={13} />
              Xoá ({visibleCheckedIds.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => setReminderModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-9.5 px-3.5 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.12] hover:border-black/[0.16] dark:hover:border-white/[0.2] hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e] text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap shrink-0 shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-[background-color,border-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
          >
            <SFBellBadgeFill size={14} className="text-amber-500" />
            Nhắc giao hàng
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 h-9.5 px-3.5 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.12] hover:border-black/[0.16] dark:hover:border-white/[0.2] hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e] text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap shrink-0 shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-[background-color,border-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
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
        checkFilter={checkFilter}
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
        onClearCheckFilter={() => setCheckFilter('all')}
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
            {isDesktop ? (
              <div className="overflow-x-auto scrollbar-thin">
                <table className="w-full text-left border-collapse text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                <thead className="bg-[#f8f8fa] dark:bg-[#19191f] border-b border-black/[0.06] dark:border-white/[0.08] text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] select-none">
                  <tr>
                    <th className="w-11 min-w-[44px] pl-4 pr-2 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleChecked}
                        onChange={handleToggleCheckAll}
                        aria-label="Chọn tất cả đơn PO"
                        className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 align-middle"
                      />
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        data-po-filter-trigger="true"
                        onClick={(e) => handleOpenColumnPopover(e, 'branch')}
                        aria-expanded={openPopover === 'branch'}
                        className={cn(
                          'inline-flex items-center gap-1.5 py-1 px-2 -ml-2 rounded-[9px] font-bold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
                          openPopover === 'branch' || branchFilter !== 'all' || onlyNeedsReview || sortKey === 'poNumber'
                            ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                        )}
                      >
                        <span>Số PO</span>
                        {(branchFilter !== 'all' || onlyNeedsReview) && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                        {sortKey === 'poNumber' && sortDir === 'asc' ? (
                          <SFChevronUp size={9.5} />
                        ) : (
                          <SFChevronDown
                            size={9.5}
                            className={cn(
                              'transition-transform duration-micro ease-spring',
                              openPopover === 'branch' ? 'rotate-180' : sortKey === 'poNumber' ? '' : 'opacity-45'
                            )}
                          />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        data-po-filter-trigger="true"
                        onClick={(e) => handleOpenColumnPopover(e, 'vendor')}
                        aria-expanded={openPopover === 'vendor'}
                        className={cn(
                          'inline-flex items-center gap-1.5 py-1 px-2 -ml-2 rounded-[9px] font-bold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
                          openPopover === 'vendor' || vendorFilter !== 'all' || sortKey === 'vendorName'
                            ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                        )}
                      >
                        <span>Nhà Cung Cấp</span>
                        {vendorFilter !== 'all' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                        {sortKey === 'vendorName' && sortDir === 'asc' ? (
                          <SFChevronUp size={9.5} />
                        ) : (
                          <SFChevronDown
                            size={9.5}
                            className={cn(
                              'transition-transform duration-micro ease-spring',
                              openPopover === 'vendor' ? 'rotate-180' : sortKey === 'vendorName' ? '' : 'opacity-45'
                            )}
                          />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        data-po-filter-trigger="true"
                        onClick={(e) => handleOpenColumnPopover(e, 'deliveryDate')}
                        aria-expanded={openPopover === 'deliveryDate'}
                        className={cn(
                          'inline-flex items-center gap-1.5 py-1 px-2 -ml-2 rounded-[9px] font-bold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
                          openPopover === 'deliveryDate' || datePreset !== 'all' || Boolean(dateFrom || dateTo) || sortKey === 'deliveryDate'
                            ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                        )}
                      >
                        <span>Ngày Giao</span>
                        {(datePreset !== 'all' || Boolean(dateFrom || dateTo)) && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                        {sortKey === 'deliveryDate' && sortDir === 'asc' ? (
                          <SFChevronUp size={9.5} />
                        ) : (
                          <SFChevronDown
                            size={9.5}
                            className={cn(
                              'transition-transform duration-micro ease-spring',
                              openPopover === 'deliveryDate' ? 'rotate-180' : sortKey === 'deliveryDate' ? '' : 'opacity-45'
                            )}
                          />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Mặt Hàng & Mã Hàng</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap text-right">
                      <button
                        type="button"
                        data-po-filter-trigger="true"
                        onClick={(e) => handleOpenColumnPopover(e, 'grandTotal')}
                        aria-expanded={openPopover === 'grandTotal'}
                        className={cn(
                          'inline-flex items-center justify-end gap-1.5 py-1 px-2 -mr-2 rounded-[9px] font-bold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
                          openPopover === 'grandTotal' || amountTier !== 'all' || sortKey === 'grandTotal'
                            ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                        )}
                      >
                        <span>Tổng Tiền Hàng</span>
                        {amountTier !== 'all' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                        {sortKey === 'grandTotal' && sortDir === 'asc' ? (
                          <SFChevronUp size={9.5} />
                        ) : (
                          <SFChevronDown
                            size={9.5}
                            className={cn(
                              'transition-transform duration-micro ease-spring',
                              openPopover === 'grandTotal' ? 'rotate-180' : sortKey === 'grandTotal' ? '' : 'opacity-45'
                            )}
                          />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        data-po-filter-trigger="true"
                        onClick={(e) => handleOpenColumnPopover(e, 'status')}
                        aria-expanded={openPopover === 'status'}
                        className={cn(
                          'inline-flex items-center gap-1.5 py-1 px-2 -ml-2 rounded-[9px] font-bold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
                          openPopover === 'status' || statusFilters.length > 0 || checkFilter !== 'all' || sortKey === 'status'
                            ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                        )}
                      >
                        <span>Trạng Thái</span>
                        {(statusFilters.length > 0 || checkFilter !== 'all') && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                        {sortKey === 'status' && sortDir === 'asc' ? (
                          <SFChevronUp size={9.5} />
                        ) : (
                          <SFChevronDown
                            size={9.5}
                            className={cn(
                              'transition-transform duration-micro ease-spring',
                              openPopover === 'status' ? 'rotate-180' : sortKey === 'status' ? '' : 'opacity-45'
                            )}
                          />
                        )}
                      </button>
                    </th>
                    <th className="sticky right-0 z-20 py-2.5 px-3 whitespace-nowrap text-right bg-[#f8f8fa] dark:bg-[#19191f] border-l border-black/[0.06] dark:border-white/[0.08]">Thao Tác</th>
                  </tr>
                </thead>
                  <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                    {visibleRows.map((row) => (
                      <PODesktopRow
                        key={row.po.id}
                        row={row}
                        checked={checkedIds.has(row.po.id)}
                        isBusy={quickBusyId === row.po.id}
                        onSelect={handleSelectPo}
                        onToggleCheck={handleToggleCheck}
                        onQuickMarkReceived={handleQuickMarkReceived}
                        onToggleUnreceivedChecked={handleToggleUnreceivedChecked}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                {visibleRows.map((row) => (
                  <POMobileCard
                    key={row.po.id}
                    row={row}
                    checked={checkedIds.has(row.po.id)}
                    isBusy={quickBusyId === row.po.id}
                    onSelect={handleSelectPo}
                    onToggleCheck={handleToggleCheck}
                    onQuickMarkReceived={handleQuickMarkReceived}
                    onToggleUnreceivedChecked={handleToggleUnreceivedChecked}
                  />
                ))}
              </div>
            )}
            {hasMoreRows && (
              <div
                ref={loadMoreRef}
                className="py-3 px-4 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center justify-center bg-[#fafafa] dark:bg-[#17171c]"
              >
                <button
                  type="button"
                  onClick={() =>
                    setVisibleCount((prev) => Math.min(prev + PO_PAGE_SIZE, filteredRows.length))
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-black/[0.05] dark:bg-white/[0.09] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                >
                  Hiển thị thêm ({visibleRows.length}/{filteredRows.length} đơn PO)
                </button>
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
