import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { SFCheckmark } from '@/components/ui/AppleIcon';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { QuickNoteBackgroundStyle, QuickNoteColor } from '@/types/workspace';
import {
  COLOR_MAP,
  NOTE_BACKGROUND_STYLES,
  NOTE_CANVAS_ELEVATED_SURFACE,
  NOTE_COLOR_ORDER,
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
  resolveNoteBackgroundStyle,
  resolveNoteColor,
} from './noteHelpers';

interface NoteBackgroundPickerProps {
  activeStyle?: QuickNoteBackgroundStyle;
  activeColor?: QuickNoteColor;
  onSelectColor: (color: QuickNoteColor) => void;
  onSelectStyle: (style: QuickNoteBackgroundStyle) => void;
  onResetDefault: () => void;
  onOpenChange?: (open: boolean) => void;
}

const POPOVER_DESKTOP_WIDTH = 376;
const POPOVER_PREFERRED_HEIGHT = 368;

function toSentenceCase(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export const NoteBackgroundPicker: React.FC<NoteBackgroundPickerProps> = ({
  activeStyle,
  activeColor = 'amber',
  onSelectColor,
  onSelectStyle,
  onResetDefault,
  onOpenChange,
}) => {
  const [open, setOpen] = useState(false);
  const [hoveredStyle, setHoveredStyle] = useState<QuickNoteBackgroundStyle | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const presence = useAnimatedPresence(open, 180);

  const resolvedColor = resolveNoteColor(activeColor, 'none');
  const resolvedStyle = resolveNoteBackgroundStyle(activeStyle);
  const isCustomAppearance = resolvedColor !== 'none' || resolvedStyle !== 'plain';
  const palette = COLOR_MAP[resolvedColor];
  const colorDisplayLabel = toSentenceCase(palette.label);
  const accentVars = getNoteAccentCssVars(resolvedColor) as React.CSSProperties;

  const setPickerOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setHoveredStyle(null);
    onOpenChange?.(next);
  };

  const coords = useAnchoredPopover({
    active: presence.shouldRender,
    anchorEl: triggerRef.current,
    popoverWidth: POPOVER_DESKTOP_WIDTH,
    preferredHeight: POPOVER_PREFERRED_HEIGHT,
    align: 'end',
    gap: 8,
    margin: 12,
    onAnchorHidden: () => setPickerOpen(false),
  });

  useEffect(() => {
    if (!open) return;

    const handleOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setPickerOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPickerOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutsideMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const activeMeta =
    NOTE_BACKGROUND_STYLES.find((item) => item.id === resolvedStyle) || NOTE_BACKGROUND_STYLES[0];
  const footerMeta =
    (hoveredStyle && NOTE_BACKGROUND_STYLES.find((item) => item.id === hoveredStyle)) || activeMeta;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="note-bg-picker-trigger"
        onClick={() => setPickerOpen(!open)}
        className={cn(
          'group h-7 px-2 rounded-full inline-flex items-center gap-1.5 transition-[transform,background-color,border-color,color] duration-150 ease-snappy cursor-pointer active:scale-95',
          NOTE_CANVAS_ELEVATED_SURFACE,
          open && 'bg-white dark:bg-[#34343c] border-black/[0.15] dark:border-white/[0.2]'
        )}
        title={`Nền ghi chú: ${colorDisplayLabel} · ${activeMeta.label}`}
        aria-label="Màu và kiểu nền ghi chú"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {/* Active color swatch indicator */}
        <span
          aria-hidden="true"
          className={cn(
            'relative w-3.5 h-3.5 rounded-full shrink-0 flex items-center justify-center',
            resolvedColor === 'none'
              ? 'bg-white dark:bg-[#2c2c2e] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.28)]'
              : cn(palette.dot, 'shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]')
          )}
        >
          {resolvedColor === 'none' && (
            <span className="w-2.5 h-[1.25px] -rotate-45 rounded-full bg-[#8e8e93] dark:bg-[#98989f]" />
          )}
        </span>

        {/* Pattern icon */}
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-colors duration-150',
            resolvedStyle !== 'plain'
              ? palette.iconColor
              : 'text-[#48484a] group-hover:text-[#1d1d1f] dark:text-[#d1d1d6] dark:group-hover:text-white'
          )}
        >
          <rect
            x="2"
            y="2"
            width="12"
            height="12"
            rx="3.4"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <circle cx="5.75" cy="5.75" r="1" fill="currentColor" />
          <circle cx="10.25" cy="5.75" r="1" fill="currentColor" />
          <circle cx="5.75" cy="10.25" r="1" fill="currentColor" />
          <circle cx="10.25" cy="10.25" r="1" fill="currentColor" />
        </svg>
      </button>

      {presence.shouldRender &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Màu và kiểu nền ghi chú"
            data-testid="note-bg-picker-popover"
            style={{
              position: 'fixed',
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              transformOrigin: `${coords.originX} ${coords.originY}`,
            }}
            className={cn(
              'z-picker rounded-[24px] bg-white dark:bg-[#1c1c1e] p-4 overflow-y-auto shadow-[0_24px_60px_-12px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),0_0_0_0.5px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_28px_64px_-12px_rgba(0,0,0,0.72),0_0_0_0.5px_rgba(255,255,255,0.12),inset_0_1px_0_rgba(255,255,255,0.08)]',
              presence.isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
            )}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <p className="text-[15px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Nền ghi chú
              </p>
              <button
                type="button"
                data-testid="note-bg-reset-default"
                disabled={!isCustomAppearance}
                onClick={() => onResetDefault()}
                className={cn(
                  'h-7 px-3 rounded-full text-[12px] font-medium tracking-[-0.01em] transition-[transform,background-color,color] duration-150 ease-snappy shrink-0',
                  isCustomAppearance
                    ? 'text-[#0071e3] dark:text-[#64d2ff] bg-[#0071e3]/[0.09] dark:bg-[#2997ff]/18 hover:bg-[#0071e3]/[0.15] dark:hover:bg-[#2997ff]/26 cursor-pointer active:scale-[0.96]'
                    : 'text-[#aeaeb2] dark:text-[#636366] bg-[#f5f5f7] dark:bg-white/[0.05] cursor-default'
                )}
              >
                Mặc định
              </button>
            </div>

            {/* Section 1: Tonal Color Well */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-2 px-0.5">
                <span className="text-[12px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Màu nền
                </span>
                <span className="text-[12px] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#a1a1a6]">
                  {colorDisplayLabel}
                </span>
              </div>
              <div className="rounded-[16px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 px-3 py-2.5 flex items-center justify-between gap-2">
                {NOTE_COLOR_ORDER.map((c) => {
                  const isSelected = resolvedColor === c;
                  const meta = COLOR_MAP[c];
                  const isNeutral = c === 'none';
                  const swatchLabel = toSentenceCase(meta.label);
                  return (
                    <button
                      key={c}
                      type="button"
                      data-testid={`note-color-option-${c}`}
                      aria-label={`Chọn màu ${meta.label}`}
                      aria-pressed={isSelected}
                      title={isNeutral ? 'Không màu' : `Màu ${meta.label}`}
                      onClick={() => onSelectColor(c)}
                      className={cn(
                        'relative w-7 h-7 rounded-full flex items-center justify-center transition-[transform,box-shadow,opacity] duration-200 ease-spring cursor-pointer active:scale-90',
                        isNeutral
                          ? 'bg-white dark:bg-[#3a3a3c] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]'
                          : cn(
                              meta.dot,
                              'shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),inset_0_-1px_2px_rgba(0,0,0,0.1),0_1px_2px_rgba(0,0,0,0.08)]'
                            ),
                        isSelected
                          ? cn(
                              'scale-105 ring-[2px] ring-offset-[2.5px] ring-offset-[#f5f5f7] dark:ring-offset-[#2c2c2e]',
                              meta.activeRing
                            )
                          : 'opacity-90 hover:opacity-100 hover:scale-110'
                      )}
                    >
                      <span className="sr-only">{swatchLabel}</span>
                      {isNeutral && !isSelected && (
                        <span
                          aria-hidden="true"
                          className="w-3.5 h-[1.5px] -rotate-45 rounded-full bg-[#8e8e93] dark:bg-[#98989f]"
                        />
                      )}
                      {isSelected && (
                        <SFCheckmark
                          size={11.5}
                          className={cn(
                            isNeutral
                              ? 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                              : 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]'
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 2: Borderless Hero Pattern Grid */}
            <div>
              <div className="flex items-center justify-between mb-2.5 px-0.5">
                <span className="text-[12px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Kiểu nền
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-2.5 gap-y-3">
                {NOTE_BACKGROUND_STYLES.map((item) => {
                  const isSelected = resolvedStyle === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`note-bg-option-${item.id}`}
                      aria-pressed={isSelected}
                      title={item.description}
                      onMouseEnter={() => setHoveredStyle(item.id)}
                      onMouseLeave={() => setHoveredStyle(null)}
                      onFocus={() => setHoveredStyle(item.id)}
                      onBlur={() => setHoveredStyle(null)}
                      onClick={() => onSelectStyle(item.id)}
                      className="group flex flex-col items-center gap-1.5 rounded-[14px] focus-visible:outline-none cursor-pointer active:scale-[0.96] transition-transform duration-150 ease-snappy"
                    >
                      <div
                        style={accentVars}
                        className={cn(
                          'apple-note-bg-preview relative h-[58px] w-full rounded-[13px] overflow-hidden px-2.5 py-2.5 flex flex-col justify-center gap-[4.5px] transition-[transform,box-shadow] duration-200 ease-spring',
                          palette.canvasBg,
                          getNoteBackgroundClassName(item.id),
                          isSelected
                            ? 'ring-[2.5px] ring-[#0071e3] dark:ring-[#2997ff] ring-offset-2 ring-offset-white dark:ring-offset-[#1c1c1e] shadow-[0_6px_16px_-4px_rgba(0,113,227,0.22)]'
                            : 'shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_0.5px_rgba(0,0,0,0.08)] dark:shadow-[0_2px_6px_rgba(0,0,0,0.35),0_0_0_0.5px_rgba(255,255,255,0.12)] group-hover:-translate-y-[1.5px] group-hover:shadow-[0_6px_14px_-4px_rgba(0,0,0,0.12),0_0_0_0.5px_rgba(0,0,0,0.12)] dark:group-hover:shadow-[0_6px_16px_-4px_rgba(0,0,0,0.55),0_0_0_0.5px_rgba(255,255,255,0.18)]'
                        )}
                      >
                        <span className="block h-[2.5px] w-[54%] rounded-full bg-[#1d1d1f]/50 dark:bg-[#f5f5f7]/60" />
                        <span className="block h-[2px] w-[78%] rounded-full bg-[#1d1d1f]/22 dark:bg-[#f5f5f7]/28" />
                        <span className="block h-[2px] w-[42%] rounded-full bg-[#1d1d1f]/16 dark:bg-[#f5f5f7]/20" />
                        {isSelected && (
                          <span className="absolute top-1.5 right-1.5 w-[17px] h-[17px] rounded-full bg-[#0071e3] dark:bg-[#2997ff] text-white flex items-center justify-center shadow-[0_2px_6px_rgba(0,113,227,0.35)]">
                            <SFCheckmark size={9.5} />
                          </span>
                        )}
                      </div>
                      <span
                        className={cn(
                          'text-center text-[11.5px] leading-tight whitespace-nowrap tracking-[-0.01em] transition-colors duration-150',
                          isSelected
                            ? 'font-semibold text-[#0071e3] dark:text-[#64d2ff]'
                            : 'font-medium text-[#3a3a3c] dark:text-[#d1d1d6] group-hover:text-[#1d1d1f] dark:group-hover:text-[#f5f5f7]'
                        )}
                      >
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Stable Tonal Info Capsule (zero height jitter on hover) */}
            <div className="mt-3.5 rounded-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/75 px-3 py-2 min-h-[46px] flex items-center">
              <p className="text-[11.5px] leading-[1.4] tracking-[-0.005em] text-[#6e6e73] dark:text-[#a1a1a6]">
                <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {footerMeta.label}:
                </span>{' '}
                {footerMeta.description}
              </p>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
