import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SFCalendar, SFChevronLeft, SFChevronRight } from 'sf-symbols-lib';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { zIndexTokens } from '@/lib/designTokens';
import { cn } from '@/lib/utils';
import { addDaysToISO, formatISODateVi, getVietnamTodayISO } from '@/services/poParser';

export interface AppleDatePickerProps {
  value: string; // YYYY-MM-DD
  onChange: (isoDate: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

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

export const AppleDatePicker: React.FC<AppleDatePickerProps> = ({
  value,
  onChange,
  placeholder = 'Chọn ngày',
  className,
  disabled = false,
  ariaLabel = 'Chọn ngày',
}) => {
  const todayISO = getVietnamTodayISO();
  const initialParsed = parseISO(value) ?? parseISO(todayISO) ?? { year: 2026, month: 11, day: 21 };

  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState(initialParsed.year);
  const [viewMonth, setViewMonth] = useState(initialParsed.month);
  const [popoverCoords, setPopoverCoords] = useState<{ top: number; left: number } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);

  useEffect(() => {
    if (isOpen) {
      const parsed = parseISO(value) ?? parseISO(todayISO);
      if (parsed) {
        setViewYear(parsed.year);
        setViewMonth(parsed.month);
      }
    }
  }, [isOpen, value, todayISO]);

  useLayoutEffect(() => {
    if (!shouldRender || !triggerRef.current) return;
    const updatePosition = () => {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const POPOVER_W = 292;
      const POPOVER_H = 336;
      const margin = 8;
      let left = rect.left;
      if (left + POPOVER_W > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - POPOVER_W - margin);
      }
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < POPOVER_H + margin && rect.top > POPOVER_H + margin
          ? rect.top - POPOVER_H - 6
          : rect.bottom + 6;
      setPopoverCoords({ top, left });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [shouldRender]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [isOpen]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    // Convert Sunday=0..Saturday=6 to Monday=0..Sunday=6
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

  const handleSelect = (iso: string) => {
    onChange(iso);
    setIsOpen(false);
  };

  const tomorrowISO = addDaysToISO(todayISO, 1);

  return (
    <div className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((v) => !v)}
        className={cn(
          'w-full h-9 px-3 rounded-xl bg-white dark:bg-[#1c1c1e] border text-[14px] sm:text-[13.5px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center justify-between gap-2 transition-[border-color,box-shadow,transform] duration-micro ease-spring active:scale-[0.99] outline-none cursor-pointer disabled:opacity-50',
          isOpen
            ? 'border-[#0071e3] ring-2 ring-[#0071e3]/20'
            : 'border-black/12 dark:border-white/15 hover:border-black/25 dark:hover:border-white/25'
        )}
      >
        <span className={value ? 'text-[#1d1d1f] dark:text-[#f5f5f7]' : 'text-[#86868b] font-normal'}>
          {value ? formatISODateVi(value) : placeholder}
        </span>
        <SFCalendar size={14} className="text-[#0071e3] dark:text-[#4da6ff] shrink-0" />
      </button>

      {shouldRender &&
        popoverCoords &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Lịch chọn ngày"
            style={{
              position: 'fixed',
              top: popoverCoords.top,
              left: popoverCoords.left,
              zIndex: zIndexTokens.dialog + 10,
            }}
            className={cn(
              'w-[292px] rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/12 shadow-[0_18px_48px_rgba(0,0,0,0.16)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.6)] p-3.5 select-none will-change-[transform,opacity] [transform:translateZ(0)]',
              isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter pointer-events-auto'
            )}
          >
            {/* Month Header */}
            <div className="flex items-center justify-between mb-2.5 px-1">
              <div className="text-[14px] font-bold tracking-tight text-[#1d1d1f] dark:text-[#f5f5f7]">
                Tháng {viewMonth + 1}, {viewYear}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  aria-label="Tháng trước"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.06] dark:hover:bg-white/10 transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
                >
                  <SFChevronLeft size={12} />
                </button>
                <button
                  type="button"
                  onClick={goNextMonth}
                  aria-label="Tháng sau"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.06] dark:hover:bg-white/10 transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
                >
                  <SFChevronRight size={12} />
                </button>
              </div>
            </div>

            {/* Weekday Labels */}
            <div className="grid grid-cols-7 mb-1">
              {WEEKDAYS_VI.map((wd) => (
                <div
                  key={wd}
                  className="h-7 flex items-center justify-center text-[11px] font-bold text-[#6e6e73] dark:text-[#98989d]"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Days Grid */}
            <div className="grid grid-cols-7 gap-y-0.5">
              {calendarCells.map((cell) => {
                const isSelected = cell.iso === value;
                const isToday = cell.iso === todayISO;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => handleSelect(cell.iso)}
                    className={cn(
                      'w-9 h-9 mx-auto rounded-full text-[13px] tabular-nums flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
                      isSelected
                        ? 'bg-[#0071e3] text-white font-bold shadow-[0_2px_8px_rgba(0,113,227,0.35)]'
                        : isToday
                        ? 'bg-[#0071e3]/12 text-[#0071e3] dark:text-[#4da6ff] font-bold'
                        : cell.inMonth
                        ? 'text-[#1d1d1f] dark:text-[#f5f5f7] font-medium hover:bg-black/[0.06] dark:hover:bg-white/10'
                        : 'text-[#86868b]/50 dark:text-[#636366] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                    )}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Quick Footer Pills */}
            <div className="mt-3 pt-2.5 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleSelect(todayISO)}
                className="flex-1 h-8 rounded-full bg-black/[0.045] dark:bg-white/[0.08] hover:bg-[#0071e3]/12 hover:text-[#0071e3] dark:hover:text-[#4da6ff] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
              >
                Hôm nay
              </button>
              <button
                type="button"
                onClick={() => handleSelect(tomorrowISO)}
                className="flex-1 h-8 rounded-full bg-black/[0.045] dark:bg-white/[0.08] hover:bg-[#0071e3]/12 hover:text-[#0071e3] dark:hover:text-[#4da6ff] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
              >
                Ngày mai
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
