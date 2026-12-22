import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SFCalendar,
  SFCheckmark,
  SFChevronDown,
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
import type { POAmountTier, PODatePreset, POSortDir, POSortKey } from './POActiveFilterStrip';

export type POColumnPopoverKey = 'branch' | 'vendor' | 'deliveryDate' | 'grandTotal' | 'status';

export interface POColumnFilterPopoverProps {
  openPopover: POColumnPopoverKey | null;
  anchorEl: HTMLElement | null;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  sortKey: POSortKey | null;
  sortDir: POSortDir;
  onSetSort: (key: POSortKey | null, dir: POSortDir) => void;
  uniqueBranches: string[];
  branchFilter: string;
  setBranchFilter: (v: string) => void;
  filteredVendors: string[];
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
  onlyNeedsReview: boolean;
  setOnlyNeedsReview: (v: boolean) => void;
  onClose: () => void;
}

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const DATE_OPTIONS: Array<{ id: PODatePreset; label: string }> = [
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

const TITLES: Record<POColumnPopoverKey, string> = {
  branch: 'Số PO & Kho nhận',
  vendor: 'Nhà Cung Cấp',
  deliveryDate: 'Ngày Giao',
  grandTotal: 'Tổng Tiền Hàng',
  status: 'Trạng Thái',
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
  onlyNeedsReview,
  setOnlyNeedsReview,
  onClose,
}) => {
  const isOpen = Boolean(openPopover);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [renderedKey, setRenderedKey] = useState<POColumnPopoverKey | null>(openPopover);
  const [coords, setCoords] = useState<{ top: number; left: number; originX: string; originY: string } | null>(null);
  const lastAnchorRef = useRef<HTMLElement | null>(null);

  // Apple HIG Inline Calendar Date Range Picker state
  const todayISO = getVietnamTodayISO();
  const initialDate = parseISO(dateFrom) ?? parseISO(dateTo) ?? parseISO(todayISO) ?? { year: 2026, month: 11, day: 22 };
  const [showCustomCalendar, setShowCustomCalendar] = useState(datePreset === 'custom');
  const [viewYear, setViewYear] = useState(initialDate.year);
  const [viewMonth, setViewMonth] = useState(initialDate.month);

  useEffect(() => {
    if (openPopover) {
      setRenderedKey(openPopover);
      if (openPopover === 'deliveryDate') {
        setShowCustomCalendar(datePreset === 'custom' || Boolean(dateFrom || dateTo));
        const parsed = parseISO(dateFrom) ?? parseISO(dateTo) ?? parseISO(todayISO);
        if (parsed) {
          setViewYear(parsed.year);
          setViewMonth(parsed.month);
        }
      }
    }
  }, [openPopover, datePreset, dateFrom, dateTo, todayISO]);

  useEffect(() => {
    if (anchorEl) {
      lastAnchorRef.current = anchorEl;
    }
  }, [anchorEl]);

  const activeKey = openPopover ?? renderedKey;
  const popoverWidth = activeKey === 'deliveryDate' ? 304 : activeKey === 'vendor' ? 296 : 272;

  useLayoutEffect(() => {
    if (!shouldRender || !activeKey) return;
    const el = anchorEl ?? lastAnchorRef.current;
    if (!el) return;

    const updatePosition = () => {
      const rect = el.getBoundingClientRect();
      const margin = 10;
      const estimatedH =
        activeKey === 'deliveryDate' ? (showCustomCalendar ? 520 : 340) : 340;

      const alignRight = activeKey === 'grandTotal' || activeKey === 'status';
      let left = alignRight ? rect.right - popoverWidth : rect.left;
      left = Math.max(margin, Math.min(left, window.innerWidth - popoverWidth - margin));

      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const openAbove = spaceBelow < Math.min(estimatedH, 320) && rect.top > estimatedH * 0.6;
      const top = openAbove
        ? Math.max(margin, rect.top - estimatedH - 6)
        : Math.max(margin, rect.bottom + 6);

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
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [shouldRender, activeKey, anchorEl, popoverWidth, showCustomCalendar]);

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
    while (cells.length < 42) {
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
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handlePickCalendarDate = (iso: string) => {
    setDatePreset('custom');
    if (!dateFrom || (dateFrom && dateTo)) {
      setDateFrom(iso);
      setDateTo('');
      return;
    }
    if (iso < dateFrom) {
      setDateTo(dateFrom);
      setDateFrom(iso);
    } else {
      setDateTo(iso);
    }
  };

  if (!shouldRender || !activeKey || !coords || typeof document === 'undefined') {
    return null;
  }

  const sortCfg = POPOVER_SORT_CONFIG[activeKey];
  const currentSortMode: 'default' | 'asc' | 'desc' =
    sortKey === sortCfg.sortKey ? sortDir : 'default';
  const activeSortIndex = currentSortMode === 'default' ? 0 : currentSortMode === 'asc' ? 1 : 2;

  const optionBtn = (active: boolean) =>
    cn(
      'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] text-[13px] text-left transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer',
      active
        ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64b5ff] font-semibold'
        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] font-medium'
    );

  return createPortal(
    <div
      key={activeKey}
      ref={popoverRef}
      role="dialog"
      aria-label={`Bộ lọc ${TITLES[activeKey]}`}
      style={{
        position: 'fixed',
        top: coords.top,
        left: coords.left,
        width: popoverWidth,
        zIndex: zIndexTokens.dialog,
        transformOrigin: `${coords.originX} ${coords.originY}`,
      }}
      className={cn(
        'rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/[0.09] dark:border-white/[0.14] shadow-[0_20px_52px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-[0_20px_52px_rgba(0,0,0,0.62)] p-3 select-none',
        isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter pointer-events-auto'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
        <span className="text-[13px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.012em]">
          {TITLES[activeKey]}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bộ lọc"
          className="w-6 h-6 rounded-full flex items-center justify-center text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
        >
          <SFXmark size={10} />
        </button>
      </div>

      {/* Unified Apple HIG Segmented Sort Control with GPU Sliding Pill */}
      <div className="mb-2.5 pb-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div
          role="radiogroup"
          aria-label={`Sắp xếp ${TITLES[activeKey]}`}
          className="relative grid grid-cols-3 p-1 rounded-[12px] bg-[#f2f2f7] dark:bg-[#2c2c2e] shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)]"
        >
          {/* Fluid Apple Spring Sliding Pill */}
          <div
            aria-hidden="true"
            className="absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-[9px] bg-white dark:bg-[#3a3a3c] shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0.5px_1px_rgba(0,0,0,0.06)] pointer-events-none transition-transform duration-200 ease-spring will-change-transform"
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

      {/* Column-Specific Filter Body */}
      {activeKey === 'branch' && (
        <div className="space-y-1 max-h-60 overflow-y-auto scrollbar-thin">
          <button
            type="button"
            onClick={() => { setBranchFilter('all'); onClose(); }}
            className={optionBtn(branchFilter === 'all')}
          >
            <span>Tất cả kho nhận</span>
            {branchFilter === 'all' && <SFCheckmark size={12} />}
          </button>
          {uniqueBranches.map((br) => (
            <button
              key={br}
              type="button"
              onClick={() => { setBranchFilter(br); onClose(); }}
              className={optionBtn(branchFilter === br)}
            >
              <span className="truncate">{br}</span>
              {branchFilter === br && <SFCheckmark size={12} />}
            </button>
          ))}
          <div className="pt-2 mt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setOnlyNeedsReview(!onlyNeedsReview)}
              className={optionBtn(onlyNeedsReview)}
            >
              <span>Chỉ hiện đơn cần kiểm tra</span>
              {onlyNeedsReview && <SFCheckmark size={12} />}
            </button>
          </div>
        </div>
      )}

      {activeKey === 'vendor' && (
        <div className="space-y-2">
          <div className="relative">
            <SFMagnifyingglass
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6e6e73] pointer-events-none"
            />
            <input
              type="text"
              value={vendorSearch}
              onChange={(e) => setVendorSearch(e.target.value)}
              placeholder="Tìm nhanh NCC..."
              className="w-full h-8.5 pl-8 pr-2.5 rounded-[10px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-transparent focus:border-[#0071e3] text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none transition-colors duration-micro"
            />
          </div>
          <div className="space-y-0.5 max-h-56 overflow-y-auto scrollbar-thin">
            <button
              type="button"
              onClick={() => { setVendorFilter('all'); onClose(); }}
              className={optionBtn(vendorFilter === 'all')}
            >
              <span>Tất cả nhà cung cấp</span>
              {vendorFilter === 'all' && <SFCheckmark size={12} />}
            </button>
            {filteredVendors.length === 0 ? (
              <div className="py-4 text-center text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
                Không có NCC phù hợp
              </div>
            ) : (
              filteredVendors.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => { setVendorFilter(v); onClose(); }}
                  className={optionBtn(vendorFilter === v)}
                >
                  <span className="truncate">{v}</span>
                  {vendorFilter === v && <SFCheckmark size={12} />}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {activeKey === 'deliveryDate' && (
        <div className="space-y-1">
          {DATE_OPTIONS.map((opt) => (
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
              className={optionBtn(datePreset === opt.id)}
            >
              <span>{opt.label}</span>
              {datePreset === opt.id && <SFCheckmark size={12} />}
            </button>
          ))}

          {/* Apple HIG Custom Date Range Trigger & Inline Calendar */}
          <div className="pt-2 mt-1.5 border-t border-black/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setShowCustomCalendar((prev) => !prev)}
              className={cn(
                'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] text-[12.5px] font-semibold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer',
                showCustomCalendar || datePreset === 'custom'
                  ? 'bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0066cc] dark:text-[#64b5ff]'
                  : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07]'
              )}
            >
              <span className="inline-flex items-center gap-2">
                <SFCalendar size={13} />
                <span>Chọn khoảng ngày tuỳ chỉnh</span>
              </span>
              <SFChevronDown
                size={10}
                className={cn(
                  'transition-transform duration-micro ease-spring',
                  showCustomCalendar ? 'rotate-180' : ''
                )}
              />
            </button>

            {showCustomCalendar && (
              <div className="mt-2 p-2.5 rounded-[16px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/80 border border-black/[0.06] dark:border-white/[0.08] space-y-2.5 animate-fade-in-up">
                {/* Selected Range Readout Pills */}
                <div className="grid grid-cols-2 gap-1.5">
                  <div
                    className={cn(
                      'px-2.5 py-1.5 rounded-[10px] bg-white dark:bg-[#1c1c1e] border text-left transition-colors duration-micro',
                      !dateFrom || (dateFrom && dateTo)
                        ? 'border-[#0071e3]/50'
                        : 'border-black/[0.08] dark:border-white/[0.1]'
                    )}
                  >
                    <div className="text-[10px] font-semibold text-[#6e6e73] dark:text-[#98989d]">
                      Từ ngày
                    </div>
                    <div className="text-[12px] font-bold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                      {dateFrom ? formatISODateVi(dateFrom) : 'Chọn ngày'}
                    </div>
                  </div>
                  <div
                    className={cn(
                      'px-2.5 py-1.5 rounded-[10px] bg-white dark:bg-[#1c1c1e] border text-left transition-colors duration-micro',
                      dateFrom && !dateTo
                        ? 'border-[#0071e3]/70 ring-2 ring-[#0071e3]/15'
                        : 'border-black/[0.08] dark:border-white/[0.1]'
                    )}
                  >
                    <div className="text-[10px] font-semibold text-[#6e6e73] dark:text-[#98989d]">
                      Đến ngày
                    </div>
                    <div className="text-[12px] font-bold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                      {dateTo ? formatISODateVi(dateTo) : 'Chọn ngày'}
                    </div>
                  </div>
                </div>

                {/* Apple Calendar Month Bar */}
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[13px] font-bold tracking-[-0.012em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                    Tháng {viewMonth + 1}, {viewYear}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={goPrevMonth}
                      aria-label="Tháng trước"
                      className="w-6.5 h-6.5 rounded-full flex items-center justify-center bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/[0.1] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
                    >
                      <SFChevronLeft size={10} />
                    </button>
                    <button
                      type="button"
                      onClick={goNextMonth}
                      aria-label="Tháng sau"
                      className="w-6.5 h-6.5 rounded-full flex items-center justify-center bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/[0.1] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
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
                      className="h-6 flex items-center justify-center text-[10.5px] font-bold text-[#6e6e73] dark:text-[#98989d]"
                    >
                      {wd}
                    </div>
                  ))}
                </div>

                {/* Days Grid with Continuous Apple Range Highlight */}
                <div className="grid grid-cols-7 gap-y-0.5">
                  {calendarCells.map((cell) => {
                    const isStart = Boolean(dateFrom && cell.iso === dateFrom);
                    const isEnd = Boolean(dateTo && cell.iso === dateTo);
                    const isEndpoint = isStart || isEnd;
                    const isInRange = Boolean(
                      dateFrom && dateTo && cell.iso > dateFrom && cell.iso < dateTo
                    );
                    const isToday = cell.iso === todayISO;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => handlePickCalendarDate(cell.iso)}
                        className={cn(
                          'relative h-7.5 w-full flex items-center justify-center text-[12px] tabular-nums transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                          isEndpoint
                            ? 'rounded-full bg-[#0071e3] dark:bg-[#0a84ff] text-white font-bold shadow-[0_2px_8px_rgba(0,113,227,0.32)]'
                            : isInRange
                            ? 'bg-[#0071e3]/14 dark:bg-[#0a84ff]/24 text-[#0066cc] dark:text-[#64b5ff] font-semibold'
                            : cell.inMonth
                            ? 'rounded-full text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] font-medium'
                            : 'rounded-full text-[#86868b]/55 dark:text-[#636366] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] font-normal'
                        )}
                      >
                        <span>{cell.day}</span>
                        {isToday && !isEndpoint && (
                          <span className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Quick Range Actions */}
                <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-black/[0.06] dark:border-white/[0.08]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom(todayISO);
                        setDateTo(todayISO);
                        setDatePreset('custom');
                      }}
                      className="px-2 py-1 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/[0.1] text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:border-[#0071e3]/45 transition-[border-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
                    >
                      Hôm nay
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom(todayISO);
                        setDateTo(addDaysToISO(todayISO, 6));
                        setDatePreset('custom');
                      }}
                      className="px-2 py-1 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.07] dark:border-white/[0.1] text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:border-[#0071e3]/45 transition-[border-color,transform] duration-micro ease-spring active:scale-95 cursor-pointer"
                    >
                      7 ngày
                    </button>
                  </div>
                  {(dateFrom || dateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                        setDatePreset('all');
                      }}
                      className="px-2 py-1 rounded-full text-[11px] font-semibold text-[#ff3b30] dark:text-[#ff453a] hover:bg-rose-500/10 transition-colors duration-micro cursor-pointer"
                    >
                      Xoá
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeKey === 'grandTotal' && (
        <div className="space-y-1">
          {AMOUNT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => { setAmountTier(opt.id); onClose(); }}
              className={optionBtn(amountTier === opt.id)}
            >
              <span>{opt.label}</span>
              {amountTier === opt.id && <SFCheckmark size={12} />}
            </button>
          ))}
        </div>
      )}

      {activeKey === 'status' && (
        <div className="space-y-1">
          {STATUS_OPTIONS.map((opt) => {
            const checked = statusFilters.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onToggleStatus(opt.id)}
                className={optionBtn(checked)}
              >
                <span className="inline-flex items-center gap-2">
                  <span className={cn('w-2 h-2 rounded-full shrink-0', opt.dot)} />
                  <span>{opt.label}</span>
                </span>
                {checked && <SFCheckmark size={12} />}
              </button>
            );
          })}
          {statusFilters.length > 0 && (
            <button
              type="button"
              onClick={onClearStatus}
              className="w-full mt-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-center text-[12px] font-semibold text-[#0071e3] dark:text-[#4da6ff] hover:underline cursor-pointer"
            >
              Hiện tất cả trạng thái
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};
