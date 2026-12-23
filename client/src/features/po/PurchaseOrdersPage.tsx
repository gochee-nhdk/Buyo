import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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
  ZaloLogo,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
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
import { QuickCopyChip } from './QuickCopyChip';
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
const SUPPLIER_GROUP_ROW_LIMIT = 6;

const formatVND = (amount: number): string =>
  `${Math.round(amount || 0).toLocaleString('vi-VN')} ₫`;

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

interface SupplierPOGroup {
  key: string;
  vendorCode: string;
  vendorName: string;
  rows: PreparedPORow[];
  overdueCount: number;
  uncheckedCount: number;
  pendingCount: number;
  totalValue: number;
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
  const [viewMode, setViewMode] = useState<POViewMode>('list');
  const [vendorExpandOverride, setVendorExpandOverride] = useState<Record<string, boolean>>({});
  const [expandedVendorAllRows, setExpandedVendorAllRows] = useState<Set<string>>(new Set());
  const [visibleGroupCount, setVisibleGroupCount] = useState<number>(SUPPLIER_GROUP_PAGE_SIZE);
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
  const deferredActiveTab = useDeferredValue(activeTab);
  const deferredViewMode = useDeferredValue(viewMode);
  const deferredSortKey = useDeferredValue(sortKey);
  const deferredSortDir = useDeferredValue(sortDir);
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

