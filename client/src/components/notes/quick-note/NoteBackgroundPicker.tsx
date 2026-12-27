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

const POPOVER_DESKTOP_WIDTH = 340;
const POPOVER_PREFERRED_HEIGHT = 292;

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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const presence = useAnimatedPresence(open, 160);

  const resolvedColor = resolveNoteColor(activeColor, 'none');
  const resolvedStyle = resolveNoteBackgroundStyle(activeStyle);
  const isCustomAppearance = resolvedColor !== 'none' || resolvedStyle !== 'plain';
  const palette = COLOR_MAP[resolvedColor];
  const colorDisplayLabel = toSentenceCase(palette.label);
  const accentVars = getNoteAccentCssVars(resolvedColor) as React.CSSProperties;

  const setPickerOpen = (next: boolean) => {
    setOpen(next);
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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="note-bg-picker-trigger"
        onClick={() => setPickerOpen(!open)}
        className={cn(
          'group h-7 px-2 rounded-full inline-flex items-center gap-1.5 transition-[transform,background-color,border-color,color] duration-hover ease-snappy cursor-pointer active:scale-95',
          NOTE_CANVAS_ELEVATED_SURFACE,
          open && 'bg-white dark:bg-[#34343c] border-black/[0.15] dark:border-white/[0.2]'
        )}
        title={`Nền ghi chú: ${colorDisplayLabel} · ${activeMeta.label}`}
        aria-label="Màu và kiểu nền ghi chú"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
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

        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-colors duration-hover',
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
              'z-picker rounded-[22px] bg-white dark:bg-[#1c1c1e] p-3.5 overflow-y-auto shadow-[0_24px_56px_-12px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),0_0_0_0.5px_rgba(0,0,0,0.08)] dark:shadow-[0_28px_60px_-12px_rgba(0,0,0,0.72),0_0_0_0.5px_rgba(255,255,255,0.12)]',
              presence.isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
            )}
          >
            {/* Compact Header */}
            <div className="flex items-center justify-between gap-2 mb-3 px-0.5">
              <p className="text-[14px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Nền ghi chú
              </p>
              {isCustomAppearance && (
                <button
                  type="button"
                  data-testid="note-bg-reset-default"
                  onClick={() => onResetDefault()}
                  className="h-7 px-2.5 rounded-full text-[12px] font-medium tracking-[-0.01em] text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#0a84ff]/16 transition-[transform,background-color] duration-hover ease-snappy shrink-0 cursor-pointer active:scale-[0.96] touch-manipulation"
                >
                  Mặc định
                </button>
              )}
            </div>

            {/* Compact Color Swatch Tray */}
            <div className="mb-3.5 rounded-[15px] bg-[#f5f5f7] dark:bg-[#2c2c2e] p-1.5 flex items-center justify-between gap-1.5">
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
                    aria-label={isNeutral ? 'Không màu' : `Chọn màu ${meta.label}`}
                    aria-pressed={isSelected}
                    title={isNeutral ? 'Không màu' : `Màu ${meta.label}`}
                    onClick={() => onSelectColor(c)}
                    className={cn(
                      'relative w-8 h-8 sm:w-7 sm:h-7 rounded-full flex items-center justify-center transition-[transform,box-shadow,opacity] duration-hover ease-spring cursor-pointer active:scale-90 touch-manipulation',
                      isNeutral
                        ? 'bg-white dark:bg-[#3a3a3c] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.14)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.22)]'
                        : cn(
                            meta.dot,
                            'shadow-[inset_0_1px_1px_rgba(255,255,255,0.32),inset_0_-1px_2px_rgba(0,0,0,0.1)]'
                          ),
                      isSelected
                        ? cn(
                            'scale-105 ring-2 ring-offset-2 ring-offset-[#f5f5f7] dark:ring-offset-[#2c2c2e]',
                            meta.activeRing
                          )
                        : 'opacity-90 hover:opacity-100 hover:scale-105'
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
                        size={11}
                        className={cn(
                          isNeutral
                            ? 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                            : 'text-white'
                        )}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Clean 4x2 Pattern Grid */}
            <div>
              <div className="mb-2 px-0.5">
                <span className="text-[11.5px] font-semibold tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f]">
                  Kiểu nền
                </span>
              </div>
              <div className="grid grid-cols-4 gap-x-2 gap-y-2.5">
                {NOTE_BACKGROUND_STYLES.map((item) => {
                  const isSelected = resolvedStyle === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`note-bg-option-${item.id}`}
                      aria-pressed={isSelected}
                      title={item.description}
                      onClick={() => onSelectStyle(item.id)}
                      className="group flex flex-col items-center gap-1 rounded-[12px] focus-visible:outline-none cursor-pointer active:scale-[0.96] transition-transform duration-hover ease-snappy touch-manipulation"
                    >
                      <div
                        style={accentVars}
                        className={cn(
                          'apple-note-bg-preview relative h-[52px] w-full rounded-[12px] overflow-hidden px-2 py-2 flex flex-col justify-center gap-[4px] transition-[transform,box-shadow] duration-hover ease-spring',
                          palette.canvasBg,
                          getNoteBackgroundClassName(item.id),
                          isSelected
                            ? 'ring-2 ring-[#0071e3] dark:ring-[#2997ff] ring-offset-1 ring-offset-white dark:ring-offset-[#1c1c1e]'
                            : 'shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_0.5px_rgba(0,0,0,0.09)] dark:shadow-[0_1px_4px_rgba(0,0,0,0.35),0_0_0_0.5px_rgba(255,255,255,0.12)] group-hover:-translate-y-[1px]'
                        )}
                      >
                        <span className="block h-[2px] w-[52%] rounded-full bg-[#1d1d1f]/45 dark:bg-[#f5f5f7]/55" />
                        <span className="block h-[2px] w-[76%] rounded-full bg-[#1d1d1f]/20 dark:bg-[#f5f5f7]/25" />
                        <span className="block h-[2px] w-[40%] rounded-full bg-[#1d1d1f]/14 dark:bg-[#f5f5f7]/18" />
                        {isSelected && (
                          <span
                            aria-hidden="true"
                            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#0071e3] dark:bg-[#2997ff]"
                          />
                        )}
                      </div>
                      <span
                        className={cn(
                          'text-center text-[11px] leading-tight whitespace-nowrap tracking-[-0.01em] transition-colors duration-hover',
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
          </div>,
          document.body
        )}
    </>
  );
};
