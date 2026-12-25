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

const POPOVER_DESKTOP_WIDTH = 380;
const POPOVER_PREFERRED_HEIGHT = 336;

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
          'h-7 px-2 rounded-full inline-flex items-center gap-1.5 bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] border border-black/[0.04] dark:border-white/[0.06] transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-95',
          open && 'bg-black/[0.08] dark:bg-white/[0.12]'
        )}
        title={`Nền ghi chú: ${palette.label} · ${activeMeta.label}`}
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
              ? 'bg-white dark:bg-[#2c2c2e] ring-1 ring-black/20 dark:ring-white/30'
              : cn(palette.dot, 'ring-1 ring-black/10 dark:ring-white/15')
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
            'shrink-0 transition-colors',
            resolvedStyle !== 'plain'
              ? palette.iconColor
              : 'text-[#6e6e73] dark:text-[#a1a1a6]'
          )}
        >
          <rect
            x="2"
            y="2"
            width="12"
            height="12"
            rx="3.2"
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
              'z-picker rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/14 p-3.5 overflow-y-auto shadow-[0_24px_56px_-10px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[0_24px_56px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)]',
              presence.isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
            )}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
              <p className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Nền ghi chú
              </p>
              <button
                type="button"
                data-testid="note-bg-reset-default"
                disabled={!isCustomAppearance}
                onClick={() => onResetDefault()}
                className={cn(
                  'px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors shrink-0',
                  isCustomAppearance
                    ? 'text-[#0066cc] dark:text-[#5ac8fa] bg-[#0071e3]/[0.08] dark:bg-[#2997ff]/15 hover:bg-[#0071e3]/[0.14] dark:hover:bg-[#2997ff]/24 cursor-pointer active:scale-95'
                    : 'text-[#aeaeb2] dark:text-[#636366] bg-black/[0.03] dark:bg-white/[0.04] cursor-default'
                )}
              >
                Mặc định
              </button>
            </div>

            {/* Section 1: Color swatches (6 balanced swatches including neutral 'none') */}
            <div className="mb-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.03em] text-[#86868b] dark:text-[#98989f]">
                  Màu nền
                </span>
                <span className="text-[11px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] capitalize">
                  {palette.label}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 px-1 py-1">
                {NOTE_COLOR_ORDER.map((c) => {
                  const isSelected = resolvedColor === c;
                  const meta = COLOR_MAP[c];
                  const isNeutral = c === 'none';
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
                        'relative w-7 h-7 rounded-full flex items-center justify-center transition-[transform,box-shadow] duration-150 cursor-pointer active:scale-90',
                        isNeutral
                          ? 'bg-white dark:bg-[#2c2c2e] border border-black/18 dark:border-white/25'
                          : cn(meta.dot, 'border border-black/10 dark:border-white/15'),
                        isSelected
                          ? cn(
                              'scale-105 ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#1c1c1e]',
                              meta.activeRing
                            )
                          : 'opacity-85 hover:opacity-100 hover:scale-105'
                      )}
                    >
                      {isNeutral && !isSelected && (
                        <span
                          aria-hidden="true"
                          className="w-4 h-[1.5px] -rotate-45 rounded-full bg-[#8e8e93] dark:bg-[#98989f]"
                        />
                      )}
                      {isSelected && (
                        <SFCheckmark
                          size={11}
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

            {/* Section 2: Background Pattern Styles (4x2 desktop, 2x4 narrow mobile) */}
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-[0.03em] text-[#86868b] dark:text-[#98989f] mb-2">
                Kiểu nền
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                      className={cn(
                        'group flex flex-col items-stretch text-left rounded-[13px] p-1.5 transition-[transform,background-color,border-color,box-shadow] duration-150 cursor-pointer active:scale-[0.97]',
                        isSelected
                          ? 'bg-[#0071e3]/[0.08] dark:bg-[#2997ff]/14 ring-2 ring-[#0071e3] dark:ring-[#2997ff]'
                          : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.06] ring-1 ring-black/[0.07] dark:ring-white/[0.09]'
                      )}
                    >
                      <div
                        style={accentVars}
                        className={cn(
                          'apple-note-bg-preview relative h-[52px] w-full rounded-[9px] overflow-hidden border border-black/[0.07] dark:border-white/[0.1] px-2 py-2 flex flex-col justify-center gap-1',
                          palette.canvasBg,
                          getNoteBackgroundClassName(item.id)
                        )}
                      >
                        <span className="block h-[3px] w-[62%] rounded-full bg-[#1d1d1f]/65 dark:bg-[#f5f5f7]/70" />
                        <span className="block h-[2.5px] w-[84%] rounded-full bg-[#1d1d1f]/32 dark:bg-[#f5f5f7]/35" />
                        <span className="block h-[2.5px] w-[48%] rounded-full bg-[#1d1d1f]/24 dark:bg-[#f5f5f7]/28" />
                        {isSelected && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#0071e3] dark:bg-[#2997ff] text-white flex items-center justify-center shadow-xs">
                            <SFCheckmark size={9.5} />
                          </span>
                        )}
                      </div>
                      <span
                        className={cn(
                          'mt-1.5 text-center text-[11px] font-medium leading-tight whitespace-nowrap',
                          isSelected
                            ? 'text-[#0066cc] dark:text-[#64d2ff]'
                            : 'text-[#3a3a3c] dark:text-[#d1d1d6]'
                        )}
                      >
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Footer full description (never truncated) */}
            <p className="mt-2.5 pt-2 border-t border-black/[0.05] dark:border-white/[0.07] text-[11px] leading-snug text-[#6e6e73] dark:text-[#98989f]">
              <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                {footerMeta.label}:
              </span>{' '}
              {footerMeta.description}
            </p>
          </div>,
          document.body
        )}
    </>
  );
};
