import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SFCalendar,
  SFCheckmark,
  SFChevronLeft,
  SFChevronRight,
  SFMagnifyingglass,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { zIndexTokens } from '@/lib/designTokens';
import { motionTokens } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { addDaysToISO, formatISODateVi, getVietnamTodayISO } from '@/services/poParser';
import type { POComputedStatus } from '@/types/po';
import type {
  POAmountTier,
  PODatePreset,
  POSortDir,
  POSortKey,
  POUnreceivedCheckFilter,
} from './POActiveFilterStrip';

export type POColumnPopoverKey = 'branch' | 'vendor' | 'deliveryDate' | 'grandTotal' | 'status';

export interface POFilterFacetOption {
  name: string;
  count: number;
}

export interface POColumnFilterCounts {
  total: number;
  needsReview: number;
  uncheckedPending: number;
  checkedUnreceived: number;
  date: Record<Exclude<PODatePreset, 'custom'>, number>;
  amount: Record<POAmountTier, number>;
  status: Record<POComputedStatus, number>;
  byDate: Record<string, number>;
}

export interface POColumnFilterPopoverProps {
  openPopover: POColumnPopoverKey | null;
  anchorEl: HTMLElement | null;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  sortKey: POSortKey | null;
  sortDir: POSortDir;
  onSetSort: (key: POSortKey | null, dir: POSortDir) => void;
  counts: POColumnFilterCounts;
  uniqueBranches: POFilterFacetOption[];
  branchFilter: string;
  setBranchFilter: (v: string) => void;
  filteredVendors: POFilterFacetOption[];
  vendorFilter: string;
  setVendorFilter: (v: string) => void;
  vendorSearch: string;
  setVendorSearch: (v: string) => void;
  datePreset: PODatePreset;
  setDatePreset: (v: PODatePreset) => void;
  dateFrom: string;
  setDateFrom: (v: string) => void;
  dateTo: string;
  setDateTo: (v: string) => void;
  amountTier: POAmountTier;
  setAmountTier: (v: POAmountTier) => void;
  statusFilters: POComputedStatus[];
  onToggleStatus: (st: POComputedStatus) => void;
  onClearStatus: () => void;
  checkFilter: POUnreceivedCheckFilter;
  setCheckFilter: (v: POUnreceivedCheckFilter) => void;
  onlyNeedsReview: boolean;
  setOnlyNeedsReview: (v: boolean) => void;
  onClose: () => void;
}

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const DATE_OPTIONS: Array<{ id: Exclude<PODatePreset, 'custom'>; label: string }> = [
  { id: 'all', label: 'Tất cả ngày giao' },
  { id: 'today', label: 'Giao hôm nay' },
  { id: 'next_7_days', label: 'Trong 7 ngày tới' },
  { id: 'this_month', label: 'Trong tháng này' },
  { id: 'overdue', label: 'Đã quá hạn giao' },
];

const AMOUNT_OPTIONS: Array<{ id: POAmountTier; label: string }> = [
  { id: 'all', label: 'Tất cả giá trị' },
  { id: 'under_5m', label: 'Dưới 5 triệu' },
  { id: '5m_20m', label: 'Từ 5 đến 20 triệu' },
  { id: '20m_50m', label: 'Từ 20 đến 50 triệu' },
  { id: 'over_50m', label: 'Trên 50 triệu' },
];

const STATUS_OPTIONS: Array<{ id: POComputedStatus; label: string; dot: string }> = [
  { id: 'overdue', label: 'Quá hạn', dot: 'bg-rose-500' },
  { id: 'due_today', label: 'Giao hôm nay', dot: 'bg-amber-500' },
  { id: 'scheduled', label: 'Chờ giao', dot: 'bg-[#0071e3]' },
  { id: 'partially_received', label: 'Nhận một phần', dot: 'bg-indigo-500' },
  { id: 'received', label: 'Đã nhận đủ', dot: 'bg-emerald-500' },
  { id: 'cancelled', label: 'Đã huỷ', dot: 'bg-slate-400' },
];

