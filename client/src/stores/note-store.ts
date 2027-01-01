import { create } from 'zustand';
import {
  QuickNoteItem,
  QuickNoteColor,
  QuickNoteBackgroundStyle,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
} from '@/types/workspace';
import { noteService, type NoteLockExpectation } from '@/services/noteService';
import type { StoredAttachment } from '@/services/attachmentService';
import { migrateLegacyMixedNotes } from '@/services/legacyNoteMigration';
import { getActiveUserId, isQuotaExceededError } from '@/services/storage/indexedDb';
import toast from 'react-hot-toast';

interface NoteStoreState {
  isOpen: boolean;
  isPinned: boolean;
  activeNoteId: string | null;
  activeTextNoteId: string | null;
  activeChecklistId: string | null;
  requestedMode: 'text' | 'checklist' | null;
  notes: QuickNoteItem[];
  loading: boolean;
  searchQuery: string;
  noteSaveStatuses: Record<string, "saved" | "dirty" | "saving" | "error">;
  markNoteDirty: (id: string) => void;

  // Actions
  loadNotes: () => Promise<void>;
  openNote: (id?: string, mode?: 'text' | 'checklist') => void;
  clearRequestedMode: () => void;
  closeNote: () => void;
  toggleNote: () => void;
  togglePinned: () => void;
  createNote: (type?: 'note' | 'checklist', initialContent?: string, initialTitle?: string, selectAfterCreate?: boolean) => Promise<QuickNoteItem>;
  selectNote: (id: string) => void;
  updateNote: (id: string, fields: Partial<QuickNoteItem>, expectedLock?: NoteLockExpectation, originals?: readonly StoredAttachment[]) => Promise<void>;
  updateActiveNote: (fields: Partial<QuickNoteItem>) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  togglePinNote: (id: string) => Promise<void>;
  changeColorNote: (id: string, color: QuickNoteColor) => Promise<void>;
  changeBackgroundStyleNote: (id: string, backgroundStyle: QuickNoteBackgroundStyle) => Promise<void>;
  changeNoteAppearanceNote: (
    id: string,
    color: QuickNoteColor,
    backgroundStyle: QuickNoteBackgroundStyle
  ) => Promise<void>;
  setSearchQuery: (query: string) => void;
}

const NOTES_MIGRATED_KEY_PREFIX = 'fm_notes_migrated_v3';
const getNotesMigratedKey = (): string => {
  const uid = getActiveUserId();
  return uid ? `${NOTES_MIGRATED_KEY_PREFIX}_${uid}` : NOTES_MIGRATED_KEY_PREFIX;
};
let loadNotesPromise: Promise<void> | null = null;
const noteUpdateRevisions = new Map<string, number>();
type AppearanceKey = 'color' | 'backgroundStyle';
const appearanceRevisions = new Map<string, number>();
const appearanceRevisionKey = (id: string, key: AppearanceKey) => `${id}:${key}`;
function startAppearanceRevision(id: string, keys: AppearanceKey[]) {
  return keys.map(key => {
    const slot = appearanceRevisionKey(id, key);
    const revision = (appearanceRevisions.get(slot) ?? 0) + 1;
    appearanceRevisions.set(slot, revision);
    return { key, slot, revision };
  });
}
function currentAppearanceKeys(revisions: ReturnType<typeof startAppearanceRevision>): AppearanceKey[] {
  return revisions.filter(({slot,revision}) => appearanceRevisions.get(slot) === revision).map(({key}) => key);
}
function mergeNoteFields(note: QuickNoteItem, source: QuickNoteItem, keys: readonly (keyof QuickNoteItem)[]): QuickNoteItem {
  if (!keys.length) return note;
  const fields = Object.fromEntries(keys.map(key => [key, source[key]]));
  return { ...note, ...fields, updatedAt: source.updatedAt > note.updatedAt ? source.updatedAt : note.updatedAt };
}


