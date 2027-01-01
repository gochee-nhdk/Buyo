import React, { useRef } from 'react';
import { SFSquareAndPencil, SFCheckmarkSquare } from 'sf-symbols-lib';
import { cn } from '../../../lib/utils';
import { motionTokens, useAppleTabSpring } from '../../../lib/motion';

export interface QuickNoteModeSwitcherProps {
  editorMode: 'text' | 'checklist';
  isCompactWindow: boolean;
  onSwitchMode: (mode: 'note' | 'checklist') => void;
  className?: string;
}

export const QuickNoteModeSwitcher: React.FC<QuickNoteModeSwitcherProps> = React.memo(
  ({ editorMode, isCompactWindow, onSwitchMode, className }) => {
    const isChecklistActive = editorMode === 'checklist';
    const activeId = isChecklistActive ? 'checklist' : 'note';
    const trackRef = useRef<HTMLDivElement>(null);
    const pillRef = useRef<HTMLDivElement>(null);

    useAppleTabSpring(trackRef, pillRef, activeId, {
      ...motionTokens.spring,
      allowDeformation: true,
      orientation: 'horizontal',
    });

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      let target: 'note' | 'checklist';
      if (event.key === 'Home') target = 'note';
      else if (event.key === 'End') target = 'checklist';
      else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        target = isChecklistActive ? 'note' : 'checklist';
      } else return;
      event.preventDefault();
      trackRef.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${target}"]`)?.focus({ preventScroll: true });
      onSwitchMode(target);
    };

    return (
      <div
        className={cn(
          'relative p-[3px] [@media(pointer:coarse)]:p-0.5 rounded-full border-0 bg-[rgba(15,23,42,0.08)] dark:bg-white/[0.09] shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none ml-1 shrink-0 select-none',
          isCompactWindow ? 'w-[64px] [@media(pointer:coarse)]:w-[92px]' : 'w-[11rem] max-w-full',
          className
        )}
      >
        <div
          ref={trackRef}
          role="tablist"
          aria-label="Chế độ ghi chú"
          onKeyDown={handleKeyDown}
          className="relative grid grid-cols-2 w-full min-h-[26px] [@media(pointer:coarse)]:min-h-11 items-stretch rounded-full"
        >
          <div
            ref={pillRef}
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-full bg-[#0071e3] dark:bg-[#0071e3] shadow-[0_1.5px_5px_rgba(0,113,227,0.28),0_0.5px_1.5px_rgba(0,113,227,0.16)] dark:shadow-[0_2px_6px_rgba(10,132,255,0.34)] pointer-events-none z-0 opacity-0 transition-opacity duration-hover"
          />

          <button
            type="button"
            role="tab"
            aria-selected={!isChecklistActive}
            tabIndex={!isChecklistActive ? 0 : -1}
            data-tab-id="note"
            onClick={() => onSwitchMode('note')}
            className={cn(
              'group relative z-10 w-full min-h-[26px] [@media(pointer:coarse)]:min-h-11 py-1 flex items-center justify-center gap-1.5 rounded-full text-[0.8125rem] transition-[transform,opacity,background-color,color] duration-popover cursor-pointer active:scale-95 shrink-0 flex-wrap min-w-0 px-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
              !isChecklistActive
                ? 'text-white font-bold'
                : 'font-semibold text-[#5c5c63] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
            )}
            title="Chế độ Ghi chú văn bản"
          >
            <SFSquareAndPencil
              size={13}
              className={cn(
                'shrink-0 transition-[color,transform] duration-popover',
                !isChecklistActive
                  ? 'text-white scale-105'
                  : 'text-[#5c5c63] dark:text-[#a1a1a6] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
              )}
            />
            {!isCompactWindow && <span className="leading-tight text-center min-w-0 [overflow-wrap:anywhere]">Ghi chú</span>}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={isChecklistActive}
            tabIndex={isChecklistActive ? 0 : -1}
            data-tab-id="checklist"
            onClick={() => onSwitchMode('checklist')}
            className={cn(
              'group relative z-10 w-full min-h-[26px] [@media(pointer:coarse)]:min-h-11 py-1 flex items-center justify-center gap-1.5 rounded-full text-[0.8125rem] transition-[transform,opacity,background-color,color] duration-popover cursor-pointer active:scale-95 shrink-0 flex-wrap min-w-0 px-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
              isChecklistActive
                ? 'text-white font-bold'
                : 'font-semibold text-[#5c5c63] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
            )}
            title="Chế độ To-do việc cần làm"
          >
            <SFCheckmarkSquare
              size={13}
              className={cn(
                'shrink-0 transition-[color,transform] duration-popover',
                isChecklistActive
                  ? 'text-white scale-105'
                  : 'text-[#5c5c63] dark:text-[#a1a1a6] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
              )}
            />
            {!isCompactWindow && <span className="leading-tight text-center min-w-0 [overflow-wrap:anywhere]">To-do</span>}
          </button>
        </div>
      </div>
    );
  }
);
