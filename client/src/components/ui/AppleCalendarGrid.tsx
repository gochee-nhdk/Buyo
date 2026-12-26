import React from 'react';
import { SFChevronDown, SFChevronLeft, SFChevronRight } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';

export const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

export const MONTH_NAMES_VI = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
] as const;

export const APPLE_CALENDAR_SURFACE_CLASS =
  'rounded-[22px] bg-white dark:bg-[#1c1c1e] ring-1 ring-black/[0.08] dark:ring-white/[0.12] shadow-[0_20px_54px_rgba(0,0,0,0.14),0_4px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.68)] p-3.5 select-none';

export const APPLE_CALENDAR_FOOTER_CLASS =
  'border-t border-black/[0.06] dark:border-white/[0.08] pt-3 mt-2.5 flex items-center justify-between gap-2';

export interface AppleCalendarCell {
  iso: string;
  year: number;
  month: number;
  day: number;
  inMonth: boolean;
}

export function formatCalendarISO(year: number, monthZeroBased: number, day: number): string {
  const dt = new Date(Date.UTC(year, monthZeroBased, day));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Builds the exact weeks needed for a given month (4, 5, or 6 rows, never an extra empty trailing week).
 */
export function buildCalendarMonthCells(year: number, monthZeroBased: number): AppleCalendarCell[] {
  const firstOfMonth = new Date(Date.UTC(year, monthZeroBased, 1));
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7; // Monday=0..Sunday=6
  const daysInMonth = new Date(Date.UTC(year, monthZeroBased + 1, 0)).getUTCDate();
  const cells: AppleCalendarCell[] = [];

  for (let i = startOffset - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(year, monthZeroBased, -i));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const d = dt.getUTCDate();
    cells.push({
      iso: formatCalendarISO(y, m, d),
      year: y,
      month: m,
      day: d,
      inMonth: false,
    });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      iso: formatCalendarISO(year, monthZeroBased, d),
      year,
      month: monthZeroBased,
      day: d,
      inMonth: true,
    });
  }

  const remaining = (7 - (cells.length % 7)) % 7;
  for (let i = 1; i <= remaining; i++) {
    const dt = new Date(Date.UTC(year, monthZeroBased + 1, i));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const d = dt.getUTCDate();
    cells.push({
      iso: formatCalendarISO(y, m, d),
      year: y,
      month: m,
      day: d,
      inMonth: false,
    });
  }

  return cells;
}

