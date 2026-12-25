import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SFCalendar, SFChevronLeft, SFChevronRight } from 'sf-symbols-lib';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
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
  hideFooterPresets?: boolean;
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
  hideFooterPresets = false,
}) => {
  const todayISO = getVietnamTodayISO();
  const initialParsed = parseISO(value) ?? parseISO(todayISO) ?? { year: 2026, month: 11, day: 21 };

  const [isOpen, setIsOpen] = useState(false);
  const [isMobileModal, setIsMobileModal] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [viewYear, setViewYear] = useState(initialParsed.year);
  const [viewMonth, setViewMonth] = useState(initialParsed.month);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileModal(e.matches);
    setIsMobileModal(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const popoverCoords = useAnchoredPopover({
    active: shouldRender && !isMobileModal,
    anchorEl: triggerRef.current,
    popoverWidth: 292,
    preferredHeight: 336,
    align: 'start',
    gap: 6,
    margin: 10,
    disableWhen: (w) => w < 640,
    onAnchorHidden: isOpen ? () => setIsOpen(false) : undefined,
  });

  useEffect(() => {
    if (isOpen) {
      const parsed = parseISO(value) ?? parseISO(todayISO);
      if (parsed) {
        setViewYear(parsed.year);
        setViewMonth(parsed.month);
      }
    }
  }, [isOpen, value, todayISO]);

  useDialogA11y({
    active: shouldRender,
    isExiting,
    containerRef: popoverRef,
    onEscape: () => setIsOpen(false),
    closeOnEsc: true,
    lockScroll: isMobileModal,
    trapFocus: true,
    initialFocus: true,
    restoreFocus: true,
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: PointerEvent) => {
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
    document.addEventListener('pointerdown', handleOutside);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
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
          'w-full h-9 px-3 rounded-xl bg-white dark:bg-[#1c1c1e] border text-[14px] sm:text-[13.5px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center justify-between gap-2 transition-[border-color,transform] duration-micro ease-spring active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/35 focus-visible:border-[#0071e3] cursor-pointer disabled:opacity-50',
          isOpen
            ? 'border-[#0071e3] ring-2 ring-[#0071e3]/20'
            : 'border-black/12 dark:border-white/15 hover:border-black/25 dark:hover:border-white/25'
        )}
      >
        <span className={value ? 'text-[#1d1d1f] dark:text-[#f5f5f7]' : 'text-[#6e6e73] dark:text-[#98989f] font-normal'}>
          {value ? formatISODateVi(value) : placeholder}
        </span>
        <SFCalendar size={14} className="text-[#0071e3] dark:text-[#4da6ff] shrink-0" />
      </button>

      {shouldRender &&
        (isMobileModal || popoverCoords) &&
        createPortal(
          <div
            className={cn(
              isMobileModal && 'fixed inset-0 flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-[max(0.75rem,env(safe-area-inset-top,0px))]'
            )}
            style={isMobileModal ? { zIndex: zIndexTokens.dialog + 10 } : undefined}
          >
            {isMobileModal && (
              <div
                aria-hidden="true"
                onClick={() => setIsOpen(false)}
                className={cn(
                  'fixed inset-0 bg-black/45 dark:bg-black/70',
                  isExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter pointer-events-auto'
                )}
              />
            )}
            <div
              ref={popoverRef}
              tabIndex={-1}
              role="dialog"
              aria-modal={isMobileModal || undefined}
              aria-label="Lịch chọn ngày"
              style={
                isMobileModal
                  ? { zIndex: zIndexTokens.dialog + 11 }
                  : {
                      position: 'fixed',
                      top: popoverCoords!.placement === 'bottom' ? popoverCoords!.top : undefined,
                      bottom: popoverCoords!.placement === 'top' ? popoverCoords!.bottom : undefined,
                      left: popoverCoords!.left,
                      width: popoverCoords!.width,
                      maxHeight: popoverCoords!.maxHeight,
                      zIndex: zIndexTokens.dialog + 10,
                      transformOrigin: `${popoverCoords!.originX} ${popoverCoords!.originY}`,
                    }
              }
              className={cn(
                'overflow-y-auto scrollbar-thin rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/12 shadow-fm-popover dark:shadow-fm-popover-dark p-3.5 select-none outline-none will-change-[transform,opacity] [transform:translateZ(0)]',
                isMobileModal && 'relative z-10 w-full max-w-[340px] max-h-[85dvh] pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]',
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
                  className="w-7 h-7 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:h-10 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.06] dark:hover:bg-white/10 transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
                >
                  <SFChevronLeft size={12} />
                </button>
                <button
                  type="button"
                  onClick={goNextMonth}
                  aria-label="Tháng sau"
                  className="w-7 h-7 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:h-10 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.06] dark:hover:bg-white/10 transition-[background-color,transform] duration-micro ease-spring active:scale-90 cursor-pointer"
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
                      'w-10 h-10 min-h-[40px] sm:w-9 sm:h-9 sm:min-h-0 mx-auto rounded-full text-[13px] tabular-nums flex items-center justify-center transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 cursor-pointer',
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
            {!hideFooterPresets && (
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
            )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