  // Support deep link ?po=<id> without subscribing to React Router LocationContext (prevents hidden-route re-renders)
  useEffect(() => {
    if (!isActive || !routeSearch) return;
    const params = new URLSearchParams(routeSearch);
    const poParam = params.get('po');
    if (poParam && orders.some((o) => o.id === poParam)) {
      setSelectedPoId(poParam);
      params.delete('po');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, [isActive, routeSearch, orders]);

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
        overdueDays: status === 'overdue' ? calcOverdueDays(po.deliveryDate, todayISO) : 0,
        branchLabel,
        vendorNameTrimmed,
        searchBlob,
      };
    });
  }, [orders, todayISO]);

  const metrics = useMemo(() => {
    let actionNeeded = 0;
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

      const isReview = row.po.needsReview || row.po.confidence < 0.85;
      if (isReview) needsReview++;
      if (row.isPending || isReview) actionNeeded++;
      if (row.isPending) {
        openValue += row.po.grandTotal || 0;
      }
    }

    return { actionNeeded, dueToday, overdue, upcoming, needsReview, received, openValue };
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

    const matched = preparedRows.filter((row) => {
      const { po, status: st } = row;
      if (deferredActiveTab === 'action_needed' && !row.isPending && !po.needsReview && po.confidence >= 0.85) return false;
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
      if (onlyNeedsReview && !po.needsReview && po.confidence >= 0.85) return false;

      if (!q) return true;
      return row.searchBlob.includes(q) || (Boolean(qStripped) && row.searchBlob.includes(qStripped));
    });

    if (!deferredSortKey) return matched;

    const dir = deferredSortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      let cmp = 0;
      if (deferredSortKey === 'poNumber') {
        cmp = a.cleanPoNumber.localeCompare(b.cleanPoNumber, 'vi', { numeric: true });
      } else if (deferredSortKey === 'vendorName') {
        cmp = a.vendorNameTrimmed.localeCompare(b.vendorNameTrimmed, 'vi');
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
    preparedRows,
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
    onlyNeedsReview,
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
      const nextChecked = !po.unreceivedCheckedAt;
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

  const supplierGroups = useMemo<SupplierPOGroup[]>(() => {
    if (deferredViewMode !== 'supplier') return [];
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
        a.vendorName.localeCompare(b.vendorName, 'vi')
    );
  }, [filteredRows, deferredViewMode]);

  const hasMoreGroups = deferredViewMode === 'supplier' && visibleGroupCount < supplierGroups.length;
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

  const handleToggleVendorAllRows = useCallback((key: string) => {
    setExpandedVendorAllRows((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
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

  return (
    <div
      className="relative max-w-[1440px] mx-auto space-y-3"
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

      {/* Full-Page Solid-Surface Drag & Drop Overlay (only visible while dragging files) */}
      {isDragOver && orders.length > 0 && (
        <div className="fixed inset-4 z-50 rounded-[24px] border-2 border-dashed border-[#0071e3] bg-white/95 dark:bg-[#141418]/95 shadow-[0_24px_64px_rgba(0,113,227,0.22)] flex flex-col items-center justify-center gap-3 pointer-events-none apple-popover-enter">
          <div className="w-14 h-14 rounded-2xl bg-[#0071e3] text-white flex items-center justify-center shadow-[0_10px_28px_rgba(0,113,227,0.35)]">
            <SFTrayAndArrowUp size={26} />
          </div>
          <div className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
            Thả tệp PO vào đây để quét ngay
          </div>
          <div className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6]">
            Hỗ trợ hàng loạt tệp PDF và ảnh chụp (JPG, PNG, WEBP) · Tự động tách NCC, số PO, ngày giao & mặt hàng
          </div>
        </div>
      )}

      {/* Borderless Apple HIG 2027 Solid-Surface Metric Bento Cards (Zero borders, tonal depth + spring physics) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          aria-pressed={activeTab === 'due_today'}
          onClick={() => setActiveTab((prev) => (prev === 'due_today' ? 'all' : 'due_today'))}
          className={cn(
            'group relative transform-gpu flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-3.5 py-3 sm:px-4 sm:py-3 rounded-[20px] border-0 text-left select-none touch-manipulation cursor-pointer min-w-0 transition-[transform,background-color,box-shadow] duration-hover ease-spring hover:-translate-y-[1.5px] active:scale-[0.97] active:translate-y-0 active:duration-press',
            activeTab === 'due_today'
              ? 'bg-[#fff4e5] dark:bg-[#2d2214] shadow-[0_8px_22px_-8px_rgba(245,158,11,0.34),0_2px_6px_-1px_rgba(245,158,11,0.12)] dark:shadow-[0_10px_26px_-6px_rgba(0,0,0,0.65)]'
              : 'bg-white dark:bg-[#1c1c20] shadow-[0_2px_10px_-2px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.52),0_1px_3px_rgba(0,0,0,0.32)] hover:bg-[#fafbfd] dark:hover:bg-[#24242a] hover:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.10),0_2px_6px_-1px_rgba(0,0,0,0.04)] dark:hover:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.68)]'
          )}
        >
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 w-full sm:w-auto">
            <span
              className={cn(
                'w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 transition-[transform,background-color,color,box-shadow] duration-hover ease-spring group-hover:scale-[1.08] group-active:scale-95',
                activeTab === 'due_today'
                  ? 'bg-amber-500 text-white shadow-[0_2px_8px_rgba(245,158,11,0.36)]'
                  : 'bg-amber-500/14 text-amber-600 dark:text-amber-400'
              )}
            >
              <SFClockFill size={13.5} />
            </span>
            <span className="text-[12px] sm:text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.01em] truncate">
              Giao hôm nay
            </span>
          </div>
          <span className="text-[20px] font-bold tracking-tight tabular-nums text-amber-600 dark:text-amber-400 leading-none shrink-0 pl-0.5 sm:pl-0 transition-transform duration-hover ease-spring group-hover:scale-[1.04] origin-left sm:origin-right">
            {metrics.dueToday}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'overdue'}
          onClick={() => setActiveTab((prev) => (prev === 'overdue' ? 'all' : 'overdue'))}
          className={cn(
            'group relative transform-gpu flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-3.5 py-3 sm:px-4 sm:py-3 rounded-[20px] border-0 text-left select-none touch-manipulation cursor-pointer min-w-0 transition-[transform,background-color,box-shadow] duration-hover ease-spring hover:-translate-y-[1.5px] active:scale-[0.97] active:translate-y-0 active:duration-press',
            activeTab === 'overdue'
              ? 'bg-[#ffecef] dark:bg-[#2e171c] shadow-[0_8px_22px_-8px_rgba(244,63,94,0.32),0_2px_6px_-1px_rgba(244,63,94,0.12)] dark:shadow-[0_10px_26px_-6px_rgba(0,0,0,0.65)]'
              : 'bg-white dark:bg-[#1c1c20] shadow-[0_2px_10px_-2px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.52),0_1px_3px_rgba(0,0,0,0.32)] hover:bg-[#fafbfd] dark:hover:bg-[#24242a] hover:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.10),0_2px_6px_-1px_rgba(0,0,0,0.04)] dark:hover:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.68)]'
          )}
        >
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 w-full sm:w-auto">
            <span
              className={cn(
                'w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 transition-[transform,background-color,color,box-shadow] duration-hover ease-spring group-hover:scale-[1.08] group-active:scale-95',
                activeTab === 'overdue'
                  ? 'bg-rose-500 text-white shadow-[0_2px_8px_rgba(244,63,94,0.36)]'
                  : 'bg-rose-500/14 text-rose-600 dark:text-rose-400'
              )}
            >
              <SFExclamationmarkTriangleFill size={13.5} />
            </span>
            <span className="text-[12px] sm:text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.01em] truncate">
              Quá hạn chưa về
            </span>
          </div>
          <span className="text-[20px] font-bold tracking-tight tabular-nums text-rose-600 dark:text-rose-400 leading-none shrink-0 pl-0.5 sm:pl-0 transition-transform duration-hover ease-spring group-hover:scale-[1.04] origin-left sm:origin-right">
            {metrics.overdue}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'upcoming'}
          onClick={() => setActiveTab((prev) => (prev === 'upcoming' ? 'all' : 'upcoming'))}
          className={cn(
            'group relative transform-gpu flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-3.5 py-3 sm:px-4 sm:py-3 rounded-[20px] border-0 text-left select-none touch-manipulation cursor-pointer min-w-0 transition-[transform,background-color,box-shadow] duration-hover ease-spring hover:-translate-y-[1.5px] active:scale-[0.97] active:translate-y-0 active:duration-press',
            activeTab === 'upcoming'
              ? 'bg-[#eaf4ff] dark:bg-[#142538] shadow-[0_8px_22px_-8px_rgba(0,113,227,0.32),0_2px_6px_-1px_rgba(0,113,227,0.12)] dark:shadow-[0_10px_26px_-6px_rgba(0,0,0,0.65)]'
              : 'bg-white dark:bg-[#1c1c20] shadow-[0_2px_10px_-2px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.52),0_1px_3px_rgba(0,0,0,0.32)] hover:bg-[#fafbfd] dark:hover:bg-[#24242a] hover:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.10),0_2px_6px_-1px_rgba(0,0,0,0.04)] dark:hover:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.68)]'
          )}
        >
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 w-full sm:w-auto">
            <span
              className={cn(
                'w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 transition-[transform,background-color,color,box-shadow] duration-hover ease-spring group-hover:scale-[1.08] group-active:scale-95',
                activeTab === 'upcoming'
                  ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white shadow-[0_2px_8px_rgba(0,113,227,0.36)]'
                  : 'bg-[#0071e3]/12 text-[#0071e3] dark:text-[#4da6ff]'
              )}
            >
              <SFShippingboxFill size={13.5} />
            </span>
            <span className="text-[12px] sm:text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.01em] truncate">
              Chờ giao hàng
            </span>
          </div>
          <span className="text-[20px] font-bold tracking-tight tabular-nums text-[#0071e3] dark:text-[#4da6ff] leading-none shrink-0 pl-0.5 sm:pl-0 transition-transform duration-hover ease-spring group-hover:scale-[1.04] origin-left sm:origin-right">
            {metrics.upcoming}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'action_needed'}
          onClick={() => setActiveTab((prev) => (prev === 'action_needed' ? 'all' : 'action_needed'))}
          title="Nhấn để lọc tất cả đơn đang chờ xử lý"
          className={cn(
            'group relative transform-gpu flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 px-3.5 py-3 sm:px-4 sm:py-3 rounded-[20px] border-0 text-left select-none touch-manipulation cursor-pointer min-w-0 transition-[transform,background-color,box-shadow] duration-hover ease-spring hover:-translate-y-[1.5px] active:scale-[0.97] active:translate-y-0 active:duration-press',
            activeTab === 'action_needed'
              ? 'bg-[#e9f9f0] dark:bg-[#142b20] shadow-[0_8px_22px_-8px_rgba(16,185,129,0.32),0_2px_6px_-1px_rgba(16,185,129,0.12)] dark:shadow-[0_10px_26px_-6px_rgba(0,0,0,0.65)]'
              : 'bg-white dark:bg-[#1c1c20] shadow-[0_2px_10px_-2px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.52),0_1px_3px_rgba(0,0,0,0.32)] hover:bg-[#fafbfd] dark:hover:bg-[#24242a] hover:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.10),0_2px_6px_-1px_rgba(0,0,0,0.04)] dark:hover:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.68)]'
          )}
        >
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 w-full sm:w-auto">
            <span
              className={cn(
                'w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 transition-[transform,background-color,color,box-shadow] duration-hover ease-spring group-hover:scale-[1.08] group-active:scale-95',
                activeTab === 'action_needed'
                  ? 'bg-emerald-500 text-white shadow-[0_2px_8px_rgba(16,185,129,0.36)]'
                  : 'bg-emerald-500/14 text-emerald-600 dark:text-emerald-400'
              )}
            >
              <SFCheckmarkCircleFill size={13.5} />
            </span>
            <span className="text-[12px] sm:text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.01em] truncate">
              Giá trị chờ giao
            </span>
          </div>
          <span className="text-[14.5px] sm:text-[15.5px] xl:text-[16.5px] font-bold tracking-tight tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] leading-none whitespace-nowrap max-w-full truncate pl-0.5 sm:pl-0 transition-transform duration-hover ease-spring group-hover:scale-[1.03] origin-left sm:origin-right">
            {formatVND(metrics.openValue)}
          </span>
        </button>
      </div>

      {/* Full Bulk PO Dropzone shown inline ONLY when workspace is empty */}
      {orders.length === 0 && (
        <div
          className={cn(
            'relative overflow-hidden rounded-[20px] border border-dashed px-5 py-4 transition-[border-color,background-color,box-shadow] duration-micro ease-smooth',
            isDragOver
              ? 'border-[#0071e3] bg-[#0071e3]/[0.055] dark:bg-[#0a84ff]/[0.14] ring-[3px] ring-[#0071e3]/18 shadow-[0_14px_36px_rgba(0,113,227,0.16)]'
              : 'border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#141418] shadow-[0_4px_20px_rgba(0,0,0,0.03)] dark:shadow-[0_6px_24px_rgba(0,0,0,0.36)] hover:border-[#0071e3]/40 dark:hover:border-[#0a84ff]/40'
          )}
        >
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={cn(
                  'w-10 h-10 rounded-[13px] flex items-center justify-center shrink-0 transition-[transform,background-color,box-shadow,color] duration-micro ease-spring',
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
                    <kbd className="px-1.5 py-0.5 rounded-[6px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] text-[10px] font-semibold font-sans text-[#1d1d1f] dark:text-[#f5f5f7]">
                      Ctrl+V
                    </kbd>
                    <span>dán ảnh nhanh</span>
                  </span>
                </div>
              </div>
            </div>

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
      )}

      {/* Live Streaming Upload Progress Strip (visible only while uploading or reviewing recent batch) */}
      {uploadQueue.length > 0 && (
        <div className="px-4 py-3 rounded-[18px] bg-white dark:bg-[#141418] border border-black/[0.06] dark:border-white/[0.09] shadow-[0_2px_10px_rgba(0,0,0,0.03)] space-y-2 animate-fade-in-up">
          <div className="flex items-center justify-between text-[12px]">
            <div className="inline-flex items-center gap-2">
              {isUploading && <SFArrowClockwise size={13} className="animate-spin text-[#0071e3]" />}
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
          <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto scrollbar-thin">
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
        </div>
      )}

      {/* Tier 1 Toolbar: Smart Filter Tabs + Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
        {/* Segmented Filter Control - 1:1 synced with SegmentedNavigation (Settings & Workspace) */}
        <div className="shrink-0 max-w-full overflow-x-auto scrollbar-none py-0.5">
          <div
            ref={tabTrackRef}
            role="tablist"
            aria-label="Lọc trạng thái đơn mua hàng"
            className="liquid-glass-segmented-track touch-manipulation p-1 inline-flex items-center self-start shrink-0 relative select-none"
          >
            <div
              ref={tabPillRef}
              aria-hidden="true"
              className="absolute inset-y-1 left-0 rounded-pill pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring before:content-[''] before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/85 before:to-transparent before:opacity-80 dark:before:via-white/35"
            />
            {FILTER_TABS.map((tab) => {
              const count =
                tab.id === 'all'
                  ? orders.length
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
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-tab-id={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] items-center justify-center gap-1.5 whitespace-nowrap rounded-pill px-2.5 sm:px-3 text-[12.5px] leading-none select-none cursor-pointer active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
                    active
                      ? 'font-semibold text-fm-accent dark:text-white'
                      : 'font-medium text-fm-textSecondary hover:text-fm-textPrimary hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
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
                        tab.id === 'overdue'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : tab.id === 'due_today'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : tab.id === 'action_needed'
                          ? 'bg-[#0071e3]/14 text-[#0066cc] dark:text-[#64b5ff]'
                          : active
                          ? 'bg-black/[0.07] dark:bg-white/16 text-[#1d1d1f] dark:text-white'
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

        {/* Primary Right Action Buttons - 1:1 synced with UnifiedWorkspacePage Button design system */}
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          {visibleCheckedIds.length > 0 && (
            <Button
              variant="danger"
              size="sm"
              disabled={isBatchDeleting}
              onClick={() => setConfirmBatchDeleteOpen(true)}
              className="h-[38px] px-3.5 rounded-full text-[13px] leading-none font-semibold whitespace-nowrap shrink-0"
              icon={<SFTrash size={13.5} />}
            >
              Xoá ({visibleCheckedIds.length})
            </Button>
          )}

          <Button
            variant="liquiGlass"
            size="sm"
            onClick={() => setReminderModalOpen(true)}
            className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
            icon={<SFBellBadgeFill size={14} className="text-amber-500" />}
          >
            Nhắc giao
          </Button>

          <Button
            variant="liquiGlass"
            size="sm"
            onClick={handleExportExcel}
            className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
            icon={<SFTablecells size={14} className="text-emerald-600 dark:text-emerald-400" />}
          >
            Xuất Excel
          </Button>

          {orders.length > 0 && (
            <Button
              variant="primary"
              disabled={isUploading}
              loading={isUploading}
              onClick={() => fileInputRef.current?.click()}
              title="Chọn tệp PDF/ảnh PO, kéo thả vào màn hình hoặc nhấn Ctrl+V để dán ảnh nhanh"
              className="h-[38px] px-4 rounded-full text-[13px] leading-none font-semibold shadow-sm whitespace-nowrap shrink-0"
              icon={!isUploading ? <SFArrowUpDocument size={14} /> : undefined}
            >
              {isUploading ? `${uploadDoneCount}/${uploadQueue.length}` : 'Nhập PO'}
            </Button>
          )}
        </div>
      </div>

      {/* Tier 2 Productivity Bar - 1:1 synced with WorkspaceSearchBar (glass-material + glass-input + '/' shortcut + liquid-lens-pill) */}
      <div className="relative z-sticky glass-material rounded-[20px] p-3 sm:p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 shadow-xs">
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
              className="glass-input w-full text-[16px] sm:text-[13px] rounded-full pl-9 pr-9 py-2 placeholder:text-[#86868b]"
            />
            {searchQuery ? (
              <CloseButton
                onClick={() => setSearchQuery('')}
                size="xs"
                className="absolute right-2.5 inset-y-0 my-auto"
                label="Xoá từ khoá tìm kiếm"
                title="Xoá"
              />
            ) : (
              <kbd
                aria-hidden="true"
                className="hidden md:inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-mono rounded-md bg-black/[0.04] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.1] text-[#86868b] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                'h-9 inline-flex items-center gap-2 px-3.5 rounded-full text-[12.5px] font-medium whitespace-nowrap transform-gpu transition-[transform,opacity,background-color,border-color,color] duration-140 ease-spring active:duration-75 hover:scale-[1.015] active:scale-[0.96] cursor-pointer select-none touch-manipulation',
                checkFilter === 'unchecked'
                  ? 'fm-tinted-pill-surface font-semibold'
                  : 'liquid-lens-pill text-[#1d1d1f] dark:text-[#f5f5f7]'
              )}
            >
              <SFClockFill
                size={13}
                className={checkFilter === 'unchecked' ? 'text-[#0071e3] dark:text-[#2997ff]' : 'text-[#8e8e93]'}
              />
              <span>Chưa check</span>
              {filterCounts.uncheckedPending > 0 && (
                <span
                  className={cn(
                    'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                    checkFilter === 'unchecked'
                      ? 'bg-[#0071e3]/15 dark:bg-[#2997ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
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
            {deferredViewMode === 'supplier'
              ? `${supplierGroups.length} NCC · ${filteredRows.length} đơn`
              : `${filteredRows.length}/${orders.length} đơn PO`}
          </span>
          {deferredViewMode === 'supplier' && supplierGroups.length > 0 && (
            <button
              type="button"
              onClick={handleCollapseAllVendors}
              className="hidden sm:inline-flex items-center h-9 px-3 rounded-full liquid-lens-pill text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] transform-gpu transition-[transform,background-color,color] duration-140 ease-spring active:duration-75 hover:scale-[1.015] active:scale-[0.96] cursor-pointer whitespace-nowrap select-none"
            >
              Thu gọn tất cả
            </button>
          )}

          {/* View Mode Switcher - 1:1 synced with SegmentedNavigation (Settings & Workspace) */}
          <div
            ref={viewTrackRef}
            role="tablist"
            aria-label="Chế độ hiển thị danh sách PO"
            className="liquid-glass-segmented-track touch-manipulation p-1 inline-flex items-center shrink-0 relative select-none"
          >
            <div
              ref={viewPillRef}
              aria-hidden="true"
              className="absolute inset-y-1 left-0 rounded-pill pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring before:content-[''] before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/85 before:to-transparent before:opacity-80 dark:before:via-white/35"
            />
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              data-tab-id="list"
              onClick={() => setViewMode('list')}
              className={cn(
                'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] items-center justify-center rounded-pill px-3 text-[12.5px] leading-none select-none cursor-pointer whitespace-nowrap active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
                viewMode === 'list'
                  ? 'font-semibold text-fm-accent dark:text-white'
                  : 'font-medium text-fm-textSecondary hover:text-fm-textPrimary hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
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
              onClick={() => setViewMode('supplier')}
              className={cn(
                'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] items-center justify-center rounded-pill px-3 text-[12.5px] leading-none select-none cursor-pointer whitespace-nowrap active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
                viewMode === 'supplier'
                  ? 'font-semibold text-fm-accent dark:text-white'
                  : 'font-medium text-fm-textSecondary hover:text-fm-textPrimary hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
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
        ) : deferredViewMode === 'supplier' ? (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            {visibleSupplierGroups.map((group, groupIdx) => {
              const isExpanded = isVendorGroupExpanded(group.key, groupIdx);
              const showAllVendorRows = expandedVendorAllRows.has(group.key);
              const displayedGroupRows = showAllVendorRows
                ? group.rows
                : group.rows.slice(0, SUPPLIER_GROUP_ROW_LIMIT);
              const hiddenVendorRowCount = group.rows.length - displayedGroupRows.length;
              return (
                <div
                  key={group.key}
                  className="bg-white dark:bg-[#141418] [content-visibility:auto] [contain-intrinsic-size:auto_56px]"
                >
                  <div className="px-3 sm:px-3.5 py-2.5 bg-[#f8f8fa] dark:bg-[#19191f] hover:bg-[#f2f2f7] dark:hover:bg-[#262630] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-2.5 transition-colors duration-micro select-none">
                    <div className="flex items-start sm:items-center gap-2 min-w-0 sm:flex-1">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Thu gọn ${group.vendorName}` : `Mở rộng ${group.vendorName}`}
                        onClick={() => handleToggleVendorGroup(group.key, isExpanded)}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[#1d1d1f] dark:hover:text-white transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 shrink-0 cursor-pointer mt-0.5 sm:mt-0"
                      >
                        <SFChevronDown
                          size={11}
                          className={cn(
                            'transition-transform duration-200 ease-spring',
                            !isExpanded && '-rotate-90'
                          )}
                        />
                      </button>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          {group.vendorCode && (
                            <QuickCopyChip
                              value={group.vendorCode}
                              label="mã NCC"
                              size="sm"
                              alwaysShowIcon
                              className="!ml-0 px-2 py-0.5 rounded-[7px] bg-black/[0.05] dark:bg-white/[0.09] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] shrink-0"
                            />
                          )}
                          <button
                            type="button"
                            data-no-motion
                            aria-expanded={isExpanded}
                            onClick={() => handleToggleVendorGroup(group.key, isExpanded)}
                            className="min-w-0 flex-1 py-0.5 text-left bg-transparent border-0 outline-none focus:outline-none cursor-pointer"
                          >
                            <span className="block text-[13.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] line-clamp-2 sm:truncate">
                              {group.vendorName}
                            </span>
                          </button>
                        </div>
                        <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                          <span className="px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.09] text-[11px] font-semibold text-[#555558] dark:text-[#d1d1d6] tabular-nums shrink-0">
                            {group.rows.length} đơn
                          </span>
                          {group.overdueCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-500/14 text-rose-600 dark:text-rose-400 text-[11px] font-semibold tabular-nums shrink-0">
                              {group.overdueCount} quá hạn
                            </span>
                          )}
                          {group.uncheckedCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/14 text-amber-700 dark:text-amber-300 text-[11px] font-semibold tabular-nums shrink-0">
                              {group.uncheckedCount} chưa check
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-9 sm:pl-0">
                      <span className="text-[13px] font-bold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                        {formatVND(group.totalValue)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => void handleCopySupplierZalo(e, group)}
                        title="Sao chép danh sách các đơn PO chờ giao của NCC này để gửi Zalo"
                        className="inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-full text-[11.5px] font-semibold bg-[#0068ff]/10 dark:bg-[#0a84ff]/18 text-[#0068ff] dark:text-[#64b5ff] hover:bg-[#0068ff] hover:text-white transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                      >
                        <ZaloLogo size={13} />
                        <span>Nhắc Zalo</span>
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="page-glide-enter">
                      {isDesktop ? (
                        <div className="overflow-x-auto scrollbar-thin border-t border-black/[0.05] dark:border-white/[0.07]">
                          <table className="w-full text-left border-collapse text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                            <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                              {displayedGroupRows.map((row) => (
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
                        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08] border-t border-black/[0.05] dark:border-white/[0.07]">
                          {displayedGroupRows.map((row) => (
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
                      {(hiddenVendorRowCount > 0 || (showAllVendorRows && group.rows.length > SUPPLIER_GROUP_ROW_LIMIT)) && (
                        <div className="px-4 py-2 border-t border-black/[0.04] dark:border-white/[0.06] bg-[#fafafc] dark:bg-[#16161b] flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() => handleToggleVendorAllRows(group.key)}
                            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[12px] font-semibold text-[#0071e3] dark:text-[#64b5ff] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                          >
                            {hiddenVendorRowCount > 0
                              ? `Xem thêm ${hiddenVendorRowCount} đơn của NCC này`
                              : 'Thu gọn bớt đơn'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {hasMoreGroups && (
              <div
                ref={loadMoreGroupsRef}
                className="px-4 py-3.5 flex items-center justify-center gap-3 bg-[#f8f8fa] dark:bg-[#19191f]"
              >
                <span className="text-[12px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                  Đang hiển thị {visibleSupplierGroups.length}/{supplierGroups.length} nhà cung cấp
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setVisibleGroupCount((prev) =>
                      Math.min(prev + SUPPLIER_GROUP_PAGE_SIZE, supplierGroups.length)
                    )
                  }
                  className="inline-flex items-center h-7.5 px-3 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/18 dark:hover:bg-[#0a84ff]/28 text-[12px] font-semibold text-[#0071e3] dark:text-[#64b5ff] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                >
                  Tải thêm {Math.min(SUPPLIER_GROUP_PAGE_SIZE, supplierGroups.length - visibleSupplierGroups.length)} NCC
                </button>
              </div>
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
                    <th className="sticky right-0 z-20 py-2.5 px-4 whitespace-nowrap text-center bg-[#f8f8fa] dark:bg-[#19191f] border-l border-black/[0.06] dark:border-white/[0.08]">Thao Tác</th>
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
});
PurchaseOrdersPage.displayName = 'PurchaseOrdersPage';
