import React from 'react';
import { useNoteStore } from '@/stores/note-store';
import { SFSquareAndPencil } from 'sf-symbols-lib';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';

export const QuickNoteFloatingButton: React.FC = () => {
  const isOpen = useNoteStore((s) => s.isOpen);
  const toggleNote = useNoteStore((s) => s.toggleNote);
  // Count only text notes here; To-do lists are a separate note type and live
  // in their own tab, so including them makes the Notes badge misleading.
  const noteCount = useNoteStore((s) =>
    s.notes.reduce((acc, note) => acc + (note.noteType !== 'checklist' ? 1 : 0), 0)
  );

  const isVisible = !isOpen;
  const { shouldRender, isExiting } = useAnimatedPresence(isVisible, motionTokens.duration.exit);

  // When note window is open, unmount after exit spring completes
  if (!shouldRender) {
    return null;
  }

  return (
    <div
      className={`hidden sm:block fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)] right-[calc(env(safe-area-inset-right,0px)+1rem)] z-40 print:hidden ${
        isExiting ? 'apple-modal-panel-exit pointer-events-none' : 'apple-modal-panel-enter'
      }`}
    >
      <button
        onClick={toggleNote}
        title="Ghi chú nhanh (Alt + N hoặc Ctrl + J)"
        aria-label="Mở ghi chú nhanh"
        className={`group relative flex items-center justify-center w-11 h-11 rounded-full bg-white dark:bg-[#1c1c1e]
          border border-black/[0.08] dark:border-white/20
          shadow-[0_10px_24px_-6px_rgba(0,0,0,0.16),inset_0_1px_0_rgba(255,255,255,0.9)]
          hover:shadow-[0_14px_30px_-6px_rgba(245,158,11,0.32)]
          hover:scale-[1.06] active:scale-[0.92]
          transition-[transform,opacity,background-color,border-color,box-shadow] duration-200 ease-spring cursor-pointer
          overflow-visible
        `}
      >
        <div className="relative flex items-center justify-center w-8 h-8 rounded-full bg-gradient-to-tr from-amber-500 to-amber-400 text-white shadow-sm shadow-amber-500/35 group-hover:rotate-[-8deg] group-hover:scale-105 active:scale-90 transition-transform duration-200 ease-spring">
          <SFSquareAndPencil size={16} />
        </div>

        {noteCount > 0 && (
          <span className="absolute -top-1 -right-1 flex items-center justify-center min-w-[19px] h-[19px] px-1 text-[10px] font-bold text-amber-950 dark:text-amber-100 bg-amber-300 dark:bg-amber-500 rounded-full border-2 border-white dark:border-[#1c1c24] shadow-xs group-hover:scale-110 transition-transform duration-200 ease-spring">
            {noteCount}
          </span>
        )}
      </button>
    </div>
  );
};
