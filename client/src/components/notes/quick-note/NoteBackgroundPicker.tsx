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
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
  resolveNoteBackgroundStyle,
} from './noteHelpers';

interface NoteBackgroundPickerProps {
  activeStyle?: QuickNoteBackgroundStyle;
  activeColor?: QuickNoteColor;
  onSelect: (style: QuickNoteBackgroundStyle) => void;
  onOpenChange?: (open: boolean) => void;
}

const POPOVER_DESKTOP_WIDTH = 340;
const POPOVER_PREFERRED_HEIGHT = 246;

export const NoteBackgroundPicker: React.FC<NoteBackgroundPickerProps> = ({
  activeStyle,
  activeColor = 'amber',
  onSelect,
  onOpenChange,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const presence = useAnimatedPresence(open, 180);

  const resolvedStyle = resolveNoteBackgroundStyle(activeStyle);
  const isCustomStyle = resolvedStyle !== 'plain';
  const palette = COLOR_MAP[activeColor] || COLOR_MAP.amber;
  const accentVars = getNoteAccentCssVars(activeColor) as React.CSSProperties;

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

  const activeMeta = NOTE_BACKGROUND_STYLES.find((item) => item.id === resolvedStyle) || NOTE_BACKGROUND_STYLES[0];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="note-bg-picker-trigger"
        onClick={() => setPickerOpen(!open)}
        className={cn(
          'w-7 h-7 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] border-0 transition-[transform,opacity,background-color,border-color,color] cursor-pointer relative active:scale-90',
          open || isCustomStyle
            ? palette.iconColor
            : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white'
        )}
        title={`Chọn kiểu nền ghi chú (${activeMeta.label})`}
        aria-label="Chọn kiểu nền ghi chú"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <svg
          width="13.5"
          height="13.5"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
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
        {isCustomStyle && (
          <span
            className={cn(
              'absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white dark:ring-[#1c1c24]',
              palette.dot
            )}
          />
        )}
      </button>

      {presence.shouldRender &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Chọn kiểu nền ghi chú"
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
              'z-picker rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/14 p-3 overflow-y-auto shadow-[0_24px_56px_-10px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[0_24px_56px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)]',
              presence.isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
            )}
          >
            <div className="flex items-center justify-between gap-2 px-0.5 pb-2 mb-2 border-b border-black/[0.05] dark:border-white/[0.07]">
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-tight">
                  Kiểu nền ghi chú
                </p>
                <p className="text-[11px] text-[#86868b] dark:text-[#98989f] truncate mt-0.5">
                  {activeMeta.description}
                </p>
              </div>
              {isCustomStyle && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect('plain');
                    setPickerOpen(false);
                  }}
                  className="px-2 py-1 rounded-full text-[11px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-colors shrink-0 cursor-pointer"
                >
                  Mặc định
                </button>
              )}
            </div>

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
                    onClick={() => {
                      onSelect(item.id);
                      setPickerOpen(false);
                    }}
                    className={cn(
                      'group flex flex-col items-stretch text-left rounded-[13px] p-1.5 transition-[transform,background-color,border-color,box-shadow] duration-150 cursor-pointer active:scale-[0.97]',
                      isSelected
                        ? 'bg-[#0071e3]/[0.08] dark:bg-[#2997ff]/14 ring-2 ring-[#0071e3] dark:ring-[#2997ff]'
                        : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.06] ring-1 ring-black/[0.06] dark:ring-white/[0.08]'
                    )}
                  >
                    <div
                      style={accentVars}
                      className={cn(
                        'apple-note-bg-preview relative h-[50px] w-full rounded-[9px] overflow-hidden border border-black/[0.07] dark:border-white/[0.1] px-2 py-2 flex flex-col justify-center gap-1',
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
                        'mt-1.5 px-0.5 text-[10.5px] font-medium leading-tight truncate',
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
          </div>,
          document.body
        )}
    </>
  );
};