const ARIA_LABELS: Record<POColumnPopoverKey, string> = {
  branch: 'Bộ lọc Số PO và Kho nhận',
  vendor: 'Bộ lọc Nhà Cung Cấp',
  deliveryDate: 'Bộ lọc Ngày Giao',
  grandTotal: 'Bộ lọc Tổng Tiền Hàng',
  status: 'Bộ lọc Trạng Thái',
};

const POPOVER_SORT_CONFIG: Record<
  POColumnPopoverKey,
  { sortKey: POSortKey; ascLabel: string; descLabel: string }
> = {
  branch: { sortKey: 'poNumber', ascLabel: 'Tăng dần', descLabel: 'Giảm dần' },
  vendor: { sortKey: 'vendorName', ascLabel: 'A đến Z', descLabel: 'Z đến A' },
  deliveryDate: { sortKey: 'deliveryDate', ascLabel: 'Cũ nhất', descLabel: 'Mới nhất' },
  grandTotal: { sortKey: 'grandTotal', ascLabel: 'Thấp nhất', descLabel: 'Cao nhất' },
  status: { sortKey: 'status', ascLabel: 'Ưu tiên', descLabel: 'Đã xong' },
};

function parseISO(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
}

function toISO(year: number, monthZeroBased: number, day: number): string {
  const dt = new Date(Date.UTC(year, monthZeroBased, day));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const POColumnFilterPopover: React.FC<POColumnFilterPopoverProps> = ({
  openPopover,
  anchorEl,
  popoverRef,
  sortKey,
  sortDir,
  onSetSort,
  counts,
  uniqueBranches,
  branchFilter,
  setBranchFilter,
  filteredVendors,
  vendorFilter,
  setVendorFilter,
  vendorSearch,
  setVendorSearch,
  datePreset,
  setDatePreset,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  amountTier,
  setAmountTier,
  statusFilters,
  onToggleStatus,
  onClearStatus,
  checkFilter,
  setCheckFilter,
  onlyNeedsReview,
  setOnlyNeedsReview,
  onClose,
}) => {
  const isOpen = Boolean(openPopover);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [renderedKey, setRenderedKey] = useState<POColumnPopoverKey | null>(openPopover);
  const [coords, setCoords] = useState<{ top: number; left: number; originX: string; originY: string } | null>(null);
  const lastAnchorRef = useRef<HTMLElement | null>(null);
  const vendorSearchInputRef = useRef<HTMLInputElement>(null);

  const todayISO = getVietnamTodayISO();
  const initialDate = parseISO(dateFrom) ?? parseISO(dateTo) ?? parseISO(todayISO) ?? { year: 2026, month: 11, day: 22 };
  const [showCustomCalendar, setShowCustomCalendar] = useState(datePreset === 'custom');
  const [pickingEnd, setPickingEnd] = useState<'from' | 'to'>('from');
  const [hoverDateISO, setHoverDateISO] = useState<string | null>(null);
  const [viewYear, setViewYear] = useState(initialDate.year);
  const [viewMonth, setViewMonth] = useState(initialDate.month);
  const [monthSlideDir, setMonthSlideDir] = useState<'next' | 'prev' | null>(null);

  useEffect(() => {
    if (openPopover) {
      setRenderedKey(openPopover);
      if (openPopover === 'deliveryDate') {
        setShowCustomCalendar(datePreset === 'custom' || Boolean(dateFrom || dateTo));
        setPickingEnd('from');
        setHoverDateISO(null);
        const parsed = parseISO(dateFrom) ?? parseISO(dateTo) ?? parseISO(todayISO);
        if (parsed) {
          setViewYear(parsed.year);
          setViewMonth(parsed.month);
        }
      }
      if (openPopover === 'vendor') {
        requestAnimationFrame(() => {
          vendorSearchInputRef.current?.focus({ preventScroll: true });
        });
      }
    }
  }, [openPopover, datePreset, dateFrom, dateTo, todayISO]);

  useEffect(() => {
    if (anchorEl) {
      lastAnchorRef.current = anchorEl;
    }
  }, [anchorEl]);

  const activeKey = openPopover ?? renderedKey;
  const popoverWidth = activeKey === 'deliveryDate' ? 296 : activeKey === 'vendor' ? 292 : 264;

  useLayoutEffect(() => {
    if (!shouldRender || !activeKey) return;
    const el = anchorEl ?? lastAnchorRef.current;
    if (!el) return;

    const updatePosition = () => {
      const rect = el.getBoundingClientRect();
      const margin = 12;
      const measuredH = popoverRef.current?.offsetHeight || 0;
      const estimatedH =
        measuredH > 40
          ? measuredH
          : activeKey === 'deliveryDate'
          ? showCustomCalendar
            ? 356
            : 278
          : 290;

      const alignRight = activeKey === 'grandTotal' || activeKey === 'status';
      let left = alignRight ? rect.right - popoverWidth : rect.left;
      left = Math.max(margin, Math.min(left, window.innerWidth - popoverWidth - margin));

      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const fitsBelow = spaceBelow >= estimatedH;
      const fitsAbove = rect.top - margin >= estimatedH;
      const openAbove = !fitsBelow && fitsAbove;
      let top = openAbove ? rect.top - estimatedH - 6 : rect.bottom + 6;
      top = Math.max(margin, Math.min(top, window.innerHeight - estimatedH - margin));

      const anchorCenterX = rect.left + rect.width / 2;
      const originPx = Math.max(20, Math.min(popoverWidth - 20, Math.round(anchorCenterX - left)));
      setCoords({
        top,
        left,
        originX: `${originPx}px`,
        originY: openAbove ? 'bottom' : 'top',
      });
    };

    updatePosition();
    const rafId = requestAnimationFrame(updatePosition);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && popoverRef.current) {
      ro = new ResizeObserver(updatePosition);
      ro.observe(popoverRef.current);
    }
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [shouldRender, activeKey, anchorEl, popoverRef, popoverWidth, showCustomCalendar]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

    for (let i = startOffset - 1; i >= 0; i--) {
      const dt = new Date(Date.UTC(viewYear, viewMonth, -i));
      cells.push({
        iso: toISO(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()),
        day: dt.getUTCDate(),
        inMonth: false,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        iso: toISO(viewYear, viewMonth, d),
        day: d,
        inMonth: true,
      });
    }
    const targetCells = cells.length <= 35 ? 35 : 42;
    while (cells.length < targetCells) {
      const nextIdx = cells.length - startOffset - daysInMonth + 1;
      const dt = new Date(Date.UTC(viewYear, viewMonth + 1, nextIdx));
      cells.push({
        iso: toISO(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()),
        day: dt.getUTCDate(),
        inMonth: false,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const goPrevMonth = () => {
    setMonthSlideDir('prev');
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    setMonthSlideDir('next');
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handlePickCalendarDate = (iso: string) => {
    setDatePreset('custom');
    if (pickingEnd === 'from' || !dateFrom) {
      setDateFrom(iso);
      setDateTo(iso);
      setPickingEnd('to');
      return;
    }
    if (iso < dateFrom) {
      setDateTo(dateFrom);
      setDateFrom(iso);
    } else {
      setDateTo(iso);
    }
    setPickingEnd('from');
    setHoverDateISO(null);
  };

  if (!shouldRender || !activeKey || !coords || typeof document === 'undefined') {
    return null;
  }

  const sortCfg = POPOVER_SORT_CONFIG[activeKey];
  const currentSortMode: 'default' | 'asc' | 'desc' =
    sortKey === sortCfg.sortKey ? sortDir : 'default';
  const activeSortIndex = currentSortMode === 'default' ? 0 : currentSortMode === 'asc' ? 1 : 2;

  const hasColumnActiveState =
    currentSortMode !== 'default' ||
    (activeKey === 'branch' && (branchFilter !== 'all' || onlyNeedsReview)) ||
    (activeKey === 'vendor' && vendorFilter !== 'all') ||
    (activeKey === 'deliveryDate' && (datePreset !== 'all' || Boolean(dateFrom || dateTo))) ||
    (activeKey === 'grandTotal' && amountTier !== 'all') ||
    (activeKey === 'status' && (statusFilters.length > 0 || checkFilter !== 'all'));

  const handleResetCurrentColumn = () => {
    if (sortKey === sortCfg.sortKey) {
      onSetSort(null, 'asc');
    }
    if (activeKey === 'branch') {
      setBranchFilter('all');
      setOnlyNeedsReview(false);
    } else if (activeKey === 'vendor') {
      setVendorFilter('all');
      setVendorSearch('');
    } else if (activeKey === 'deliveryDate') {
      setDatePreset('all');
      setDateFrom('');
      setDateTo('');
      setShowCustomCalendar(false);
    } else if (activeKey === 'grandTotal') {
      setAmountTier('all');
    } else if (activeKey === 'status') {
      onClearStatus();
      setCheckFilter('all');
    }
    onClose();
  };

  const optionBtn = (active: boolean, disabledLook = false) =>
    cn(
      'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[10px] text-[12.5px] text-left transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer',
      active
        ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64b5ff] font-semibold'
        : disabledLook
        ? 'text-[#86868b] dark:text-[#636366] hover:bg-black/[0.03] dark:hover:bg-white/[0.05] font-normal'
        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] font-medium'
    );

  const renderCountBadge = (count: number, active: boolean) => (
    <span
      className={cn(
        'text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full shrink-0',
        active
          ? 'bg-[#0071e3]/15 dark:bg-[#0a84ff]/25 text-[#0066cc] dark:text-[#64b5ff]'
          : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#6e6e73] dark:text-[#98989d]'
      )}
    >
      {count}
    </span>
  );

  return createPortal(
    <div
      key={activeKey}
      ref={popoverRef}
      role="dialog"
      aria-label={ARIA_LABELS[activeKey]}
      style={{
        position: 'fixed',
        top: coords.top,
        left: coords.left,
        width: popoverWidth,
        zIndex: zIndexTokens.dialog,
        transformOrigin: `${coords.originX} ${coords.originY}`,
      }}
      className={cn(
        'max-h-[calc(100dvh-24px)] overflow-y-auto scrollbar-thin rounded-[18px] bg-white dark:bg-[#1c1c1e] border border-black/[0.09] dark:border-white/[0.14] shadow-[0_20px_52px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-[0_20px_52px_rgba(0,0,0,0.62)] p-2.5 select-none',
        isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter pointer-events-auto'
      )}
    >
      {/* Compact Apple HIG Segmented Sort Control with GPU Sliding Pill */}
      <div className="mb-2 pb-2 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div
          role="radiogroup"
          aria-label={`Sắp xếp ${ARIA_LABELS[activeKey]}`}
          className="relative grid grid-cols-3 p-0.5 rounded-[11px] bg-[#f2f2f7] dark:bg-[#2c2c2e] shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)]"
        >
          <div
            aria-hidden="true"
            className="absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-[9px] bg-white dark:bg-[#3a3a3c] shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0.5px_1px_rgba(0,0,0,0.06)] pointer-events-none transition-transform duration-200 ease-spring will-change-transform"
            style={{
              transform: `translate3d(${activeSortIndex * 100}%, 0, 0)`,
            }}
          />
          {(
            [
              { id: 'default', label: 'Mặc định' },
              { id: 'asc', label: sortCfg.ascLabel },
              { id: 'desc', label: sortCfg.descLabel },
            ] as const
          ).map((seg) => {
            const active = currentSortMode === seg.id;
            return (
              <button
                key={seg.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  if (seg.id === 'default') {
                    onSetSort(null, 'asc');
                  } else {
                    onSetSort(sortCfg.sortKey, seg.id);
                  }
                }}
                className={cn(
                  'relative z-10 h-7 rounded-[9px] text-[11.5px] transition-[color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer truncate px-1.5',
                  active
                    ? 'text-[#0071e3] dark:text-[#64b5ff] font-bold'
                    : 'text-[#555558] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white font-medium'
                )}
              >
                {seg.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Column-Specific Smart Faceted Filter Body */}
      {activeKey === 'branch' && (
        <div className="space-y-0.5 max-h-60 overflow-y-auto scrollbar-thin">
          <button
            type="button"
            onClick={() => { setBranchFilter('all'); onClose(); }}
            className={optionBtn(branchFilter === 'all')}
          >
            <span>Tất cả kho nhận</span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              {renderCountBadge(counts.total, branchFilter === 'all')}
              {branchFilter === 'all' && <SFCheckmark size={11} />}
            </span>
          </button>
          {uniqueBranches.map((br) => (
            <button
              key={br.name}
              type="button"
              onClick={() => { setBranchFilter(br.name); onClose(); }}
              className={optionBtn(branchFilter === br.name)}
            >
              <span className="truncate">{br.name}</span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                {renderCountBadge(br.count, branchFilter === br.name)}
                {branchFilter === br.name && <SFCheckmark size={11} />}
              </span>
            </button>
          ))}
          <div className="pt-1.5 mt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setOnlyNeedsReview(!onlyNeedsReview)}
              className={optionBtn(onlyNeedsReview, counts.needsReview === 0)}
            >
              <span>Chỉ đơn cần kiểm tra</span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                {renderCountBadge(counts.needsReview, onlyNeedsReview)}
                {onlyNeedsReview && <SFCheckmark size={11} />}
              </span>
            </button>
          </div>
        </div>
      )}

      {activeKey === 'vendor' && (
        <div className="space-y-1.5">
          <div className="relative">
            <SFMagnifyingglass
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6e6e73] pointer-events-none"
            />
            <input
              ref={vendorSearchInputRef}
              type="text"
              value={vendorSearch}
              onChange={(e) => setVendorSearch(e.target.value)}
              placeholder="Tìm nhanh NCC (không cần dấu)..."
              className="w-full h-8 pl-8 pr-7 rounded-[10px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-transparent focus:border-[#0071e3] text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none transition-colors duration-micro"
            />
            {vendorSearch && (
              <button
                type="button"
                onClick={() => setVendorSearch('')}
                aria-label="Xoá tìm kiếm NCC"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-4.5 h-4.5 rounded-full bg-black/[0.08] dark:bg-white/[0.14] text-[#555558] dark:text-[#d1d1d6] flex items-center justify-center hover:bg-black/[0.14] cursor-pointer"
              >
                <SFXmark size={8.5} />
              </button>
            )}
          </div>
          <div className="space-y-0.5 max-h-56 overflow-y-auto scrollbar-thin">
            {!vendorSearch.trim() && (
              <button
                type="button"
                onClick={() => { setVendorFilter('all'); onClose(); }}
                className={optionBtn(vendorFilter === 'all')}
              >
                <span>Tất cả nhà cung cấp</span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {renderCountBadge(counts.total, vendorFilter === 'all')}
                  {vendorFilter === 'all' && <SFCheckmark size={11} />}
                </span>
              </button>
            )}
            {filteredVendors.length === 0 ? (
              <div className="py-4 text-center text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
                Không có NCC phù hợp
              </div>
            ) : (
              filteredVendors.map((v) => (
                <button
                  key={v.name}
                  type="button"
                  onClick={() => { setVendorFilter(v.name); onClose(); }}
                  className={optionBtn(vendorFilter === v.name)}
                >
                  <span className="truncate">{v.name}</span>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    {renderCountBadge(v.count, vendorFilter === v.name)}
                    {vendorFilter === v.name && <SFCheckmark size={11} />}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {activeKey === 'deliveryDate' && (
        showCustomCalendar ? (
          <div className="space-y-2 animate-fade-in-up">
            {/* Compact Drill-In Back Bar + 1-Click Presets */}
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setShowCustomCalendar(false)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11.5px] font-semibold text-[#0071e3] dark:text-[#64b5ff] hover:bg-[#0071e3]/10 dark:hover:bg-[#0a84ff]/15 transition-[background-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
              >
                <SFChevronLeft size={9.5} />
                <span>Quay lại</span>
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom(todayISO);
                    setDateTo(todayISO);
                    setDatePreset('custom');
                    setPickingEnd('from');
                  }}
                  className="px-2 py-0.5 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
                >
                  Hôm nay
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom(todayISO);
                    setDateTo(addDaysToISO(todayISO, 6));
                    setDatePreset('custom');
                    setPickingEnd('from');
                  }}
                  className="px-2 py-0.5 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
                >
                  7 ngày
                </button>
              </div>
            </div>

            {/* Interactive From / To Target Selector Pills */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setPickingEnd('from')}
                className={cn(
                  'px-2.5 py-1.5 rounded-[10px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border text-left transition-[border-color,box-shadow,background-color] duration-micro cursor-pointer',
                  pickingEnd === 'from'
                    ? 'bg-white dark:bg-[#1c1c1e] border-[#0071e3] ring-2 ring-[#0071e3]/15'
                    : 'border-transparent hover:border-black/[0.1] dark:hover:border-white/[0.12]'
                )}
              >
                <div className="text-[10px] font-semibold text-[#6e6e73] dark:text-[#98989d]">
                  Từ ngày
                </div>
                <div className="text-[12px] font-bold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {dateFrom ? formatISODateVi(dateFrom) : 'Chọn ngày'}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setPickingEnd('to')}
                className={cn(
                  'px-2.5 py-1.5 rounded-[10px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border text-left transition-[border-color,box-shadow,background-color] duration-micro cursor-pointer',
                  pickingEnd === 'to'
                    ? 'bg-white dark:bg-[#1c1c1e] border-[#0071e3] ring-2 ring-[#0071e3]/15'
                    : 'border-transparent hover:border-black/[0.1] dark:hover:border-white/[0.12]'
                )}
              >
                <div className="text-[10px] font-semibold text-[#6e6e73] dark:text-[#98989d]">
                  Đến ngày
                </div>
                <div className="text-[12px] font-bold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {dateTo ? formatISODateVi(dateTo) : 'Chọn ngày'}
                </div>
              </button>
            </div>

            {/* Month Navigation */}
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[12.5px] font-bold tracking-[-0.012em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Tháng {viewMonth + 1}, {viewYear}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  aria-label="Tháng trước"
                  className="w-6.5 h-6.5 rounded-full flex items-center justify-center bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
                >
                  <SFChevronLeft size={10} />
                </button>
                <button
                  type="button"
                  onClick={goNextMonth}
                  aria-label="Tháng sau"
                  className="w-6.5 h-6.5 rounded-full flex items-center justify-center bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
                >
                  <SFChevronRight size={10} />
                </button>
              </div>
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7">
              {WEEKDAYS_VI.map((wd) => (
                <div
                  key={wd}
                  className="h-5 flex items-center justify-center text-[10px] font-bold text-[#6e6e73] dark:text-[#98989d]"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Compact Apple Calendar Grid with Seamless Range Ribbon, Directional Slide & PO-Day Dots */}
            <div className="overflow-hidden">
              <div
                key={`${viewYear}-${viewMonth}`}
                className={cn(
                  'grid grid-cols-7 gap-y-0.5',
                  monthSlideDir === 'next'
                    ? 'apple-cal-slide-next'
                    : monthSlideDir === 'prev'
                    ? 'apple-cal-slide-prev'
                    : undefined
                )}
                onMouseLeave={() => setHoverDateISO(null)}
              >
                {calendarCells.map((cell, idx) => {
                  const col = idx % 7;
                  const previewFrom =
                    pickingEnd === 'to' && dateFrom && hoverDateISO
                      ? hoverDateISO < dateFrom
                        ? hoverDateISO
                        : dateFrom
                      : dateFrom;
                  const previewTo =
                    pickingEnd === 'to' && dateFrom && hoverDateISO
                      ? hoverDateISO < dateFrom
                        ? dateFrom
                        : hoverDateISO
                      : dateTo;
                  const hasRange = Boolean(previewFrom && previewTo && previewFrom !== previewTo);
                  const isStart = Boolean(previewFrom && cell.iso === previewFrom);
                  const isEnd = Boolean(previewTo && cell.iso === previewTo);
                  const isEndpoint = isStart || isEnd;
                  const isInRange = Boolean(
                    previewFrom && previewTo && cell.iso > previewFrom && cell.iso < previewTo
                  );
                  const isToday = cell.iso === todayISO;
                  const dayOrderCount = counts.byDate[cell.iso] || 0;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      title={
                        dayOrderCount > 0
                          ? `${formatISODateVi(cell.iso)}: ${dayOrderCount} đơn PO`
                          : formatISODateVi(cell.iso)
                      }
                      onMouseEnter={() => {
                        if (pickingEnd === 'to' && dateFrom) setHoverDateISO(cell.iso);
                      }}
                      onClick={() => handlePickCalendarDate(cell.iso)}
                      className="group/day relative h-8 w-full flex items-center justify-center cursor-pointer outline-none"
                    >
                      {isInRange && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute inset-y-[2px] inset-x-0 bg-[#0071e3]/[0.11] dark:bg-[#0a84ff]/[0.22] pointer-events-none',
                            col === 0 && 'rounded-l-full',
                            col === 6 && 'rounded-r-full'
                          )}
                        />
                      )}
                      {hasRange && isStart && !isEnd && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute inset-y-[2px] left-1/2 right-0 bg-[#0071e3]/[0.11] dark:bg-[#0a84ff]/[0.22] pointer-events-none',
                            col === 6 && 'rounded-r-full'
                          )}
                        />
                      )}
                      {hasRange && isEnd && !isStart && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute inset-y-[2px] left-0 right-1/2 bg-[#0071e3]/[0.11] dark:bg-[#0a84ff]/[0.22] pointer-events-none',
                            col === 0 && 'rounded-l-full'
                          )}
                        />
                      )}
                      <span
                        className={cn(
                          'relative z-10 w-7 h-7 rounded-full flex items-center justify-center text-[12px] tabular-nums transition-[background-color,color,transform,box-shadow] duration-micro ease-spring group-active/day:scale-90',
                          isEndpoint
                            ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white font-bold shadow-[0_2px_8px_rgba(0,113,227,0.34)]'
                            : isInRange
                            ? 'text-[#0066cc] dark:text-[#64b5ff] font-semibold group-hover/day:bg-[#0071e3]/15'
                            : cell.inMonth
                            ? 'text-[#1d1d1f] dark:text-[#f5f5f7] font-medium group-hover/day:bg-black/[0.06] dark:group-hover/day:bg-white/[0.1]'
                            : 'text-[#86868b]/50 dark:text-[#636366] font-normal group-hover/day:bg-black/[0.04] dark:group-hover/day:bg-white/[0.06]'
                        )}
                      >
                        {cell.day}
                      </span>
                      {!isEndpoint && (dayOrderCount > 0 || isToday) && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute bottom-[2px] left-1/2 -translate-x-1/2 z-20 w-1 h-1 rounded-full pointer-events-none',
                            isToday
                              ? 'bg-amber-500'
                              : 'bg-[#0071e3]/80 dark:bg-[#64b5ff]/90'
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Action Bar: Instant Done + Clear */}
            <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-black/[0.06] dark:border-white/[0.08]">
              <span className="text-[10.5px] text-[#6e6e73] dark:text-[#98989d] truncate">
                {pickingEnd === 'to' && dateFrom
                  ? 'Chọn ngày kết thúc'
                  : 'Chấm xanh: ngày có đơn PO'}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom('');
                      setDateTo('');
                      setDatePreset('all');
                      setPickingEnd('from');
                    }}
                    className="px-2 py-1 rounded-full text-[11px] font-semibold text-[#ff3b30] dark:text-[#ff453a] hover:bg-rose-500/10 transition-colors duration-micro cursor-pointer"
                  >
                    Xoá
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[11px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
                >
                  Xong
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-0.5">
            {DATE_OPTIONS.map((opt) => {
              const c = counts.date[opt.id] ?? 0;
              const active = datePreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setDatePreset(opt.id);
                    setDateFrom('');
                    setDateTo('');
                    setShowCustomCalendar(false);
                    onClose();
                  }}
                  className={optionBtn(active, opt.id !== 'all' && c === 0)}
                >
                  <span>{opt.label}</span>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    {renderCountBadge(c, active)}
                    {active && <SFCheckmark size={11} />}
                  </span>
                </button>
              );
            })}

            {/* Drill-In Custom Date Range Trigger */}
            <div className="pt-1.5 mt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setShowCustomCalendar(true)}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[10px] text-[12.5px] font-semibold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer',
                  datePreset === 'custom'
                    ? 'bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0066cc] dark:text-[#64b5ff]'
                    : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07]'
                )}
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <SFCalendar size={12.5} className="shrink-0" />
                  <span className="truncate">
                    {datePreset === 'custom' && (dateFrom || dateTo)
                      ? `${dateFrom ? formatISODateVi(dateFrom) : '...'} - ${dateTo ? formatISODateVi(dateTo) : '...'}`
                      : 'Chọn khoảng ngày tuỳ chỉnh'}
                  </span>
                </span>
                <SFChevronRight size={10} className="shrink-0 opacity-70" />
              </button>
            </div>
          </div>
        )
      )}

      {activeKey === 'grandTotal' && (
        <div className="space-y-0.5">
          {AMOUNT_OPTIONS.map((opt) => {
            const c = counts.amount[opt.id] ?? 0;
            const active = amountTier === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => { setAmountTier(opt.id); onClose(); }}
                className={optionBtn(active, opt.id !== 'all' && c === 0)}
              >
                <span>{opt.label}</span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {renderCountBadge(c, active)}
                  {active && <SFCheckmark size={11} />}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {activeKey === 'status' && (
        <div className="space-y-0.5">
          {STATUS_OPTIONS.map((opt) => {
            const checked = statusFilters.includes(opt.id);
            const c = counts.status[opt.id] ?? 0;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onToggleStatus(opt.id)}
                className={optionBtn(checked, c === 0)}
              >
                <span className="inline-flex items-center gap-2">
                  <span className={cn('w-2 h-2 rounded-full shrink-0', opt.dot)} />
                  <span>{opt.label}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {renderCountBadge(c, checked)}
                  {checked && <SFCheckmark size={11} />}
                </span>
              </button>
            );
          })}
          <div className="pt-1.5 mt-1 border-t border-black/[0.06] dark:border-white/[0.08] space-y-0.5">
            <button
              type="button"
              onClick={() => setCheckFilter(checkFilter === 'unchecked' ? 'all' : 'unchecked')}
              className={optionBtn(checkFilter === 'unchecked', counts.uncheckedPending === 0)}
            >
              <span className="inline-flex items-center gap-2">
                <span className="w-2 h-2 rounded-full shrink-0 bg-[#8e8e93]" />
                <span>Chưa check giao hàng</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                {renderCountBadge(counts.uncheckedPending, checkFilter === 'unchecked')}
                {checkFilter === 'unchecked' && <SFCheckmark size={11} />}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setCheckFilter(checkFilter === 'checked_unreceived' ? 'all' : 'checked_unreceived')}
              className={optionBtn(checkFilter === 'checked_unreceived', counts.checkedUnreceived === 0)}
            >
              <span className="inline-flex items-center gap-2">
                <span className="w-2 h-2 rounded-full shrink-0 bg-amber-500" />
                <span>Đã check · Chưa giao</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                {renderCountBadge(counts.checkedUnreceived, checkFilter === 'checked_unreceived')}
                {checkFilter === 'checked_unreceived' && <SFCheckmark size={11} />}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Smart 1-Click Column Reset Footer (hidden inside custom calendar view which already has Xoá | Xong) */}
      {hasColumnActiveState && !(activeKey === 'deliveryDate' && showCustomCalendar) && (
        <div className="pt-2 mt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            onClick={handleResetCurrentColumn}
            className="w-full py-1.5 rounded-[9px] text-[12px] font-semibold text-[#ff3b30] dark:text-[#ff453a] hover:bg-rose-500/10 transition-[background-color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer"
          >
            Đặt lại bộ lọc cột này
          </button>
        </div>
      )}
    </div>,
    document.body
  );
};