export function getAppleCalendarDayClass({
  isSelected,
  isToday,
  inMonth,
  isInRange = false,
  compact = false,
}: {
  isSelected: boolean;
  isToday: boolean;
  inMonth: boolean;
  isInRange?: boolean;
  compact?: boolean;
}): string {
  return cn(
    compact
      ? 'w-[30px] h-[30px] text-[12.5px]'
      : 'w-[34px] h-[34px] text-[13.5px]',
    'mx-auto rounded-full tabular-nums flex items-center justify-center transition-[background-color,color,transform,box-shadow] duration-micro ease-spring active:scale-[0.92] cursor-pointer',
    isSelected
      ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white font-semibold shadow-[0_2px_8px_rgba(0,113,227,0.32)]'
      : isToday
      ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22 text-[#0071e3] dark:text-[#4da6ff] font-semibold ring-1 ring-[#0071e3]/30'
      : isInRange
      ? 'text-[#0066cc] dark:text-[#64b5ff] font-semibold hover:bg-[#0071e3]/15'
      : inMonth
      ? 'text-[#1d1d1f] dark:text-[#f5f5f7] font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
      : 'text-[#c7c7cc] dark:text-[#48484a] font-normal hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
  );
}

interface AppleCalendarHeaderProps {
  viewYear: number;
  viewMonth: number;
  isMonthYearPickerOpen: boolean;
  onToggleMonthYearPicker: () => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  compact?: boolean;
}

export const AppleCalendarHeader: React.FC<AppleCalendarHeaderProps> = ({
  viewYear,
  viewMonth,
  isMonthYearPickerOpen,
  onToggleMonthYearPicker,
  onPrevMonth,
  onNextMonth,
  compact = false,
}) => (
  <div className={cn('flex items-center justify-between gap-2', compact ? 'mb-1.5 px-0.5' : 'mb-2.5 px-0.5')}>
    <button
      type="button"
      onClick={onToggleMonthYearPicker}
      aria-expanded={isMonthYearPickerOpen}
      aria-label={`Chọn nhanh tháng và năm, hiện tại Tháng ${viewMonth + 1}, ${viewYear}`}
      className="inline-flex items-center gap-1.5 px-2 py-1 -ml-1 rounded-[10px] text-[14px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
    >
      <span className="tabular-nums">
        Tháng {viewMonth + 1}, {viewYear}
      </span>
      <SFChevronDown
        size={11}
        className={cn(
          'text-[#0071e3] dark:text-[#4da6ff] transition-transform duration-180 ease-spring',
          isMonthYearPickerOpen && 'rotate-180'
        )}
      />
    </button>

    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={onPrevMonth}
        aria-label="Tháng trước"
        className="w-[30px] h-[30px] [@media(pointer:coarse)]:w-9 [@media(pointer:coarse)]:h-9 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.92] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]"
      >
        <SFChevronLeft size={11} />
      </button>
      <button
        type="button"
        onClick={onNextMonth}
        aria-label="Tháng sau"
        className="w-[30px] h-[30px] [@media(pointer:coarse)]:w-9 [@media(pointer:coarse)]:h-9 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.92] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]"
      >
        <SFChevronRight size={11} />
      </button>
    </div>
  </div>
);

interface AppleCalendarMonthYearPickerProps {
  viewYear: number;
  viewMonth: number;
  onSelectYear: (year: number) => void;
  onSelectMonth: (monthZeroBased: number) => void;
  minYear?: number;
  maxYear?: number;
}

export const AppleCalendarMonthYearPicker: React.FC<AppleCalendarMonthYearPickerProps> = ({
  viewYear,
  viewMonth,
  onSelectYear,
  onSelectMonth,
  minYear = 2015,
  maxYear = 2045,
}) => (
  <div className="space-y-2.5 py-1 animate-in fade-in duration-150">
    {/* Inline Year Stepper */}
    <div className="flex items-center justify-between px-1 py-1 rounded-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] ring-1 ring-black/[0.05] dark:ring-white/[0.08]">
      <button
        type="button"
        onClick={() => onSelectYear(Math.max(minYear, viewYear - 1))}
        disabled={viewYear <= minYear}
        aria-label="Năm trước"
        className="w-7 h-7 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.07] dark:hover:bg-white/[0.12] disabled:opacity-35 transition-[background-color,transform] duration-micro active:scale-[0.92] cursor-pointer"
      >
        <SFChevronLeft size={10.5} />
      </button>
      <span className="text-[13.5px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
        Năm {viewYear}
      </span>
      <button
        type="button"
        onClick={() => onSelectYear(Math.min(maxYear, viewYear + 1))}
        disabled={viewYear >= maxYear}
        aria-label="Năm sau"
        className="w-7 h-7 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.07] dark:hover:bg-white/[0.12] disabled:opacity-35 transition-[background-color,transform] duration-micro active:scale-[0.92] cursor-pointer"
      >
        <SFChevronRight size={10.5} />
      </button>
    </div>

    {/* Compact 12-Month Grid */}
    <div className="grid grid-cols-3 gap-1.5">
      {MONTH_NAMES_VI.map((label, idx) => {
        const active = idx === viewMonth;
        return (
          <button
            key={label}
            type="button"
            onClick={() => onSelectMonth(idx)}
            className={cn(
              'h-9 rounded-[11px] text-[12.5px] transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.95] cursor-pointer',
              active
                ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white font-semibold shadow-[0_2px_8px_rgba(0,113,227,0.32)]'
                : 'bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] font-medium hover:bg-[#0071e3]/12 dark:hover:bg-[#0a84ff]/20 hover:text-[#0071e3] dark:hover:text-[#4da6ff]'
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  </div>
);

export const AppleCalendarWeekdayRow: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className={cn('grid grid-cols-7', compact ? 'mb-0.5' : 'mb-1')}>
    {WEEKDAYS_VI.map((wd) => (
      <div
        key={wd}
        className={cn(
          'flex items-center justify-center text-[11.5px] font-semibold tracking-[0.02em] text-[#86868b] dark:text-[#98989f]',
          compact ? 'h-6' : 'h-7'
        )}
      >
        {wd}
      </div>
    ))}
  </div>
);
