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
        isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter'
      }`}
    >
      <button
        type="button"
        onClick={toggleNote}
        title="Ghi chú nhanh (Alt + N hoặc Ctrl + J)"
        aria-label="Mở ghi chú nhanh"
        className={`group relative flex items-center justify-center w-11 h-11 rounded-full bg-fm-surfaceCard
          shadow-[0_8px_22px_-4px_rgba(15,23,42,0.16),0_1px_3px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-4px_rgba(0,0,0,0.65),0_1px_4px_rgba(0,0,0,0.45)]
          hover:scale-[1.05] active:scale-[0.94]
          transition-[transform,opacity,background-color] duration-micro ease-spring cursor-pointer transform-gpu
          overflow-visible
        `}
      >
        <div className="relative flex items-center justify-center w-8 h-8 rounded-full bg-fm-amber text-white group-hover:scale-105 active:scale-95 transition-transform duration-micro ease-spring">
          <SFSquareAndPencil size={16} aria-hidden="true" />
        </div>

        {noteCount > 0 && (
          <span
            key={noteCount}
            className="apple-badge-pop absolute -top-1 -right-1 flex items-center justify-center min-w-[19px] h-[19px] px-1 text-[10px] font-bold text-amber-950 dark:text-amber-100 bg-amber-300 dark:bg-amber-500 rounded-full ring-2 ring-white dark:ring-[#1c1c1e] shadow-xs group-hover:scale-110 transition-transform duration-micro ease-spring"
          >
            {noteCount}
          </span>
        )}
      </button>
    </div>
  );
};
