import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SFCalendar,
  SFCheckmark,
  SFChevronLeft,
  SFChevronRight,
  SFMagnifyingglass,
} from '@/components/ui/AppleIcon';
import {
  AppleCalendarHeader,
  AppleCalendarMonthYearPicker,
  AppleCalendarWeekdayRow,
  buildCalendarMonthCells,
  getAppleCalendarDayClass,
} from '@/components/ui/AppleCalendarGrid';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { CloseButton } from '@/components/ui/close-button';
import { Button } from '@/components/ui/button';
import { AppleCollapsible } from '@/components/ui/AppleCollapsible';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { zIndexTokens } from '@/lib/designTokens';
import { motionTokens, useAppleTabSpring } from '@/lib/motion';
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
import {
  EMPTY_PO_NUMBER_FILTER,
  hasActivePoNumberFilter,
  parsePoNumberTokens,
  type PONumberFilterState,
  type POSeriesBucket,
} from './poNumberFilterUtils';
import { pickPODateRange } from './poColumnFilterUiUtils';

export type POColumnPopoverKey = 'poNumber' | 'branch' | 'vendor' | 'deliveryDate' | 'grandTotal' | 'status';

export interface POFilterFacetOption {
  name: string;
  count: number;
}

export interface POColumnFilterCounts {
  total: number;
  needsReview: number;
  withNotes: number;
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
  poNumberFilter: PONumberFilterState;
  setPoNumberFilter: React.Dispatch<React.SetStateAction<PONumberFilterState>>;
  poSeriesBuckets: POSeriesBucket[];
  poNumericBounds: { min: string; max: string } | null;
  onClose: () => void;
}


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
  { id: 'partially_received', label: 'Về một phần', dot: 'bg-indigo-500' },
  { id: 'received', label: 'Đã nhận đủ', dot: 'bg-emerald-500' },
  { id: 'cancelled', label: 'Đã huỷ', dot: 'bg-slate-400' },
];

const ARIA_LABELS: Record<POColumnPopoverKey, string> = {
  poNumber: 'Bộ lọc Số PO',
  branch: 'Bộ lọc Chi Nhánh / Kho nhận',
  vendor: 'Bộ lọc Nhà Cung Cấp',
  deliveryDate: 'Bộ lọc Ngày Giao',
  grandTotal: 'Bộ lọc Tổng Tiền Hàng',
  status: 'Bộ lọc Trạng Thái',
};

const POPOVER_SORT_CONFIG: Record<
  POColumnPopoverKey,
  { sortKey: POSortKey; ascLabel: string; descLabel: string }
