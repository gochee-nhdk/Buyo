import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import {
  SFClock,
  SFCalendar,
  SFChevronDown,
  SFChevronUp,
} from '@/components/ui/AppleIcon';
import {
  APPLE_CALENDAR_FOOTER_CLASS,
  APPLE_CALENDAR_SURFACE_CLASS,
  AppleCalendarHeader,
  AppleCalendarMonthYearPicker,
  AppleCalendarWeekdayRow,
  buildCalendarMonthCells,
  formatCalendarISO,
  getAppleCalendarDayClass,
} from '@/components/ui/AppleCalendarGrid';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { motionTokens } from '@/lib/motion';

export interface AppleDateTimePickerProps {
  value?: string; // Format: YYYY-MM-DDTHH:mm
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
  embedded?: boolean; // When true, renders directly inside card without collapsible trigger
  defaultOpen?: boolean;
}

const CURRENT_YEAR = new Date().getFullYear();
const MIN_PICKER_YEAR = CURRENT_YEAR - 2;
const MAX_PICKER_YEAR = CURRENT_YEAR + 15;

const pad = (n: number) => n.toString().padStart(2, '0');

export const toDatetimeLocalString = (date: Date): string => {
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  return `${y}-${m}-${d}T${hh}:${mm}`;
};

export const parseDatetimeLocal = (val?: string): Date => {
  if (!val) return new Date(Date.now() + 30 * 60 * 1000);
  const parsed = new Date(val);
  return isNaN(parsed.getTime()) ? new Date(Date.now() + 30 * 60 * 1000) : parsed;
};