export const useNoteStore = create<NoteStoreState>((set, get) => ({
  isOpen: false,
  isPinned: false,
  activeNoteId: null,
  activeTextNoteId: null,
  activeChecklistId: null,
  requestedMode: null,
  notes: [],
  loading: false,
  searchQuery: '',
  noteSaveStatuses: {},
  markNoteDirty: (id) => set((state) => state.noteSaveStatuses[id] === 'dirty' ? state : ({
    noteSaveStatuses: { ...state.noteSaveStatuses, [id]: 'dirty' },
  })),

  loadNotes: async () => {
    if (loadNotesPromise) return loadNotesPromise;

    loadNotesPromise = (async () => {
      set({ loading: true });
      try {
        const migratedKey = getNotesMigratedKey();
        let isMigrated = false;
        try { isMigrated = typeof localStorage !== 'undefined' && localStorage.getItem(migratedKey) === 'true'; } catch { /* optional cache */ }
        if (!isMigrated) {
          try {
            await migrateLegacyMixedNotes();
            try { if (typeof localStorage !== 'undefined') localStorage.setItem(migratedKey, 'true'); } catch { /* safe to recheck */ }
          } catch (err) {
            // Migration failures cannot hide the original workspace or mark
            // the migration complete. Source data is untouched by the guard.
            console.warn('Legacy notes migration deferred:', err);
          }
        }
        const notes = await noteService.getAllNotes();

        const textNotes = notes.filter((n) => n.noteType !== 'checklist');
        const checklistNotes = notes.filter((n) => n.noteType === 'checklist');

        const currentActiveTextId = get().activeTextNoteId;
        const currentActiveChecklistId = get().activeChecklistId;

        const nextActiveTextId = (currentActiveTextId && textNotes.some((n) => n.id === currentActiveTextId))
          ? currentActiveTextId
          : (textNotes[0]?.id || null);

        const nextActiveChecklistId = (currentActiveChecklistId && checklistNotes.some((n) => n.id === currentActiveChecklistId))
          ? currentActiveChecklistId
          : (checklistNotes[0]?.id || null);

        const currentActiveNoteId = get().activeNoteId;
        const validActiveNoteId = (currentActiveNoteId && notes.some((n) => n.id === currentActiveNoteId))
          ? currentActiveNoteId
          : (nextActiveTextId || nextActiveChecklistId);

        set({
          notes,
          loading: false,
          activeTextNoteId: nextActiveTextId,
          activeChecklistId: nextActiveChecklistId,
          activeNoteId: validActiveNoteId,
        });
      } catch (err) {
        console.error('Failed to load notes:', err);
        set({ loading: false });
      } finally {
        loadNotesPromise = null;
      }
    })();

    return loadNotesPromise;
  },

  openNote: (id?: string, mode?: 'text' | 'checklist') => {
    const { notes, activeTextNoteId, activeChecklistId, activeNoteId } = get();
    if (id) {
      const target = notes.find((n) => n.id === id);
      const isChecklist = mode ? mode === 'checklist' : target?.noteType === 'checklist';
      set({
        isOpen: true,
        activeNoteId: id,
        activeTextNoteId: isChecklist ? activeTextNoteId : id,
        activeChecklistId: isChecklist ? id : activeChecklistId,
        requestedMode: isChecklist ? 'checklist' : 'text',
      });
    } else if (mode === 'checklist') {
      const checklistNotes = notes.filter((n) => n.noteType === 'checklist');
      const validChecklistId =
        activeChecklistId && checklistNotes.some((n) => n.id === activeChecklistId)
          ? activeChecklistId
          : checklistNotes[0]?.id || null;
      if (validChecklistId) {
        set({
          isOpen: true,
          activeChecklistId: validChecklistId,
          activeNoteId: validChecklistId,
          requestedMode: 'checklist',
        });
      } else {
        void get().createNote('checklist').catch((err) => {
          console.warn('Auto-create checklist failed:', err);
        });
        set({ isOpen: true, requestedMode: 'checklist' });
      }
    } else if (notes.length > 0) {
      const textNotes = notes.filter((n) => n.noteType !== 'checklist');
      const checklistNotes = notes.filter((n) => n.noteType === 'checklist');
      const validTextId = (activeTextNoteId && textNotes.some((n) => n.id === activeTextNoteId)) ? activeTextNoteId : textNotes[0]?.id || null;
      const validChecklistId = (activeChecklistId && checklistNotes.some((n) => n.id === activeChecklistId)) ? activeChecklistId : checklistNotes[0]?.id || null;
      set({
        isOpen: true,
        activeTextNoteId: validTextId,
        activeChecklistId: validChecklistId,
        activeNoteId: activeNoteId || validTextId || validChecklistId,
        ...(mode ? { requestedMode: mode } : {}),
      });
    } else {
      // If no notes exist, auto-create one
      void get().createNote('note').catch((err) => {
        console.warn('Auto-create note failed:', err);
      });
      set({ isOpen: true, ...(mode ? { requestedMode: mode } : {}) });
    }
  },

  clearRequestedMode: () => {
    set({ requestedMode: null });
  },

  closeNote: () => {
    set({ isOpen: false });
  },

  toggleNote: () => {
    if (get().isOpen) {
      set({ isOpen: false });
    } else {
      get().openNote();
    }
  },

  togglePinned: () => {
    const next = !get().isPinned;
    set({ isPinned: next });
  },

  createNote: async (type: 'note' | 'checklist' = 'note', initialContent?: string, initialTitle?: string, selectAfterCreate = true) => {
    const isChecklist = type === 'checklist';
    const defaultChecklist = isChecklist ? (initialContent ?? '') : '';
    const defaultContent = isChecklist ? '<p><br></p>' : (initialContent ?? '');
    const trimmedTitle = initialTitle?.trim();
    const defaultTitle = trimmedTitle || (isChecklist ? 'Danh sách việc mới' : 'Ghi chú mới');

    const newNote = await noteService.saveNote({
      title: defaultTitle,
      content: defaultContent,
      checklistContent: defaultChecklist,
      noteType: type,
      color: isChecklist ? 'blue' : 'amber',
      pinned: false,
      images: [],
    });

    set((state) => ({
      notes: [newNote, ...state.notes],
      ...(selectAfterCreate ? {
        activeNoteId: newNote.id,
        activeTextNoteId: isChecklist ? state.activeTextNoteId : newNote.id,
        activeChecklistId: isChecklist ? newNote.id : state.activeChecklistId,
        isOpen: true,
      } : {}),
    }));

    return newNote;
  },

  selectNote: (id: string) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    const isChecklist = target?.noteType === 'checklist';
    set((state) => ({
      activeNoteId: id,
      activeTextNoteId: isChecklist ? state.activeTextNoteId : id,
      activeChecklistId: isChecklist ? id : state.activeChecklistId,
    }));
  },

  updateNote: async (id: string, fields: Partial<QuickNoteItem>, expectedLock?: NoteLockExpectation, originals?: readonly StoredAttachment[]) => {
    const { notes } = get();
    const current = notes.find((n) => n.id === id);
    if (!current) {
      if (expectedLock || originals?.length) throw Error('Ghi chú không còn tồn tại.');
      return;
    }

    const revision = (noteUpdateRevisions.get(id) ?? 0) + 1;
    noteUpdateRevisions.set(id, revision);

    const isChecklist = (fields.noteType ?? current.noteType) === 'checklist';
    const sanitizedFields: Partial<QuickNoteItem> = { ...fields };
    if (isChecklist) {
      sanitizedFields.content = '<p><br></p>';
      sanitizedFields.images = [];
    } else {
      sanitizedFields.checklistContent = '';
    }

    // Optimistic in-memory update immediately so typing/switching has 0 delay and no data loss
    const optimistic: QuickNoteItem = {
      ...current,
      ...sanitizedFields,
      id,
      updatedAt: new Date().toISOString(),
    };

    set((state) => ({
      // Do not expose an original reference to another draft before its Blob
      // and note record are committed together.
      notes: originals?.length ? state.notes : state.notes.map((n) => (n.id === id ? optimistic : n)),
      noteSaveStatuses: { ...state.noteSaveStatuses, [id]: 'saving' },
    }));

    // Asynchronously persist
    try {
      const updated = await noteService.saveNote({
        ...sanitizedFields,
        id,
      }, expectedLock, originals);

      // Revision guard: ignore stale resolution if a newer updateNote for this ID started
      if (noteUpdateRevisions.get(id) !== revision) {
        return;
      }

      // Update in-place to preserve stable list position during active editing & selecting!
      // Only re-sort if pinned status changed, preventing the list from jumping wildly.
      set((state) => {
        const updatedNotes = state.notes.map((n) => (n.id === id
          ? {
            ...updated,
            // A concurrent appearance/pin intent may be newer than this body
            // save response. The rest of the record stays authoritative.
            pinned: sanitizedFields.pinned === undefined ? n.pinned : updated.pinned,
            color: sanitizedFields.color === undefined ? n.color : updated.color,
            backgroundStyle: sanitizedFields.backgroundStyle === undefined ? n.backgroundStyle : updated.backgroundStyle,
            updatedAt: updated.updatedAt > n.updatedAt ? updated.updatedAt : n.updatedAt,
          }
          : n));
        return {
          notes: fields.pinned !== undefined ? noteService.sortNotes(updatedNotes) : updatedNotes,
          noteSaveStatuses: state.noteSaveStatuses[id] === 'dirty' ? state.noteSaveStatuses : { ...state.noteSaveStatuses, [id]: 'saved' },
        };
      });
    } catch (err) {
      // Roll back optimistic state if no newer edit superseded this revision
      if (noteUpdateRevisions.get(id) === revision) {
        set((state) => ({
          notes: state.notes.map((n) => (n.id === id
            ? mergeNoteFields(n, current, Object.keys(sanitizedFields) as (keyof QuickNoteItem)[])
            : n)),
          noteSaveStatuses: { ...state.noteSaveStatuses, [id]: 'error' },
        }));
      }
      console.error('Failed to persist note update:', err);
      toast.error(isQuotaExceededError(err)
        ? 'Trình duyệt từ chối ghi. Dữ liệu đã lưu trước đó không bị ghi đè. Vào Cài đặt > Sao lưu để kiểm tra và dọn cache an toàn rồi thử lại.'
        : 'Không thể lưu ghi chú vào bộ nhớ trình duyệt. Vui lòng thử lại.', {
        id: 'note-save-error',
      });
      throw err;
    }
  },

  updateActiveNote: async (fields: Partial<QuickNoteItem>) => {
    const { activeNoteId } = get();
    if (!activeNoteId) return;
    await get().updateNote(activeNoteId, fields);
  },

  deleteNote: async (id: string) => {
    try {
      await noteService.deleteNote(id);
    } catch (err) {
      console.error('Failed to delete note:', err);
      toast.error('Không thể xóa ghi chú khỏi bộ nhớ trình duyệt.', { id: 'note-delete-error' });
      throw err;
    }
    noteUpdateRevisions.delete(id);
    appearanceRevisions.delete(appearanceRevisionKey(id, 'color'));
    appearanceRevisions.delete(appearanceRevisionKey(id, 'backgroundStyle'));
    const { notes, activeNoteId, activeTextNoteId, activeChecklistId } = get();
    const target = notes.find((n) => n.id === id);
    const isChecklist = target?.noteType === 'checklist';
    const remaining = notes.filter((n) => n.id !== id);

    const remainingTextNotes = remaining.filter((n) => n.noteType !== 'checklist');
    const remainingChecklistNotes = remaining.filter((n) => n.noteType === 'checklist');

    let nextActiveTextId = activeTextNoteId;
    let nextActiveChecklistId = activeChecklistId;

    if (isChecklist) {
      if (activeChecklistId === id) {
        nextActiveChecklistId = remainingChecklistNotes.length > 0 ? remainingChecklistNotes[0].id : null;
      }
    } else {
      if (activeTextNoteId === id) {
        nextActiveTextId = remainingTextNotes.length > 0 ? remainingTextNotes[0].id : null;
      }
    }

    let nextActiveId = activeNoteId;
    if (activeNoteId === id) {
      nextActiveId = isChecklist ? (nextActiveChecklistId || nextActiveTextId) : (nextActiveTextId || nextActiveChecklistId);
    }

    const remainingSaveStatuses = { ...get().noteSaveStatuses };
    delete remainingSaveStatuses[id];
    set({
      notes: remaining,
      noteSaveStatuses: remainingSaveStatuses,
      activeNoteId: nextActiveId,
      activeTextNoteId: nextActiveTextId,
      activeChecklistId: nextActiveChecklistId,
    });

    toast.success(isChecklist ? 'Đã xóa danh sách to-do' : 'Đã xóa ghi chú', { id: 'note-delete' });

    // If no notes remain in the deleted compartment, create an empty one for that compartment
    if (isChecklist && remainingChecklistNotes.length === 0) {
      await get().createNote('checklist');
    } else if (!isChecklist && remainingTextNotes.length === 0) {
      await get().createNote('note');
    }
  },

  togglePinNote: async (id: string) => {
    try {
      const updated = await noteService.togglePin(id);
      if (!updated) return;
      set((state) => ({
        notes: noteService.sortNotes(state.notes.map(n => n.id === id ? mergeNoteFields(n, updated, ['pinned']) : n)),
      }));
    } catch (err) {
      console.error('Failed to toggle pin:', err);
      toast.error('Không thể lưu trạng thái ghim ghi chú.', { id: 'note-pin-error' });
    }
  },

  changeColorNote: async (id: string, color: QuickNoteColor) => {
    const safeColor = resolveNoteColor(color, 'none');
    const previous = get().notes.find(n => n.id === id);
    if (!previous) return;
    const revisions = startAppearanceRevision(id, ['color']);
    set(state => ({ notes: state.notes.map(n => n.id === id ? { ...n, color: safeColor } : n) }));
    try {
      const updated = await noteService.changeColor(id, safeColor);
      if (!updated) throw Error('Ghi chú không còn tồn tại.');
      set(state => ({ notes: state.notes.map(n => n.id === id ? mergeNoteFields(n, updated, currentAppearanceKeys(revisions)) : n) }));
    } catch (err) {
      const retained = await noteService.getNoteById(id).catch(() => null) ?? previous;
      set(state => ({ notes: state.notes.map(n => n.id === id ? mergeNoteFields(n, retained, currentAppearanceKeys(revisions)) : n) }));
      console.error('Failed to change note color:', err);
      toast.error('Không thể lưu màu ghi chú.', { id: 'note-color-error' });
    }
  },

  changeBackgroundStyleNote: async (id: string, backgroundStyle: QuickNoteBackgroundStyle) => {
    const safeStyle = resolveNoteBackgroundStyle(backgroundStyle);
    const previous = get().notes.find(n => n.id === id);
    if (!previous) return;
    const revisions = startAppearanceRevision(id, ['backgroundStyle']);
    set(state => ({ notes: state.notes.map(n => n.id === id ? { ...n, backgroundStyle: safeStyle } : n) }));
    try {
      const updated = await noteService.changeBackgroundStyle(id, safeStyle);
      if (!updated) throw Error('Ghi chú không còn tồn tại.');
      set(state => ({ notes: state.notes.map(n => n.id === id ? mergeNoteFields(n, updated, currentAppearanceKeys(revisions)) : n) }));
    } catch (err) {
      const retained = await noteService.getNoteById(id).catch(() => null) ?? previous;
      set(state => ({ notes: state.notes.map(n => n.id === id ? mergeNoteFields(n, retained, currentAppearanceKeys(revisions)) : n) }));
      console.error('Failed to change note background style:', err);
      toast.error('Không thể lưu kiểu nền ghi chú.', { id: 'note-bg-error' });
    }
  },

  changeNoteAppearanceNote: async (id: string, color: QuickNoteColor, backgroundStyle: QuickNoteBackgroundStyle) => {
    const safeColor = resolveNoteColor(color, 'none');
    const safeStyle = resolveNoteBackgroundStyle(backgroundStyle);
    const previous = get().notes.find(n => n.id === id);
    if (!previous) return;
    const revisions = startAppearanceRevision(id, ['color', 'backgroundStyle']);
    set(state => ({ notes: state.notes.map(n => n.id === id ? { ...n, color: safeColor, backgroundStyle: safeStyle } : n) }));
    try {
      const updated = await noteService.changeAppearance(id, safeColor, safeStyle);
      if (!updated) throw Error('Ghi chú không còn tồn tại.');
      set(state => ({ notes: state.notes.map(n => n.id === id ? mergeNoteFields(n, updated, currentAppearanceKeys(revisions)) : n) }));
    } catch (err) {
      const retained = await noteService.getNoteById(id).catch(() => null) ?? previous;
      set(state => ({ notes: state.notes.map(n => n.id === id ? mergeNoteFields(n, retained, currentAppearanceKeys(revisions)) : n) }));
      console.error('Failed to update note appearance:', err);
      toast.error('Không thể cập nhật giao diện ghi chú.', { id: 'note-appearance-error' });
    }
  },

  setSearchQuery: (searchQuery: string) => {
    set({ searchQuery });
  },
}));
