import { create } from 'zustand';
import {
  QuickNoteItem,
  QuickNoteColor,
  QuickNoteBackgroundStyle,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
} from '@/types/workspace';
import { noteService, NoteEditConflictError, type NoteEditExpectation, type NoteLockExpectation } from '@/services/noteService';
import type { StoredAttachment } from '@/services/attachmentService';
import { migrateLegacyMixedNotes } from '@/services/legacyNoteMigration';
import { getActiveUserId, getActiveDbName, withExclusiveStorageLock, isQuotaExceededError, samePersistedValue } from '@/services/storage/indexedDb';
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
  resolvingOpen: boolean;
  searchQuery: string;
  noteSaveStatuses: Record<string, "saved" | "dirty" | "saving" | "error">;
  markNoteDirty: (id: string, field?: DraftField) => void;
  noteRefreshRevisions: Record<string, number>;
  hasPendingDraft: (id:string,field:DraftField) => boolean;

  // Actions
  loadNotes: (options?: { refresh?: boolean; canApply?: () => boolean }) => Promise<boolean>;
  openNote: (id?: string, mode?: 'text' | 'checklist') => void;
  clearRequestedMode: () => void;
  closeNote: () => void;
  cancelOpenResolution: () => void;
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
let loadNotesPromise: Promise<boolean> | null = null;
let openNoteIntent = 0;
const noteUpdateRevisions = new Map<string, number>();
type DraftField = 'title' | 'content' | 'checklistContent';
const draftBases = new Map<string, Map<DraftField, NoteEditExpectation>>();
function captureDraftBase(note: QuickNoteItem, field: DraftField): NoteEditExpectation {
  return { noteType:note.noteType, isLocked:note.isLocked, password:note.password, [field]:note[field] };
}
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
  resolvingOpen: false,
  searchQuery: '',
  noteSaveStatuses: {},
  noteRefreshRevisions: {},
  hasPendingDraft: (id,field) => Boolean(draftBases.get(id)?.has(field)),
  markNoteDirty: (id, field = 'content') => {
    const note = get().notes.find(n => n.id === id);
    if (!note) return;
    const bases = draftBases.get(id) ?? new Map<DraftField, NoteEditExpectation>();
    if (!bases.has(field)) bases.set(field,captureDraftBase(note,field));
    draftBases.set(id,bases);
    set(state => state.noteSaveStatuses[id] === 'dirty' ? state : ({
      noteSaveStatuses: { ...state.noteSaveStatuses, [id]: 'dirty' },
    }));
  },

  loadNotes: async (options) => {
    if (loadNotesPromise) {
      if (!options?.refresh) return loadNotesPromise;
      await loadNotesPromise;
      return get().loadNotes(options);
    }

    if (options?.canApply && !options.canApply()) return false;
    const revisionAtStart = new Map(noteUpdateRevisions);
    loadNotesPromise = (async () => {
      if (!options?.refresh) set({ loading: true });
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
        const incoming = await noteService.getAllNotes(Boolean(options?.refresh));
        if (options?.canApply && !options.canApply()) return false;
        const state = get();
        const currentById = new Map(state.notes.map(note => [note.id, note]));
        const externalRevisions: Record<string, number> = {};
        const statuses: NoteStoreState['noteSaveStatuses'] = {};
        let interrupted = false;
        const pending = (id: string) => Boolean(draftBases.get(id)?.size) || ['dirty', 'saving', 'error'].includes(state.noteSaveStatuses[id] ?? 'saved');
        const notes = incoming.map(remote => {
          const local = currentById.get(remote.id);
          if (!local) return remote;
          const unchanged = samePersistedValue(local, remote);
          const sameProtection = Boolean(local.isLocked) === Boolean(remote.isLocked) &&
            (local.password ?? '') === (remote.password ?? '');
          const sameType = (local.noteType ?? 'note') === (remote.noteType ?? 'note');
          const locallyChangedSinceRead = noteUpdateRevisions.get(remote.id) !== revisionAtStart.get(remote.id);
          if (unchanged || (sameProtection && sameType && (pending(remote.id) || locallyChangedSinceRead))) {
            if (state.noteSaveStatuses[remote.id]) statuses[remote.id] = state.noteSaveStatuses[remote.id];
            if (state.noteRefreshRevisions[remote.id]) externalRevisions[remote.id] = state.noteRefreshRevisions[remote.id];
            return local;
          }
          if (pending(remote.id)) {
            interrupted = true;
            draftBases.delete(remote.id);
            noteUpdateRevisions.set(remote.id,(noteUpdateRevisions.get(remote.id) ?? 0)+1);
          }
          externalRevisions[remote.id] = (state.noteRefreshRevisions[remote.id] ?? 0) + 1;
          return remote;
        });
        const incomingIds = new Set(incoming.map(note => note.id));
        for (const local of state.notes) {
          if (incomingIds.has(local.id)) continue;
          // A locally created note during a read can be absent from that snapshot.
          // A deleted existing note must not be resurrected by an unsaved draft.
          if (noteUpdateRevisions.get(local.id) !== revisionAtStart.get(local.id) && !revisionAtStart.has(local.id)
              && state.noteSaveStatuses[local.id] === 'saved') {
            notes.push(local);
            statuses[local.id] = 'saved';
            continue;
          }
          if (pending(local.id)) {
            interrupted = true;
            draftBases.delete(local.id);
            noteUpdateRevisions.set(local.id,(noteUpdateRevisions.get(local.id) ?? 0)+1);
          }
        }
        if (interrupted) toast.error('Ghi chú đã bị xóa, đổi loại hoặc đổi mã khóa. Không ghi bản nháp cũ.', {id:'note-external-change'});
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
          noteSaveStatuses: statuses,
          noteRefreshRevisions: externalRevisions,
          loading: false,
          activeTextNoteId: nextActiveTextId,
          activeChecklistId: nextActiveChecklistId,
          activeNoteId: validActiveNoteId,
        });
        return true;
      } catch (err) {
        console.error('Failed to load notes:', err);
        set({ loading: false });
        return false;
      } finally {
        loadNotesPromise = null;
      }
    })();

    return loadNotesPromise;
  },

  openNote: (id?: string, mode?: 'text' | 'checklist') => {
    const intent = ++openNoteIntent;
    const { notes, activeTextNoteId, activeChecklistId } = get();
    if (id) {
      const target = notes.find((n) => n.id === id);
      const isChecklist = mode ? mode === 'checklist' : target?.noteType === 'checklist';
      set({
        isOpen: true, resolvingOpen: false,
        activeNoteId: id,
        activeTextNoteId: isChecklist ? activeTextNoteId : id,
        activeChecklistId: isChecklist ? id : activeChecklistId,
        requestedMode: isChecklist ? 'checklist' : 'text',
      });
      return;
    }

    const selectExisting = () => {
      const current = get();
      const textNotes = current.notes.filter(n => n.noteType !== 'checklist');
      const checklistNotes = current.notes.filter(n => n.noteType === 'checklist');
      const textId = textNotes.some(n => n.id === current.activeTextNoteId)
        ? current.activeTextNoteId : textNotes[0]?.id ?? null;
      const taskId = checklistNotes.some(n => n.id === current.activeChecklistId)
        ? current.activeChecklistId : checklistNotes[0]?.id ?? null;
      const anyId = current.notes.some(n => n.id === current.activeNoteId)
        ? current.activeNoteId : textId || taskId;
      const targetId = mode === 'checklist' ? taskId : mode === 'text' ? textId : anyId;
      if (!targetId) return false;
      set({ isOpen: true, resolvingOpen: false, activeNoteId: targetId,
        activeTextNoteId: textId, activeChecklistId: taskId, ...(mode ? { requestedMode: mode } : {}) });
      return true;
    };
    if (selectExisting()) return;

    // Empty in-memory state during startup is not evidence that IndexedDB
    // is empty. Open immediately, but wait for an authoritative successful
    // read before creating a default note. The newest open/close intent wins.
    set({ isOpen: true, resolvingOpen: true, ...(mode ? { requestedMode: mode } : {}) });
    const dbName = getActiveDbName();
    const stillCurrent = () => intent === openNoteIntent && get().isOpen && getActiveDbName() === dbName;
    void (async () => {
      try {
        await withExclusiveStorageLock('buyo-note-auto-open:' + dbName, async () => {
          if (!stillCurrent()) return;
          const loaded = await get().loadNotes({ refresh: true, canApply: stillCurrent });
          if (!stillCurrent()) return;
          if (!loaded) {
            toast.error('Không thể đọc ghi chú đã lưu. Chưa tạo ghi chú mới.');
            return;
          }
          if (selectExisting()) return;
          const newNote = await get().createNote(mode === 'checklist' ? 'checklist' : 'note', undefined, undefined, false);
          if (!stillCurrent()) return;
          const checklist = newNote.noteType === 'checklist';
          set({ activeNoteId: newNote.id,
            ...(checklist ? {activeChecklistId:newNote.id} : {activeTextNoteId:newNote.id}),
            requestedMode: checklist ? 'checklist' : 'text' });
        });
      } catch (err) {
        console.warn('Auto-create note failed:', err);
        if (stillCurrent()) toast.error('Không thể tạo ghi chú. Vui lòng thử lại.');
      } finally {
        if (intent === openNoteIntent) set({ resolvingOpen: false });
      }
    })();
  },

  clearRequestedMode: () => {
    set({ requestedMode: null });
  },

  cancelOpenResolution: () => { ++openNoteIntent; set({resolvingOpen:false}); },

  closeNote: () => {
    ++openNoteIntent;
    set({ isOpen: false, resolvingOpen: false });
  },

  toggleNote: () => {
    if (get().isOpen) {
      get().closeNote();
    } else {
      get().openNote();
    }
  },

  togglePinned: () => {
    const next = !get().isPinned;
    set({ isPinned: next });
  },

  createNote: async (type: 'note' | 'checklist' = 'note', initialContent?: string, initialTitle?: string, selectAfterCreate = true) => {
    const intent = selectAfterCreate ? ++openNoteIntent : null;
    const dbName = getActiveDbName();
    // The previous editor is no longer an editable target when the user
    // requests a new page. Keep its record selected until creation commits,
    // while exposing an explicit transition to the UI.
    if (intent !== null) set({ resolvingOpen: true });
    const isChecklist = type === 'checklist';
    const defaultChecklist = isChecklist ? (initialContent ?? '') : '';
    const defaultContent = isChecklist ? '<p><br></p>' : (initialContent ?? '');
    const trimmedTitle = initialTitle?.trim();
    const defaultTitle = trimmedTitle || (isChecklist ? 'Danh sách việc mới' : 'Ghi chú mới');

    try {
      const newNote = await noteService.saveNote({
        title: defaultTitle,
        content: defaultContent,
        checklistContent: defaultChecklist,
        noteType: type,
        color: isChecklist ? 'blue' : 'amber',
        pinned: false,
        images: [],
      });

      // A committed page may remain in the list after a subsequent close,
      // mode switch or note selection, but it must not steal the newer intent.
      if (getActiveDbName() !== dbName) return newNote;
      noteUpdateRevisions.set(newNote.id, 1);
      const shouldSelect = intent !== null && intent === openNoteIntent;
      set((state) => ({
        noteSaveStatuses: { ...state.noteSaveStatuses, [newNote.id]: 'saved' },
        notes: [newNote, ...state.notes.filter(note => note.id !== newNote.id)],
        ...(shouldSelect ? {
          activeNoteId: newNote.id,
          activeTextNoteId: isChecklist ? state.activeTextNoteId : newNote.id,
          activeChecklistId: isChecklist ? newNote.id : state.activeChecklistId,
          requestedMode: isChecklist ? 'checklist' : 'text',
          resolvingOpen: false,
          isOpen: true,
        } : {}),
      }));
      return newNote;
    } finally {
      // Failure restores the previous editor; stale completion cannot clear
      // another in-flight open/create transition.
      if (intent !== null && intent === openNoteIntent) set({ resolvingOpen: false });
    }
  },

  selectNote: (id: string) => {
    ++openNoteIntent;
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    const isChecklist = target?.noteType === 'checklist';
    set((state) => ({
      activeNoteId: id,
      resolvingOpen: false,
      activeTextNoteId: isChecklist ? state.activeTextNoteId : id,
      activeChecklistId: isChecklist ? id : state.activeChecklistId,
    }));
  },

  updateNote: async (id: string, fields: Partial<QuickNoteItem>, expectedLock?: NoteLockExpectation, originals?: readonly StoredAttachment[]) => {
    const { notes } = get();
    const current = notes.find((n) => n.id === id);
    if (!current) {
      throw Error('Ghi chú không còn tồn tại.');
    }

    const expectedEdit: NoteEditExpectation = {};
    const contentKeys = ['title', 'content', 'images', 'checklistContent', 'noteType'] as const;
    if (contentKeys.some(key => Object.hasOwn(fields, key))) {
      Object.assign(expectedEdit, { noteType: current.noteType, isLocked: current.isLocked, password: current.password });
      for (const key of contentKeys) {
        if (Object.hasOwn(fields,key)) Object.assign(expectedEdit,{[key]:current[key]});
      }
      if (Object.hasOwn(fields,'noteType')) Object.assign(expectedEdit,{content:current.content,images:current.images,checklistContent:current.checklistContent});
    }
    if (Object.hasOwn(fields,'taskReminders')) expectedEdit.taskReminders = current.taskReminders;
    const consumedDrafts = new Map<DraftField, NoteEditExpectation>();
    const bases = draftBases.get(id);
    for (const key of ['title','content','checklistContent'] as const) {
      if (Object.hasOwn(fields,key) && bases?.has(key)) {
        const base = bases.get(key)!;
        Object.assign(expectedEdit,base);
        consumedDrafts.set(key,base);
        bases.delete(key);
      }
    }
    if (bases?.size === 0) draftBases.delete(id);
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
      }, expectedLock, originals, Object.keys(expectedEdit).length ? expectedEdit : undefined);

      // Revision guard: ignore stale resolution if a newer updateNote for this ID started
      if (noteUpdateRevisions.get(id) !== revision) {
        return;
      }

      // Update in-place to preserve stable list position during active editing & selecting!
      // Only re-sort if pinned status changed, preventing the list from jumping wildly.
      set((state) => {
        const currentInStore = state.notes.find(n=>n.id===id);
        const uneditedFieldsChanged = currentInStore && contentKeys.some(key =>
          !Object.hasOwn(fields,key) && !samePersistedValue(currentInStore[key],updated[key]));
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
          ...(uneditedFieldsChanged ? {noteRefreshRevisions:{...state.noteRefreshRevisions,[id]:(state.noteRefreshRevisions[id]??0)+1}} : {}),
          noteSaveStatuses: state.noteSaveStatuses[id] === 'dirty' || draftBases.get(id)?.size ? { ...state.noteSaveStatuses, [id]: 'dirty' } : { ...state.noteSaveStatuses, [id]: 'saved' },
        };
      });
    } catch (err) {
      // Roll back optimistic state if no newer edit superseded this revision
      if (noteUpdateRevisions.get(id) === revision) {
        const retained = draftBases.get(id) ?? new Map<DraftField, NoteEditExpectation>();
        for (const [field,base] of consumedDrafts) if (!retained.has(field)) retained.set(field,base);
        if (retained.size) draftBases.set(id,retained);
        set((state) => ({
          notes: state.notes.map((n) => (n.id === id
            ? mergeNoteFields(n, current, Object.keys(sanitizedFields) as (keyof QuickNoteItem)[])
            : n)),
          noteSaveStatuses: { ...state.noteSaveStatuses, [id]: 'error' },
        }));
      }
      console.error('Failed to persist note update:', err);
      toast.error(err instanceof NoteEditConflictError
        ? 'Ghi chú đã thay đổi ở tab khác. Bản nháp chưa lưu; hãy sao chép nội dung trước khi tải lại để đối chiếu.'
        : isQuotaExceededError(err)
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
    draftBases.delete(id);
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
