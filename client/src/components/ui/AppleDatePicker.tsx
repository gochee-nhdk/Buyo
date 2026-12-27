import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SFCalendar } from 'sf-symbols-lib';
import {
  APPLE_CALENDAR_FOOTER_CLASS,
  APPLE_CALENDAR_SURFACE_CLASS,
  AppleCalendarHeader,
  AppleCalendarMonthYearPicker,
  AppleCalendarWeekdayRow,
  buildCalendarMonthCells,
  getAppleCalendarDayClass,
} from '@/components/ui/AppleCalendarGrid';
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

function parseISO(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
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
  const [showMonthYearPicker, setShowMonthYearPicker] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChangeMedia = (e: MediaQueryListEvent) => setIsMobileModal(e.matches);
    setIsMobileModal(mq.matches);
    mq.addEventListener('change', onChangeMedia);
    return () => mq.removeEventListener('change', onChangeMedia);
  }, []);

  const popoverCoords = useAnchoredPopover({
    active: shouldRender && !isMobileModal,
    anchorEl: triggerRef.current,
    popoverWidth: 296,
    preferredHeight: 332,
    align: 'start',
    gap: 6,
    margin: 10,
    disableWhen: (w) => w < 640,
    onAnchorHidden: isOpen ? () => setIsOpen(false) : undefined,
  });

  useEffect(() => {
    if (isOpen) {
      setShowMonthYearPicker(false);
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
    onEscape: () => {
      if (showMonthYearPicker) {
        setShowMonthYearPicker(false);
      } else {
        setIsOpen(false);
      }
    },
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

  const calendarCells = useMemo(
    () => buildCalendarMonthCells(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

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
          'w-full h-9 px-3 rounded-control border-0 text-[16px] sm:text-[13.5px] font-medium tabular-nums text-fm-textPrimary flex items-center justify-between gap-2 transition-[background-color,color,transform] duration-hover ease-spring active:scale-[0.985] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/35 dark:focus-visible:ring-[#0a84ff]/40 cursor-pointer disabled:opacity-40 shadow-2xs',
          isOpen
            ? 'bg-[var(--fm-surface-input-focus)] ring-2 ring-[#0071e3]/35 dark:ring-[#0a84ff]/40 text-[#0071e3] dark:text-[#5ac8fa]'
            : 'bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09]'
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
                'overflow-y-auto apple-thin-scrollbar outline-none',
                APPLE_CALENDAR_SURFACE_CLASS,
                isMobileModal && 'relative z-10 w-full max-w-[340px] max-h-[85dvh] pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]',
                isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter pointer-events-auto'
              )}
            >
              {/* Unified Apple 2027 Month/Year Header */}
              <AppleCalendarHeader
                viewYear={viewYear}
                viewMonth={viewMonth}
                isMonthYearPickerOpen={showMonthYearPicker}
                onToggleMonthYearPicker={() => setShowMonthYearPicker((v) => !v)}
                onPrevMonth={goPrevMonth}
                onNextMonth={goNextMonth}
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
                  {/* Unified Weekday Labels */}
                  <AppleCalendarWeekdayRow />

                  {/* Dynamic 5-or-6 Row Days Grid */}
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
                            '[@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:h-10',
                            getAppleCalendarDayClass({
                              isSelected,
                              isToday,
                              inMonth: cell.inMonth,
                            })
                          )}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Unified Footer Bar */}
              {!hideFooterPresets && (
                <div className={APPLE_CALENDAR_FOOTER_CLASS}>
                  <button
                    type="button"
                    onClick={() => handleSelect(todayISO)}
                    className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold text-[#0071e3] dark:text-[#4da6ff] bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/26 transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                  >
                    Hôm nay
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelect(tomorrowISO)}
                    className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.05] dark:bg-white/[0.09] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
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
