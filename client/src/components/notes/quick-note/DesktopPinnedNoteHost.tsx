import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNoteStore } from '@/stores/note-store';
import { useDesktopPinnedNoteStore } from '@/hooks/useDesktopPinnedNote';
import { DesktopPinnedNoteView } from './DesktopPinnedNoteView';

/**
 * Persistent App-level Portal Host for the Desktop Always-on-Top Sticky Note.
 * Mounted once inside AppShell so closing QuickNoteWindow or navigating routes
 * keeps the floating Desktop Sticky Note alive and interactive.
 */
export const DesktopPinnedNoteHost: React.FC = () => {
  const pinnedNoteId = useDesktopPinnedNoteStore((s) => s.pinnedNoteId);
  const pipWindow = useDesktopPinnedNoteStore((s) => s.pipWindow);
  const unlockedNoteIds = useDesktopPinnedNoteStore((s) => s.unlockedNoteIds);
  const unpinDesktopNote = useDesktopPinnedNoteStore((s) => s.unpinDesktopNote);
  const returnToBuyo = useDesktopPinnedNoteStore((s) => s.returnToBuyo);

  const notes = useNoteStore((s) => s.notes);
  const updateNote = useNoteStore((s) => s.updateNote);

  const note = pinnedNoteId ? notes.find((n) => n.id === pinnedNoteId) ?? null : null;

  // If the pinned note is deleted while pinned, close the desktop PiP cleanly
  useEffect(() => {
    if (pinnedNoteId && pipWindow && !pipWindow.closed && !note) {
      unpinDesktopNote();
    }
  }, [pinnedNoteId, pipWindow, note, unpinDesktopNote]);

  if (!pipWindow || pipWindow.closed || !note || !pipWindow.document?.body) {
    return null;
  }

  return createPortal(
    <DesktopPinnedNoteView
      note={note}
      pipWindow={pipWindow}
      unlockedNoteIds={unlockedNoteIds}
      onUpdateNote={updateNote}
      onReturnToBuyo={returnToBuyo}
      onUnpin={unpinDesktopNote}
    />,
    pipWindow.document.body
  );
};