> = {
  poNumber: { sortKey: 'poNumber', ascLabel: 'Tăng dần', descLabel: 'Giảm dần' },
  branch: { sortKey: 'branch', ascLabel: 'A đến Z', descLabel: 'Z đến A' },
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

interface PopoverSortSegmentedProps {
  ariaLabel: string;
  currentSortMode: 'default' | 'asc' | 'desc';
  ascLabel: string;
  descLabel: string;
  onChange: (mode: 'default' | 'asc' | 'desc') => void;
}

const PopoverSortSegmented: React.FC<PopoverSortSegmentedProps> = ({
  ariaLabel,
  currentSortMode,
  ascLabel,
  descLabel,
  onChange,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);

  const sortModes = ['default', 'asc', 'desc'] as const;
  const handleSortKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = sortModes.indexOf(currentSortMode);
    let next: number;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % 3;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + 2) % 3;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 2;
    else return;
    event.preventDefault();
    const mode = sortModes[next];
    trackRef.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${mode}"]`)?.focus({ preventScroll: true });
    onChange(mode);
  };

  useAppleTabSpring(trackRef, pillRef, currentSortMode, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={handleSortKeyDown}
      className="liquid-glass-segmented-track touch-manipulation p-[3px] !grid grid-cols-3 w-full relative select-none [@media(pointer:coarse)]:!h-[50px]"
    >
      <div
        ref={pillRef}
        aria-hidden="true"
        className="absolute inset-y-[3px] left-0 rounded-pill pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring"
      />
      {(
        [
          { id: 'default', label: 'Mặc định' },
          { id: 'asc', label: ascLabel },
          { id: 'desc', label: descLabel },
        ] as const
      ).map((seg) => {
        const active = currentSortMode === seg.id;
        return (
          <button
            key={seg.id}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            data-tab-id={seg.id}
            onClick={() => onChange(seg.id)}
            className={cn(
              'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] [@media(pointer:coarse)]:h-[44px] items-center justify-center rounded-pill text-[12px] leading-none select-none cursor-pointer px-2 active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transition-[color,background-color,transform] duration-hover ease-spring',
              active
                ? 'font-semibold text-[#0066cc] dark:text-white'
                : 'font-medium text-[#48484d] dark:text-[#c4c4ce] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
            )}
          >
            <span className="inline-grid max-w-full">
              <span
                aria-hidden="true"
                className="col-start-1 row-start-1 invisible font-semibold select-none pointer-events-none truncate"
              >
                {seg.label}
              </span>
              <span className="col-start-1 row-start-1 truncate">{seg.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
};

export function PONoteOnlyFilter({ count, checked, onChange }: { count: number; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <AppleSwitch
      size="md"
      activeColor="green"
      checked={checked}
      onChange={onChange}
      className={cn(
        'w-full min-h-[44px] px-3 py-2 rounded-control border border-[var(--fm-border-hairline)] transition-[background-color,border-color] duration-hover ease-spring',
        checked
          ? 'bg-[#34c759]/10 dark:bg-[#30d158]/12'
          : 'bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09]'
      )}
      label={
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">
          <span>Chỉ đơn có ghi chú</span>
          <span className={cn('rounded-pill px-1.5 py-0.5 text-[11px] font-semibold tabular-nums shrink-0', checked
            ? 'bg-[#34c759]/15 dark:bg-[#30d158]/20 text-[#047857] dark:text-[#34d399]'
            : 'bg-black/[0.05] dark:bg-white/[0.1] text-[#6e6e73] dark:text-[#a1a1a6]')}>{count}</span>
        </span>
      }
    />
  );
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
  poNumberFilter,
  setPoNumberFilter,
  poSeriesBuckets,
  poNumericBounds,
  onClose,
}) => {
  const isOpen = Boolean(openPopover);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [renderedKey, setRenderedKey] = useState<POColumnPopoverKey | null>(openPopover);
  const vendorSearchInputRef = useRef<HTMLInputElement>(null);
  const poNumberInputRef = useRef<HTMLInputElement>(null);
  const previousColumnRef = useRef<POColumnPopoverKey | null>(null);

  const todayISO = getVietnamTodayISO();
  const initialDate = parseISO(dateFrom) ?? parseISO(dateTo) ?? parseISO(todayISO) ?? { year: 2026, month: 11, day: 22 };
  const [showCustomCalendar, setShowCustomCalendar] = useState(datePreset === 'custom');
  const [showMonthYearPicker, setShowMonthYearPicker] = useState(false);
  const [pickingEnd, setPickingEnd] = useState<'from' | 'to'>('from');
  const [hoverDateISO, setHoverDateISO] = useState<string | null>(null);
  const [viewYear, setViewYear] = useState(initialDate.year);
  const [viewMonth, setViewMonth] = useState(initialDate.month);
  const [monthSlideDir, setMonthSlideDir] = useState<'next' | 'prev' | null>(null);

  useEffect(() => {
    const openingNewColumn = previousColumnRef.current !== openPopover;
    previousColumnRef.current = openPopover;
    if (openPopover && openingNewColumn) {
      setRenderedKey(openPopover);
      if (openPopover === 'deliveryDate') {
        setShowCustomCalendar(datePreset === 'custom' || Boolean(dateFrom || dateTo));
        setShowMonthYearPicker(false);
        setPickingEnd('from');
        setHoverDateISO(null);
        const parsed = parseISO(dateFrom) ?? parseISO(dateTo) ?? parseISO(todayISO);
        if (parsed) {
          setViewYear(parsed.year);
          setViewMonth(parsed.month);
        }
      }
    }
  }, [openPopover, datePreset, dateFrom, dateTo, todayISO]);

  useEffect(() => {
    if (openPopover !== 'vendor' && openPopover !== 'poNumber') return;
    const rafId = requestAnimationFrame(() => {
      (openPopover === 'vendor' ? vendorSearchInputRef : poNumberInputRef).current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(rafId);
  }, [openPopover]);

  const activeKey = openPopover ?? renderedKey;
  const closeAndRestoreFocus = () => {
    onClose();
    anchorEl?.focus({ preventScroll: true });
  };

  useDialogA11y({
    active: Boolean(shouldRender && activeKey),
    isExiting,
    containerRef: popoverRef,
    onEscape: closeAndRestoreFocus,
    closeOnEsc: true,
    lockScroll: false,
    trapFocus: false,
    initialFocus: false,
    restoreFocus: false,
  });
  const popoverWidth =
    activeKey === 'deliveryDate' || activeKey === 'poNumber'
      ? 304
      : activeKey === 'vendor'
      ? 292
      : 264;
  const preferredHeight =
    activeKey === 'deliveryDate'
      ? showCustomCalendar
        ? 390
        : 290
      : activeKey === 'status'
      ? 380
      : activeKey === 'poNumber'
      ? 408
      : 320;
  const align = activeKey === 'grandTotal' || activeKey === 'status' ? 'end' : 'start';

  const coords = useAnchoredPopover({
    active: Boolean(shouldRender && activeKey),
    anchorEl,
    popoverWidth,
    preferredHeight,
    align,
    gap: 6,
    margin: 12,
    onAnchorHidden: isOpen ? onClose : undefined,
  });

  const calendarCells = useMemo(
    () => buildCalendarMonthCells(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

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
    const next = pickPODateRange(iso, dateFrom, pickingEnd);
    setDatePreset('custom');
    setDateFrom(next.from);
    setDateTo(next.to);
    setPickingEnd(next.next);
    setHoverDateISO(null);
  };

  if (!shouldRender || !activeKey || !coords || typeof document === 'undefined') {
    return null;
  }

  const sortCfg = POPOVER_SORT_CONFIG[activeKey];
  const currentSortMode: 'default' | 'asc' | 'desc' =
    sortKey === sortCfg.sortKey ? sortDir : 'default';

  const parsedPoTokens = parsePoNumberTokens(poNumberFilter.query);

  const hasColumnActiveState =
    currentSortMode !== 'default' ||
    (activeKey === 'poNumber' && hasActivePoNumberFilter(poNumberFilter)) ||
    (activeKey === 'branch' && branchFilter !== 'all') ||
    (activeKey === 'vendor' && vendorFilter !== 'all') ||
    (activeKey === 'deliveryDate' && (datePreset !== 'all' || Boolean(dateFrom || dateTo))) ||
    (activeKey === 'grandTotal' && amountTier !== 'all') ||
    (activeKey === 'status' && (statusFilters.length > 0 || checkFilter !== 'all'));

  const handleResetCurrentColumn = () => {
    if (sortKey === sortCfg.sortKey) {
      onSetSort(null, 'asc');
    }
    if (activeKey === 'poNumber') {
      setPoNumberFilter(EMPTY_PO_NUMBER_FILTER);
    } else if (activeKey === 'branch') {
      setBranchFilter('all');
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
    closeAndRestoreFocus();
  };

  const optionBtn = (active: boolean, disabledLook = false) =>
    cn(
      'w-full min-h-9 flex items-center justify-between gap-2 px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:py-2.5 rounded-control text-[13px] text-left transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50',
      active
        ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64b5ff] font-semibold'
        : disabledLook
        ? 'text-[#6e6e73] dark:text-[#a1a1a6] hover:bg-black/[0.035] dark:hover:bg-white/[0.05] font-normal'
        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] font-medium'
    );

  const renderCountBadge = (count: number, active: boolean) => (
    <span
      className={cn(
        'min-w-[24px] text-center text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded-pill shrink-0',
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
      aria-hidden={isExiting || undefined}
      inert={isExiting || undefined}
      style={{
        position: 'fixed',
        top: coords.placement === 'bottom' ? coords.top : undefined,
        bottom: coords.placement === 'top' ? coords.bottom : undefined,
        left: coords.left,
        width: coords.width,
        maxHeight: coords.maxHeight,
        zIndex: zIndexTokens.dialog,
        transformOrigin: `${coords.originX} ${coords.originY}`,
      }}
      className={cn(
        'overflow-y-auto overscroll-contain apple-thin-scrollbar rounded-[18px] border border-[var(--fm-border-hairline)] bg-[var(--fm-surface-card)] shadow-fm-popover dark:shadow-fm-popover-dark p-3 select-none',
        isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter pointer-events-auto'
      )}
    >
      {/* Compact Apple HIG Segmented Sort Control with 120fps Physics Spring Pill */}
      <div className="mb-2.5">
        <PopoverSortSegmented
          ariaLabel={`Sắp xếp ${ARIA_LABELS[activeKey]}`}
          currentSortMode={currentSortMode}
          ascLabel={sortCfg.ascLabel}
          descLabel={sortCfg.descLabel}
          onChange={(mode) => {
            if (mode === 'default') {
              if (sortKey === sortCfg.sortKey) onSetSort(null, 'asc');
            } else {
              onSetSort(sortCfg.sortKey, mode);
            }
          }}
        />
      </div>

      {/* Column-Specific Smart Faceted Filter Body */}
      {activeKey === 'poNumber' && (
        <div className="space-y-3">
          {/* 1. Apple 2027 Borderless Solid-Surface Multi-PO Search Pill */}
          <div className="space-y-1.5">
            <div className="relative group">
              <SFMagnifyingglass
                size={13}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6e6e73] dark:text-[#a1a1a6] group-focus-within:text-[#0071e3] dark:group-focus-within:text-[#2997ff] pointer-events-none transition-colors duration-micro"
              />
              <input
                ref={poNumberInputRef}
                type="text"
                value={poNumberFilter.query}
                onChange={(e) =>
                  setPoNumberFilter((prev) => ({ ...prev, query: e.target.value }))
                }
                aria-label="Tìm hoặc dán nhiều số PO"
                placeholder="Tìm hoặc dán nhiều số PO..."
                title="Hỗ trợ dán danh sách (VD: 122879, 123731) hoặc dải 123000-124000"
                className="w-full select-text h-9 [@media(pointer:coarse)]:h-11 rounded-full border-0 bg-[var(--fm-surface-input)] pl-8 pr-8 text-[16px] sm:text-[12.5px] font-medium tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#a1a1a6] focus:bg-[var(--fm-surface-input-focus)] apple-input-recessed apple-input-focus"
              />
              {poNumberFilter.query && (
                <CloseButton
                  onClick={() => setPoNumberFilter((prev) => ({ ...prev, query: '' }))}
                  size="xs"
                  className="absolute right-2 inset-y-0 my-auto"
                  label="Xoá tìm số PO"
                  title="Xoá"
                />
              )}
            </div>
            {parsedPoTokens.length > 1 && (
              <div className="px-2 text-[11px] font-semibold text-[#0071e3] dark:text-[#64b5ff] tabular-nums">
                Đang lọc theo {parsedPoTokens.length} mã / khoảng PO
              </div>
            )}
          </div>

          {/* 2. Apple 2027 Solid-Surface Range Tiles (Matching Ngày Giao From/To Parity) */}
          <div className="space-y-1.5">
            <div className="px-1 text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#98989d]">
              Khoảng số PO
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block min-w-0 px-3 py-2 rounded-control bg-[var(--fm-surface-input)] focus-within:bg-[var(--fm-surface-input-focus)] apple-input-recessed apple-input-focus cursor-text">
                <span className="block text-[10.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] leading-tight">
                  Từ số
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Từ số PO"
                  value={poNumberFilter.from}
                  onChange={(e) =>
                    setPoNumberFilter((prev) => ({ ...prev, from: e.target.value }))
                  }
                  placeholder={poNumericBounds ? poNumericBounds.min : 'Bất kỳ'}
                  className="w-full select-text mt-0.5 p-0 border-0 bg-transparent text-[16px] sm:text-[12.5px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:font-medium placeholder:text-[#6e6e73]/80 dark:placeholder:text-[#a1a1a6]/75 outline-none focus:ring-0"
                />
              </label>
              <label className="block min-w-0 px-3 py-2 rounded-control bg-[var(--fm-surface-input)] focus-within:bg-[var(--fm-surface-input-focus)] apple-input-recessed apple-input-focus cursor-text">
                <span className="block text-[10.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] leading-tight">
                  Đến số
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Đến số PO"
                  value={poNumberFilter.to}
                  onChange={(e) =>
                    setPoNumberFilter((prev) => ({ ...prev, to: e.target.value }))
                  }
                  placeholder={poNumericBounds ? poNumericBounds.max : 'Bất kỳ'}
                  className="w-full select-text mt-0.5 p-0 border-0 bg-transparent text-[16px] sm:text-[12.5px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:font-medium placeholder:text-[#6e6e73]/80 dark:placeholder:text-[#a1a1a6]/75 outline-none focus:ring-0"
                />
              </label>
            </div>
          </div>

          {/* 3. Balanced 3-Column Bento Grid for Auto-Detected PO Series */}
          {poSeriesBuckets.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-1 text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#98989d]">
                Đầu số
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(76px,1fr))] gap-2">
                {poSeriesBuckets.map((bucket) => {
                  const active = poNumberFilter.prefix === bucket.prefix;
                  return (
                    <button
                      key={bucket.prefix}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setPoNumberFilter((prev) => ({
                          ...prev,
                          prefix: prev.prefix === bucket.prefix ? 'all' : bucket.prefix,
                        }))
                      }
                      className={cn(
                        'min-h-9 [@media(pointer:coarse)]:min-h-[44px] px-2 rounded-control border-0 flex items-center justify-between gap-1 text-[11.5px] font-semibold tabular-nums transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/45',
                        active
                          ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22 text-[#0071e3] dark:text-[#64b5ff] apple-chip-active'
                          : 'apple-chip-raised text-[#1d1d1f] dark:text-[#f5f5f7]'
                      )}
                    >
                      <span className="truncate" title={bucket.prefix}>{bucket.prefix}</span>
                      <span
                        className={cn(
                          'text-[10.5px] font-semibold shrink-0',
                          active
                            ? 'text-[#0066cc]/80 dark:text-[#64b5ff]/90'
                            : 'text-[#6e6e73] dark:text-[#a1a1a6]'
                        )}
                      >
                        {bucket.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Keep the switch accessible even when the current folder has all
              or no notes; an active filter must always be reversible. */}
          <div className="pt-3 border-t border-[var(--fm-border-hairline)]">
            <PONoteOnlyFilter
              count={counts.withNotes}
              checked={poNumberFilter.hasNoteOnly}
              onChange={(checked) => setPoNumberFilter((prev) => ({ ...prev, hasNoteOnly: checked }))}
            />
          </div>
        </div>
      )}

      {activeKey === 'branch' && (
        <div className="space-y-0.5 max-h-60 overflow-y-auto overscroll-contain apple-thin-scrollbar">
          <button
            type="button"
            aria-pressed={branchFilter === 'all'}
            onClick={() => { setBranchFilter('all'); closeAndRestoreFocus(); }}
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
              aria-pressed={branchFilter === br.name}
              onClick={() => { setBranchFilter(br.name); closeAndRestoreFocus(); }}
              className={optionBtn(branchFilter === br.name)}
            >
              <span className="truncate">{br.name}</span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                {renderCountBadge(br.count, branchFilter === br.name)}
                {branchFilter === br.name && <SFCheckmark size={11} />}
              </span>
            </button>
          ))}
        </div>
      )}

      {activeKey === 'vendor' && (
        <div className="space-y-1.5">
          <div className="relative group">
            <SFMagnifyingglass
              size={13}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6e6e73] dark:text-[#a1a1a6] group-focus-within:text-[#0071e3] dark:group-focus-within:text-[#2997ff] pointer-events-none transition-colors"
            />
            <input
              ref={vendorSearchInputRef}
              type="text"
              value={vendorSearch}
              onChange={(e) => setVendorSearch(e.target.value)}
              aria-label="Tìm nhà cung cấp"
              placeholder="Tìm nhanh NCC (không cần dấu)..."
              className="w-full select-text h-9 [@media(pointer:coarse)]:h-11 rounded-full border-0 bg-[var(--fm-surface-input)] pl-8 pr-8 text-[16px] sm:text-[12.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#a1a1a6] focus:bg-[var(--fm-surface-input-focus)] apple-input-recessed apple-input-focus"
            />
            {vendorSearch && (
              <CloseButton
                onClick={() => setVendorSearch('')}
                size="xs"
                className="absolute right-2 inset-y-0 my-auto"
                label="Xoá tìm kiếm NCC"
                title="Xoá"
              />
            )}
          </div>
          <div className="space-y-0.5 max-h-56 overflow-y-auto overscroll-contain apple-thin-scrollbar">
            {!vendorSearch.trim() && (
              <button
                type="button"
                aria-pressed={vendorFilter === 'all'}
                  onClick={() => { setVendorFilter('all'); closeAndRestoreFocus(); }}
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
                  aria-pressed={vendorFilter === v.name}
                  onClick={() => { setVendorFilter(v.name); closeAndRestoreFocus(); }}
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
          <div className="space-y-2 page-glide-enter">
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
                  className="px-2.5 py-0.5 rounded-full apple-chip-raised text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] transition-[background-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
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
                  className="px-2.5 py-0.5 rounded-full apple-chip-raised text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] transition-[background-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
                >
                  7 ngày
                </button>
              </div>
            </div>

            {/* Interactive From / To Target Selector Pills */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={pickingEnd === 'from'}
                  onClick={() => setPickingEnd('from')}
                className={cn(
                  'px-2.5 py-1.5 rounded-control border-0 text-left transition-[background-color,color] duration-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/45',
                  pickingEnd === 'from'
                    ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22 apple-chip-active'
                    : 'apple-chip-raised'
                )}
              >
                <div className={cn('text-[10.5px] font-semibold', pickingEnd === 'from' ? 'text-[#0071e3] dark:text-[#5ac8fa]' : 'text-[#6e6e73] dark:text-[#a1a1a6]')}>
                  Từ ngày
                </div>
                <div className={cn('text-[12px] font-bold tabular-nums', pickingEnd === 'from' ? 'text-[#0066cc] dark:text-[#64d2ff]' : 'text-[#1d1d1f] dark:text-[#f5f5f7]')}>
                  {dateFrom ? formatISODateVi(dateFrom) : 'Chọn ngày'}
                </div>
              </button>
              <button
                type="button"
                aria-pressed={pickingEnd === 'to'}
                  onClick={() => setPickingEnd('to')}
                className={cn(
                  'px-2.5 py-1.5 rounded-control border-0 text-left transition-[background-color,color] duration-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/45',
                  pickingEnd === 'to'
                    ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22 apple-chip-active'
                    : 'apple-chip-raised'
                )}
              >
                <div className={cn('text-[10px] font-semibold', pickingEnd === 'to' ? 'text-[#0071e3] dark:text-[#5ac8fa]' : 'text-[#6e6e73] dark:text-[#98989d]')}>
                  Đến ngày
                </div>
                <div className={cn('text-[12px] font-bold tabular-nums', pickingEnd === 'to' ? 'text-[#0066cc] dark:text-[#64d2ff]' : 'text-[#1d1d1f] dark:text-[#f5f5f7]')}>
                  {dateTo ? formatISODateVi(dateTo) : 'Chọn ngày'}
                </div>
              </button>
            </div>

            {/* Unified Apple 2027 Calendar Header */}
            <AppleCalendarHeader
              viewYear={viewYear}
              viewMonth={viewMonth}
              isMonthYearPickerOpen={showMonthYearPicker}
              onToggleMonthYearPicker={() => setShowMonthYearPicker((v) => !v)}
              onPrevMonth={goPrevMonth}
              onNextMonth={goNextMonth}
              compact
            />

            {showMonthYearPicker ? (
              <AppleCalendarMonthYearPicker
                viewYear={viewYear}
                viewMonth={viewMonth}
                onSelectYear={(y) => setViewYear(y)}
                onSelectMonth={(m) => {
                  setViewMonth(m);
                  setShowMonthYearPicker(false);
                }}
              />
            ) : (
              <>
                <AppleCalendarWeekdayRow compact />

                {/* Unified Apple 2027 Calendar Grid with Seamless Range Ribbon, Directional Slide & PO-Day Dots */}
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
                      className="group/day relative h-8 w-full flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 focus-visible:rounded-full"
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
                          'relative z-10',
                          getAppleCalendarDayClass({
                            isSelected: isEndpoint,
                            isToday,
                            inMonth: cell.inMonth,
                            isInRange,
                            compact: true,
                          })
                        )}
                      >
                        {cell.day}
                      </span>
                      {!isEndpoint && dayOrderCount > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-[1px] left-1/2 -translate-x-1/2 z-20 w-1 h-1 rounded-full pointer-events-none bg-[#0071e3]/85 dark:bg-[#64b5ff]/90"
                        />
                      )}
                    </button>
                  );
                })}
                  </div>
                </div>
              </>
            )}

            {/* Action Bar: Instant Done + Clear */}
            <div className="flex items-center justify-between gap-1.5 pt-2">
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
                    className="px-2 py-1 rounded-full text-[11px] font-semibold text-[#d70015] dark:text-[#ff6961] hover:bg-rose-500/10 transition-colors duration-micro cursor-pointer"
                  >
                    Xoá
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeAndRestoreFocus}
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
                    closeAndRestoreFocus();
                  }}
                  aria-pressed={active}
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
            <div className="pt-1.5 mt-1">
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
                onClick={() => { setAmountTier(opt.id); closeAndRestoreFocus(); }}
                aria-pressed={active}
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
                aria-pressed={checked}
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
          <div className="pt-1.5 mt-1.5 space-y-0.5">
            <button
              type="button"
              aria-pressed={checkFilter === 'unchecked'}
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
              aria-pressed={checkFilter === 'checked_unreceived'}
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

      {/* Reset is reversible, not a destructive data action. Preserve the
          shared collapse motion instead of jumping the bottom edge. */}
      <AppleCollapsible open={hasColumnActiveState && !(activeKey === 'deliveryDate' && showCustomCalendar)}>
        <div className="pt-3 mt-3 border-t border-[var(--fm-border-hairline)]">
          <Button type="button" variant="secondary" size="sm" onClick={handleResetCurrentColumn} className="w-full font-semibold [@media(pointer:coarse)]:min-h-[44px]">
            Đặt lại bộ lọc cột này
          </Button>
        </div>
      </AppleCollapsible>
    </div>,
    document.body
  );
};