export const formatVietnameseDateDisplay = (date: Date): string => {
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);

  const isToday =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();

  const isTomorrow =
    date.getDate() === tomorrow.getDate() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getFullYear() === tomorrow.getFullYear();

  const daysOfWeek = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dayName = daysOfWeek[date.getDay()];

  if (isToday) return `Hôm nay (${pad(date.getDate())}/${pad(date.getMonth() + 1)})`;
  if (isTomorrow) return `Ngày mai (${pad(date.getDate())}/${pad(date.getMonth() + 1)})`;
  return `${dayName}, ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
};

export const AppleDateTimePicker: React.FC<AppleDateTimePickerProps> = ({
  value,
  onChange,
  className,
  embedded = false,
  defaultOpen = false,
}) => {
  const [isOpen, setIsOpen] = useState(embedded || defaultOpen);
  const { shouldRender: shouldRenderDropdown, isExiting: isDropdownExiting } = useAnimatedPresence(
    isOpen,
    motionTokens.duration.exit
  );

  const [showMonthYearPicker, setShowMonthYearPicker] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogPanelRef = useRef<HTMLDivElement>(null);
  const [measuredPickerHeight, setMeasuredPickerHeight] = useState(356);
  const currentDate = useMemo(() => parseDatetimeLocal(value), [value]);

  useEffect(() => {
    if (!shouldRenderDropdown || embedded) return;
    const panel = dialogPanelRef.current;
    if (!panel) return;
    const h = Math.ceil(panel.getBoundingClientRect().height);
    if (h >= 240 && Math.abs(h - measuredPickerHeight) > 4) {
      setMeasuredPickerHeight(h);
    }
  }, [shouldRenderDropdown, embedded, showMonthYearPicker, measuredPickerHeight]);

  // Floating Popover positioning (layout-shift, scroll & short-screen safe)
  const popoverCoords = useAnchoredPopover({
    active: Boolean(shouldRenderDropdown && !embedded),
    anchorEl: triggerRef.current,
    popoverWidth: 296,
    preferredHeight: measuredPickerHeight,
    align: 'center',
    gap: 8,
    margin: 12,
    centerWhenTight: true,
    disableWhen: (w, h) => w < 640 || h < 520,
    onAnchorHidden: isOpen ? () => setIsOpen(false) : undefined,
  });

  // Stack-aware Escape, focus trap, focus restore & scroll lock for modal picker
  useDialogA11y({
    active: Boolean(!embedded && shouldRenderDropdown),
    isExiting: isDropdownExiting,
    containerRef: dialogPanelRef,
    onEscape: () => {
      if (showMonthYearPicker) {
        setShowMonthYearPicker(false);
      } else {
        setIsOpen(false);
      }
    },
    closeOnEsc: true,
    lockScroll: !popoverCoords,
    trapFocus: true,
    initialFocus: true,
    restoreFocus: true,
  });

  // Embedded mode still closes sub-picker on Escape
  useEffect(() => {
    if (!embedded || !showMonthYearPicker) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowMonthYearPicker(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [embedded, showMonthYearPicker]);

  // Calendar navigation state (month & year)
  const [navYear, setNavYear] = useState(currentDate.getFullYear());
  const [navMonth, setNavMonth] = useState(currentDate.getMonth());

  // Close sub-picker if main popover closes
  useEffect(() => {
    if (!isOpen) {
      setShowMonthYearPicker(false);
    }
  }, [isOpen]);

  // Local hours & minutes
  const [hours, setHours] = useState(currentDate.getHours());
  const [minutes, setMinutes] = useState(currentDate.getMinutes());

  // Local input string states for smooth typing
  const [hourInputStr, setHourInputStr] = useState(pad(currentDate.getHours()));
  const [minInputStr, setMinInputStr] = useState(pad(currentDate.getMinutes()));

  // Sync internal state when external value changes
  useEffect(() => {
    const d = parseDatetimeLocal(value);
    setNavYear(d.getFullYear());
    setNavMonth(d.getMonth());
    setHours(d.getHours());
    setMinutes(d.getMinutes());
    setHourInputStr(pad(d.getHours()));
    setMinInputStr(pad(d.getMinutes()));
  }, [value]);

  const calendarCells = useMemo(
    () => buildCalendarMonthCells(navYear, navMonth),
    [navYear, navMonth]
  );

  const now = new Date();
  const todayISO = formatCalendarISO(now.getFullYear(), now.getMonth(), now.getDate());
  const selectedISO = formatCalendarISO(
    currentDate.getFullYear(),
    currentDate.getMonth(),
    currentDate.getDate()
  );

  const handleSelectMonthOrYear = (targetYear: number, targetMonth: number) => {
    setNavYear(targetYear);
    setNavMonth(targetMonth);
    const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
    const clampedDay = Math.min(currentDate.getDate(), maxDay);
    const newD = new Date(targetYear, targetMonth, clampedDay, hours, minutes, 0, 0);
    onChange(toDatetimeLocalString(newD));
  };

  const handleSelectDay = (year: number, month: number, day: number) => {
    const newDate = new Date(year, month, day, hours, minutes, 0, 0);
    if (month !== navMonth || year !== navYear) {
      setNavMonth(month);
      setNavYear(year);
    }
    onChange(toDatetimeLocalString(newDate));
  };

  const handleApplyPresetTime = (targetHours: number, targetMinutes: number) => {
    const clampedH = Math.max(0, Math.min(23, targetHours));
    const clampedM = Math.max(0, Math.min(59, targetMinutes));
    const target = new Date(currentDate);
    target.setHours(clampedH, clampedM, 0, 0);
    setHours(clampedH);
    setMinutes(clampedM);
    setHourInputStr(pad(clampedH));
    setMinInputStr(pad(clampedM));
    onChange(toDatetimeLocalString(target));
  };

  const handleStepMinute = (delta: number) => {
    const totalMinutes = (hours * 60 + minutes + delta + 1440) % 1440;
    const newH = Math.floor(totalMinutes / 60);
    const newM = totalMinutes % 60;
    handleApplyPresetTime(newH, newM);
  };

  const handleHourBlur = () => {
    let parsed = parseInt(hourInputStr, 10);
    if (isNaN(parsed)) parsed = hours;
    parsed = Math.max(0, Math.min(23, parsed));
    handleApplyPresetTime(parsed, minutes);
  };

  const handleMinuteBlur = () => {
    let parsed = parseInt(minInputStr, 10);
    if (isNaN(parsed)) parsed = minutes;
    parsed = Math.max(0, Math.min(59, parsed));
    handleApplyPresetTime(hours, parsed);
  };

  const prevMonth = () => {
    if (navMonth === 0) {
      setNavMonth(11);
      setNavYear((y) => y - 1);
    } else {
      setNavMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (navMonth === 11) {
      setNavMonth(0);
      setNavYear((y) => y + 1);
    } else {
      setNavMonth((m) => m + 1);
    }
  };

  const lastMonthWheelTimeRef = useRef<number>(0);
  const handleMonthWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    const nowTs = Date.now();
    if (nowTs - lastMonthWheelTimeRef.current < 180) return;
    lastMonthWheelTimeRef.current = nowTs;
    if (e.deltaY < 0) {
      prevMonth();
    } else if (e.deltaY > 0) {
      nextMonth();
    }
  };

  // Unified Apple 2027 Calendar + Time Footer Panel
  const renderPickerBody = () => (
    <div
      className={cn(
        'relative w-[296px] max-h-[calc(100dvh-24px)] overflow-y-auto overscroll-contain mx-auto font-sans text-left apple-thin-scrollbar',
        APPLE_CALENDAR_SURFACE_CLASS
      )}
    >
      {/* 1. Unified Apple 2027 Month/Year Header + Prev/Next Arrows */}
      <AppleCalendarHeader
        viewYear={navYear}
        viewMonth={navMonth}
        isMonthYearPickerOpen={showMonthYearPicker}
        onToggleMonthYearPicker={() => setShowMonthYearPicker((v) => !v)}
        onPrevMonth={prevMonth}
        onNextMonth={nextMonth}
      />

      {/* 2. Inline Month+Year Quick Picker OR Dynamic 5-or-6 Row Calendar Days Grid */}
      {showMonthYearPicker ? (
        <AppleCalendarMonthYearPicker
          viewYear={navYear}
          viewMonth={navMonth}
          minYear={MIN_PICKER_YEAR}
          maxYear={MAX_PICKER_YEAR}
          onSelectYear={(y) => handleSelectMonthOrYear(y, navMonth)}
          onSelectMonth={(m) => {
            handleSelectMonthOrYear(navYear, m);
            setShowMonthYearPicker(false);
          }}
        />
      ) : (
        <div
          onWheel={handleMonthWheel}
          className="animate-in fade-in duration-140 ease-spring"
          title="Cuộn chuột để chuyển tháng"
        >
          <AppleCalendarWeekdayRow />

          <div className="grid grid-cols-7 gap-y-0.5">
            {calendarCells.map((cell) => {
              const selected = cell.iso === selectedISO;
              const today = cell.iso === todayISO;

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => handleSelectDay(cell.year, cell.month, cell.day)}
                  className={getAppleCalendarDayClass({
                    isSelected: selected,
                    isToday: today,
                    inMonth: cell.inMonth,
                  })}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Unified Apple 2027 Hairline Time Pill & Done Action Bar */}
      <div className={APPLE_CALENDAR_FOOTER_CLASS}>
        <div className="h-9 px-2.5 rounded-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] ring-1 ring-black/[0.06] dark:ring-white/[0.09] flex items-center">
          <SFClock size={13.5} className="text-[#0071e3] dark:text-[#4da6ff] mr-1.5 shrink-0" />

          <input
            type="text"
            inputMode="numeric"
            maxLength={2}
            value={hourInputStr}
            onChange={(e) => {
              const val = e.target.value.replace(/\D/g, '');
              setHourInputStr(val);
              if (val.length === 2) {
                const h = Math.min(23, parseInt(val, 10));
                handleApplyPresetTime(h, minutes);
              }
            }}
            onBlur={handleHourBlur}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                handleApplyPresetTime((hours + 1) % 24, minutes);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                handleApplyPresetTime((hours + 23) % 24, minutes);
              }
            }}
            className="w-6 text-center font-semibold text-[16px] sm:text-[13.5px] tabular-nums bg-transparent text-[#1d1d1f] dark:text-white border-0 p-0 focus:ring-0 focus:outline-none"
            aria-label="Giờ"
            title="Giờ (Gõ số hoặc phím Mũi tên Lên/Xuống)"
          />

          <span className="font-bold text-[#6e6e73] dark:text-[#a1a1a6] text-[13px] px-0.5">:</span>

          <input
            type="text"
            inputMode="numeric"
            maxLength={2}
            value={minInputStr}
            onChange={(e) => {
              const val = e.target.value.replace(/\D/g, '');
              setMinInputStr(val);
              if (val.length === 2) {
                const m = Math.min(59, parseInt(val, 10));
                handleApplyPresetTime(hours, m);
              }
            }}
            onBlur={handleMinuteBlur}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                handleStepMinute(5);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                handleStepMinute(-5);
              }
            }}
            className="w-6 text-center font-semibold text-[16px] sm:text-[13.5px] tabular-nums bg-transparent text-[#1d1d1f] dark:text-white border-0 p-0 focus:ring-0 focus:outline-none"
            aria-label="Phút"
            title="Phút (Gõ số hoặc phím Mũi tên Lên/Xuống)"
          />

          <div className="flex flex-col ml-1.5 pl-1.5 border-l border-black/[0.08] dark:border-white/[0.1] gap-0.5">
            <button
              type="button"
              onClick={() => handleStepMinute(5)}
              className="w-4 h-3.5 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:h-5 flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#0071e3] dark:hover:text-[#4da6ff] transition-colors cursor-pointer"
              aria-label="Tăng 5 phút"
              title="Tăng 5 phút"
            >
              <SFChevronUp size={10} />
            </button>
            <button
              type="button"
              onClick={() => handleStepMinute(-5)}
              className="w-4 h-3.5 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:h-5 flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#0071e3] dark:hover:text-[#4da6ff] transition-colors cursor-pointer"
              aria-label="Giảm 5 phút"
              title="Giảm 5 phút"
            >
              <SFChevronDown size={10} />
            </button>
          </div>
        </div>

        {!embedded ? (
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="h-9 px-4 rounded-full text-[13px] font-semibold bg-[#0071e3] hover:bg-[#0077ed] text-white transition-[transform,background-color] duration-180 ease-spring cursor-pointer shadow-[0_2px_8px_rgba(0,113,227,0.28)] active:scale-95 shrink-0"
          >
            Xong
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handleSelectDay(now.getFullYear(), now.getMonth(), now.getDate())}
            className="h-9 px-3.5 rounded-full text-[12.5px] font-semibold text-[#0071e3] dark:text-[#4da6ff] bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/26 transition-[transform,background-color] duration-micro ease-spring cursor-pointer active:scale-95 shrink-0"
          >
            Hôm nay
          </button>
        )}
      </div>
    </div>
  );

  if (embedded) {
    return (
      <div ref={containerRef} className={cn('relative w-full', className)}>
        {renderPickerBody()}
      </div>
    );
  }

  return (
    <div ref={containerRef} className={cn('relative w-full select-none font-sans', className)}>
      {/* Solid-Surface Apple HIG Trigger Capsule */}
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={cn(
          'w-full min-h-[44px] sm:min-h-0 flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-[12.5px] font-medium active:scale-95 transition-[transform,background-color,border-color] duration-hover ease-spring cursor-pointer shadow-2xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
          'bg-white dark:bg-[#1c1c1e] border border-black/10 dark:border-white/12',
          'text-[#1d1d1f] dark:text-[#f5f5f7] hover:border-black/20 dark:hover:border-white/25',
          isOpen && 'border-[#0071e3] ring-2 ring-[#0071e3]/25 dark:border-[#4da6ff] dark:ring-[#4da6ff]/30'
        )}
      >
        <span className="flex items-center gap-2 truncate">
          <SFCalendar size={14} className="text-[#0066cc] dark:text-[#4da6ff] shrink-0" />
          <span className="truncate font-semibold">
            {formatVietnameseDateDisplay(currentDate)}
          </span>
          <span className="text-[#6e6e73] dark:text-[#a1a1a6]">·</span>
          <SFClock size={13} className="text-[#0066cc] dark:text-[#4da6ff] shrink-0" />
          <span className="font-semibold text-[#0066cc] dark:text-[#4da6ff] tabular-nums">
            {pad(hours)}:{pad(minutes)}
          </span>
        </span>

        <SFChevronDown
          size={14}
          className={cn(
            'text-[#6e6e73] dark:text-[#a1a1a6] transition-transform duration-260 ease-spring shrink-0 ml-2',
            isOpen && 'rotate-180 text-[#0066cc] dark:text-[#4da6ff]'
          )}
        />
      </button>

      {/* Floating Apple Spring Popover (Portal-based) */}
      {shouldRenderDropdown &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chọn thời gian nhắc việc"
            className={cn(
              'fixed inset-0 z-picker pointer-events-auto select-none',
              popoverCoords
                ? 'overflow-visible'
                : 'flex items-center justify-center pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] bg-black/30 dark:bg-black/60'
            )}
            onClick={() => setIsOpen(false)}
          >
            {popoverCoords && (
              <div
                className="fixed inset-0 bg-transparent pointer-events-auto"
                onClick={() => setIsOpen(false)}
              />
            )}

            <div
              ref={dialogPanelRef}
              tabIndex={-1}
              style={
                popoverCoords
                  ? {
                      position: 'fixed',
                      top: popoverCoords.placement === 'bottom' ? `${popoverCoords.top}px` : 'auto',
                      bottom: popoverCoords.placement === 'top' ? `${popoverCoords.bottom}px` : 'auto',
                      left: `${popoverCoords.left}px`,
                      maxHeight: `${popoverCoords.maxHeight}px`,
                      transformOrigin: `${popoverCoords.originX} ${popoverCoords.originY}`,
                    }
                  : undefined
              }
              className={cn(
                'relative z-10 outline-none',
                isDropdownExiting
                  ? popoverCoords?.placement === 'top'
                    ? 'apple-picker-close-up pointer-events-none'
                    : 'apple-picker-close pointer-events-none'
                  : popoverCoords?.placement === 'top'
                  ? 'apple-picker-open-up pointer-events-auto'
                  : 'apple-picker-open pointer-events-auto'
              )}
              onClick={(e) => e.stopPropagation()}
            >
              {renderPickerBody()}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
