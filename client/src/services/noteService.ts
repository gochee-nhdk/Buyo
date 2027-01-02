import {
  STORES,
  idbGetAll,
  idbGetById,
  idbPut,
  getActiveDbName,
  notifyCrossTabStorageChange,
  idbMutateStoresAtomic,
  samePersistedValue,
} from './storage/indexedDb';
import {
  QuickNoteItem,
  QuickNoteColor,
  QuickNoteBackgroundStyle,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
} from '@/types/workspace';
import { autoBackupManager } from './autoBackupManager';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { sanitizeChecklistContent } from '@/lib/htmlText';
import { attachmentService, type StoredAttachment } from './attachmentService';
import {
  sealSecret,
  unsealSecret,
  isVaultUnlocked,
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
} from './localSecretVault';
import { logRecoveredError } from '@/lib/logger';

const LOCAL_STORAGE_KEY_PREFIX = 'fm_quick_notes_cache';
const getLocalStorageKey = (): string => {
  const dbName = getActiveDbName();
  return dbName === 'BUYO_WORKSPACE_DB' || dbName === 'FM_WORKSPACE_DB'
    ? LOCAL_STORAGE_KEY_PREFIX
    : `${LOCAL_STORAGE_KEY_PREFIX}_${dbName}`;
};

const selfHealedDbs = new Set<string>();
const noteMutationLocks = new Map<string, Promise<unknown>>();
let cacheMutationTail: Promise<unknown> = Promise.resolve();

async function withNoteLock<T>(noteId: string, task: () => Promise<T>): Promise<T> {
  const previous = noteMutationLocks.get(noteId) || Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  noteMutationLocks.set(noteId, next);
  try {
    return await next;
  } finally {
    if (noteMutationLocks.get(noteId) === next) {
      noteMutationLocks.delete(noteId);
    }
  }
}

async function withCacheLock<T>(task: () => Promise<T> | T): Promise<T> {
  const next = cacheMutationTail.catch(() => undefined).then(task);
  cacheMutationTail = next;
  return next;
}

export function extractAttachmentIdsFromNote(note: QuickNoteItem | null | undefined): string[] {
  if (!note) return [];
  const ids = new Set<string>();
  if (Array.isArray(note.images)) {
    for (const img of note.images) {
      if (img?.id) ids.add(img.id);
      if (img?.originalAttachmentId) ids.add(img.originalAttachmentId);
    }
  }
  if (typeof note.content === 'string') {
    const matches = note.content.matchAll(/\bdata-file-id=(["'])([^"']+)\1/gi);
    for (const m of matches) {
      if (m[2]) ids.add(m[2]);
    }
  }
  return Array.from(ids);
}

const RASTER_IMAGE_MIME_RE = /^image\/(png|jpeg|jpg|gif|webp|bmp|avif)$/i;
const RASTER_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const NON_IMAGE_DOC_EXT_RE = /\.(xlsx?|pdf|docx?|pptx?|csv|zip|rar|7z|txt|json|xml|svg)$/i;

/**
 * Returns true only for safe raster image attachments.
 * Explicitly excludes .xlsx, .pdf, .docx and other non-image documents so they are never converted to base64 data URLs.
 */
export function isRasterImageAttachment(att: { type?: string; name?: string; blob?: Blob } | null | undefined): boolean {
  if (!att) return false;
  const mime = (att.type || (att.blob instanceof Blob ? att.blob.type : '') || '').trim().toLowerCase();
  const name = (att.name || '').trim().toLowerCase();

  if (mime) {
    return RASTER_IMAGE_MIME_RE.test(mime);
  }
  if (name) {
    if (NON_IMAGE_DOC_EXT_RE.test(name)) return false;
    return RASTER_IMAGE_EXT_RE.test(name);
  }
  return false;
}

// Helper to generate unique ID
const generateId = (): string => {
  return 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
};

// Safe encrypted localStorage sync helpers (AES-GCM-256 via Vault v2; never writes plaintext notes or passwords)
const getLocalStorageNotes = (): QuickNoteItem[] => {
  try {
    const raw = getCachedLocalSecret(getLocalStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const saveLocalStorageNotes = (notes: QuickNoteItem[]): void => {
  if (typeof localStorage === 'undefined' || !isVaultUnlocked()) return;
  const key = getLocalStorageKey();
  try {
    // Keep encrypted localStorage cache compact and NEVER persist note passwords in cache
    const lightweightNotes = notes.map((n) => ({
      ...n,
      password: '',
      content: n.content && n.content.length > 150000 ? n.content.replace(/data:image\/[^"'\s)]+/g, '') : n.content,
      images: n.images?.map((img) => ({
        ...img,
        url: img.url && img.url.startsWith('data:image') && img.url.length > 50000 ? '' : img.url,
      })),
    }));
    void setCachedLocalSecret(key, JSON.stringify(lightweightNotes));
  } catch {
    try {
      const stripped = notes.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content ? n.content.slice(0, 10000) : '',
        updatedAt: n.updatedAt,
        pinned: n.pinned,
        color: n.color,
        backgroundStyle: resolveNoteBackgroundStyle(n.backgroundStyle),
        tags: n.tags,
        noteType: n.noteType,
        password: '',
      }));
      void setCachedLocalSecret(key, JSON.stringify(stripped));
    } catch (err) { logRecoveredError('noteService', err); }
  }
};

async function unsealNotePassword(note: QuickNoteItem): Promise<QuickNoteItem> {
  if (!note.password) return note;
  try {
    const plain = await unsealSecret(note.password);
    return { ...note, password: plain };
  } catch {
    return { ...note, password: '' };
  }
}

export type NoteLockExpectation = { isLocked: boolean; password?: string };
/** Expected values from the editor's authoritative base, not the fresh read
 * inside saveNote. Comparing only explicitly edited fields permits non-conflicting
 * changes (e.g. title vs body), but never silently replaces a newer same-field edit. */
export type NoteEditExpectation = Partial<Pick<QuickNoteItem, 'title' | 'content' | 'images' | 'checklistContent' | 'noteType' | 'isLocked' | 'password' | 'taskReminders'>>;
export class NoteEditConflictError extends Error {
  constructor() {
    super('Ghi chú đã thay đổi ở tab khác hoặc sau khi khôi phục. Bản nháp chưa được ghi.');
    this.name = 'NoteEditConflictError';
  }
}
function equivalentNoteField(key: keyof NoteEditExpectation, expected: unknown, actual: unknown): boolean {
  if (samePersistedValue(expected, actual)) return true;
  if (key === 'content') return sanitizeNoteHTML(String(expected ?? '')) === sanitizeNoteHTML(String(actual ?? ''));
  if (key === 'checklistContent') return String(expected ?? '') === String(actual ?? '');
  if (key === 'images') return samePersistedValue(expected ?? [], actual ?? []);
  if (key === 'isLocked') return Boolean(expected) === Boolean(actual);
  if (key === 'password') return String(expected ?? '') === String(actual ?? '');
  if (key === 'noteType') return (expected ?? 'note') === (actual ?? 'note');
  return false;
}

type NoteMetadataPatch = Pick<Partial<QuickNoteItem>, 'pinned' | 'color' | 'backgroundStyle'>;

/** Apply metadata intent to the authoritative raw record, without reading a
 * decrypted/cache snapshot or re-sanitizing unrelated body and PIN fields. */
async function mutateNoteMetadata(
  id: string,
  patch: (current: QuickNoteItem) => NoteMetadataPatch
): Promise<QuickNoteItem | null> {
  return withNoteLock(id, async () => {
    const raw = await idbGetById<QuickNoteItem>(STORES.NOTES, id);
    if (!raw) return null;
    const next = { ...raw, ...patch(raw), updatedAt: new Date().toISOString() };
    await idbMutateStoresAtomic({
      [STORES.NOTES]: {
        puts: [next],
        checks: [{ id, test: current => samePersistedValue(raw, current) }],
      },
    });
    await withCacheLock(() => {
      const latest = getLocalStorageNotes();
      saveLocalStorageNotes(latest.some(n => n.id === id)
        ? latest.map(n => n.id === id ? next : n)
        : [next, ...latest]);
    });
    autoBackupManager.scheduleSync();
    notifyCrossTabStorageChange(['notes']);
    return unsealNotePassword(next);
  });
}

/**
 * Deletes candidate attachment IDs that are no longer referenced by any remaining note in IDB.
 * Rechecks the entire note membership in the same transaction as the deletion batch;
 * stale scans retain the blob instead of risking a newly committed reference.
 */
export async function cleanupOrphanedAttachments(candidateAttachmentIds: string[]): Promise<string[]> {
  if (!Array.isArray(candidateAttachmentIds) || candidateAttachmentIds.length === 0) return [];
  try {
    const dbName = getActiveDbName();
    const remainingNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
    const stillReferenced = new Set<string>();
    for (const n of remainingNotes) {
      for (const attId of extractAttachmentIdsFromNote(n)) stillReferenced.add(attId);
    }
    const orphans = candidateAttachmentIds.filter(attId => !stillReferenced.has(attId));
    return await attachmentService.deleteAttachmentsAfterReferenceScan(orphans, remainingNotes, dbName);
  } catch (err) {
    logRecoveredError('noteService', err);
    return [];
  }
}

export const noteService = {
  /**
   * Retrieves all notes, sorted with pinned notes first, then latest updated first.
   * Uses IndexedDB as single source of truth; falls back to encrypted cache ONLY on IDB read failure.
   */
  async getAllNotes(authoritative = false): Promise<QuickNoteItem[]> {
    let idbItems: QuickNoteItem[] = [];
    let idbReadSucceeded = false;
    try {
      idbItems = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      idbReadSucceeded = true;
    } catch (err) {
      if (authoritative) throw err;
      console.warn('IDB note fetch error, falling back to cache:', err);
    }

    // Trigger background self-healing migration for legacy blob: URLs once per DB per session
    if (typeof window !== 'undefined' && idbReadSucceeded) {
      const activeDb = getActiveDbName();
      if (!selfHealedDbs.has(activeDb)) {
        selfHealedDbs.add(activeDb);
        setTimeout(() => {
          this.selfHealBlobImages().catch(() => {});
        }, 500);
      }
    }

    if (idbReadSucceeded) {
      const unsealed = await Promise.all((idbItems || []).map(unsealNotePassword));
      return this.sortNotes(unsealed);
    }

    // Fallback to encrypted cache ONLY if IndexedDB failed/offline
    return this.sortNotes(getLocalStorageNotes());
  },

  /**
   * Self-Healing Migration: Automatically repairs legacy blob: URLs in notes & attachments.
   * - Never converts non-image files (.xlsx, .pdf, .docx, etc.) into base64 dataUrl.
   * - Never stores both `blob` and `dataUrl` side-by-side in IndexedDB (prevents 2.33x bloat),
   *   and cleans up any pre-existing dual blob+dataUrl records.
   */
  async selfHealBlobImages(): Promise<{ healedNotes: number; healedAttachments: number }> {
    let healedNotes = 0;
    let healedAttachments = 0;

    try {
      // 1. Scan STORES.NOTES first to know whether any note actually needs blob: URL healing
      const notes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      const hasNotesWithBlobUrls = notes.some(
        (n) =>
          (typeof n.content === 'string' && n.content.includes('blob:')) ||
          (Array.isArray(n.images) && n.images.some((img) => Boolean(img.url && img.url.startsWith('blob:'))))
      );

      const compactFlagKey = `fm_attachments_compacted_v1_${getActiveDbName()}`;
      const alreadyCompacted =
        typeof localStorage !== 'undefined' && localStorage.getItem(compactFlagKey) === 'true';

      // Fast-path: avoid loading every attachment blob into RAM on startup when no blob: URLs exist and legacy compaction already ran
      if (!hasNotesWithBlobUrls && alreadyCompacted) {
        return { healedNotes: 0, healedAttachments: 0 };
      }

      // 2. Scan STORES.ATTACHMENTS: deduplicate legacy blob+dataUrl bloat & build in-memory map for raster images only
      const attachments = await idbGetAll<any>(STORES.ATTACHMENTS);
      const attachmentMap = new Map<string, string>();

      for (const att of attachments) {
        const isImage = isRasterImageAttachment(att);

        // Clean up legacy records that stored BOTH blob and dataUrl side-by-side (2.33x bloat)
        if (att.blob instanceof Blob && att.dataUrl) {
          const existingDataUrl = att.dataUrl as string;
          const { dataUrl: _drop, ...compactAtt } = att;
          await idbPut(STORES.ATTACHMENTS, compactAtt);
          healedAttachments++;
          if (isImage && hasNotesWithBlobUrls) {
            if (att.id) attachmentMap.set(att.id, existingDataUrl);
          }
          continue;
        }

        // Never convert non-image files (.xlsx, .pdf, .docx, etc.) into base64 dataUrl
        if (!isImage) {
          continue;
        }

        // Only build in-memory dataUrl when notes actually have broken blob: URLs to heal
        if (!hasNotesWithBlobUrls) {
          continue;
        }

        let dataUrl: string | undefined = typeof att.dataUrl === 'string' && att.dataUrl ? att.dataUrl : undefined;
        if (!dataUrl && att.blob instanceof Blob && typeof FileReader !== 'undefined') {
          try {
            dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = reject;
              reader.readAsDataURL(att.blob);
            });
            // Keep binary blob as single source of truth in IDB - do NOT persist dataUrl alongside blob
          } catch (err) { logRecoveredError('noteService', err); }
        }

        if (dataUrl) {
          if (att.id) attachmentMap.set(att.id, dataUrl);
        }
      }

      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(compactFlagKey, 'true');
        } catch (err) { logRecoveredError('noteService', err); }
      }

      if (!hasNotesWithBlobUrls) {
        return { healedNotes, healedAttachments };
      }

      // 3. Heal STORES.NOTES
      for (const note of notes) {
        const before = { ...note };
        let changed = false;

        // Repair only by exact persisted identity. A same-name attachment or
        // another image in this note is never a substitute for missing bytes.
        const originalImages = note.images || [];
        if (originalImages.length > 0) {
          const healedImages = originalImages.map((img) => {
            if (img.url?.startsWith('blob:')) {
              const found = attachmentMap.get(img.id);
              if (found && /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,/i.test(found)) {
                changed = true;
                return { ...img, url: found };
              }
            }
            return img;
          });
          note.images = healedImages;
        }

        // A legacy src without an explicit ID can be recovered only when its
        // original exact blob URL belongs uniquely to a known note image.
        if (note.content?.includes('blob:') && typeof DOMParser !== 'undefined') {
          const doc = new DOMParser().parseFromString(note.content, 'text/html');
          let contentChanged = false;
          for (const img of doc.querySelectorAll('img[src^="blob:"]')) {
            const oldUrl = img.getAttribute('src') || '';
            const explicitId = img.getAttribute('data-image-id');
            const exact = originalImages.filter((candidate) => explicitId ? candidate.id === explicitId : candidate.url === oldUrl);
            if (exact.length !== 1) continue;
            const recovered = note.images?.find((candidate) => candidate.id === exact[0].id);
            if (!recovered?.url || !/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,/i.test(recovered.url)) continue;
            img.setAttribute('data-image-id', recovered.id);
            img.setAttribute('src', recovered.url);
            contentChanged = true;
          }
          if (contentChanged) {
            note.content = sanitizeNoteHTML(doc.body.innerHTML);
            changed = true;
          }
        }

        if (changed) {
          await idbMutateStoresAtomic({ [STORES.NOTES]: { puts: [note], checks: [{ id: note.id, test: current => samePersistedValue(before, current) }] } });
          healedNotes++;
        }
      }

      if (healedNotes > 0) {
        const updatedAll = await idbGetAll<QuickNoteItem>(STORES.NOTES);
        saveLocalStorageNotes(updatedAll);
      }
    } catch (err) {
      console.warn('selfHealBlobImages error:', err);
    }

    return { healedNotes, healedAttachments };
  },

  /**
   * Overwrites the localStorage cache directly with the given note items.
   * Crucial during backup restoration to prevent stale cache entries from resurrecting.
   */
  saveLocalStorageNotesDirect(notes: QuickNoteItem[]): void {
    saveLocalStorageNotes(notes);
  },

  /**
   * Clears the active user's localStorage notes cache (used on workspace clear/reset).
   */
  clearCache(): void {
    removeCachedLocalSecret(getLocalStorageKey());
  },

  /**
   * Helper to sort notes: pinned on top, then newest updatedAt
   */
  sortNotes(notes: QuickNoteItem[]): QuickNoteItem[] {
    return [...notes].sort((a, b) => {
      const aPinned = Boolean(a.pinned);
      const bPinned = Boolean(b.pinned);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  },

  /**
   * Get a single note by ID
   */
  async getNoteById(id: string): Promise<QuickNoteItem | null> {
    try {
      const note = await idbGetById<QuickNoteItem>(STORES.NOTES, id);
      return note ? unsealNotePassword(note) : null;
    } catch (err) { logRecoveredError('noteService', err); }
    const cached = getLocalStorageNotes();
    return cached.find((n) => n.id === id) || null;
  },

  /**
   * Create or update note with zero-delay auto-save and anti-loss guard
   */
  async saveNote(data: Partial<QuickNoteItem> & { id?: string }, expectedLock?: NoteLockExpectation, originals: readonly StoredAttachment[] = [], expectedEdit?: NoteEditExpectation): Promise<QuickNoteItem> {
    const isNew = !data.id;
    const id = data.id || generateId();
    return withNoteLock(id, async () => {
    const now = new Date().toISOString();

    // The encrypted local cache is intentionally lightweight, sometimes missing
    // attachments/passwords. It is NEVER a safe source for a write. A read
    // failure must reject and a deleted record must not be recreated by autosave.
    const rawIdbExisting = isNew ? undefined : await idbGetById<QuickNoteItem>(STORES.NOTES, id);
    if (!isNew && !rawIdbExisting) {
      throw new Error('Ghi chú không còn tồn tại trong kho dữ liệu. Hãy tải lại danh sách trước khi sửa.');
    }
    const existing = rawIdbExisting ? await unsealNotePassword(rawIdbExisting) : null;
    if (expectedLock && (!existing || Boolean(existing.isLocked) !== expectedLock.isLocked ||
        (existing.password ?? '') !== (expectedLock.password ?? '') ||
        (expectedLock.isLocked && !expectedLock.password))) {
      throw Error('Mã PIN hoặc trạng thái khóa đã thay đổi. Vui lòng xác thực lại.');
    }

    if (expectedEdit && existing) {
      for (const key of Object.keys(expectedEdit) as (keyof NoteEditExpectation)[]) {
        if (!equivalentNoteField(key, expectedEdit[key], existing[key])) {
          // An already-applied identical content/title update is harmless.
          // Never bypass a changed authorization or compartment boundary.
          if (key === 'isLocked' || key === 'password' || key === 'noteType' ||
              !Object.hasOwn(data, key) || !equivalentNoteField(key, data[key], existing[key])) {
            throw new NoteEditConflictError();
          }
        }
      }
    }

    // Preserve existing content on partial updates (when data.content is undefined),
    // while allowing explicit empty clears ('' or '<p><br></p>') to save cleanly.
    const incomingType = data.noteType ?? existing?.noteType;
    let contentToSave = data.content !== undefined ? data.content : (existing?.content ?? '');

    // Strict Two-Compartment Isolation:
    // Ngăn Ghi chú (note): checklistContent LUÔN rỗng ('')
    // Ngăn To-do (checklist): content LUÔN '<p><br></p>', images rỗng, checklistContent CHỈ chứa các dòng to-do
    let rawChecklist = data.checklistContent !== undefined ? data.checklistContent : (existing?.checklistContent ?? '');
    // Mixed legacy data can remain when the record is protected or migration is deferred.
    // UI-generated compartment clears must not silently remove that hidden data.
    const sameMode = Boolean(existing && incomingType === existing.noteType);
    const retainLegacyChecklist = sameMode && incomingType !== 'checklist' && Boolean(existing?.checklistContent?.trim());
    const retainLegacyRich = sameMode && incomingType === 'checklist' && Boolean(
      existing?.images?.length || (existing?.content && existing.content !== '<p><br></p>')
    );
    if (incomingType === 'checklist') {
      contentToSave = retainLegacyRich ? existing!.content : '<p><br></p>';
      // Lọc sạch mọi dòng văn bản không phải checkbox trong checklistContent của to-do
      if (rawChecklist && rawChecklist.trim()) {
        rawChecklist = sanitizeChecklistContent(rawChecklist);
      }
    } else {
      rawChecklist = retainLegacyChecklist ? existing!.checklistContent! : '';
    }

    // Preserve user title (allows clearing title completely while user is editing)
    const titleToSave = data.title !== undefined ? data.title : (existing?.title ?? 'Ghi chú mới');
    // Ensure all saved HTML content is sanitized against XSS
    const sanitizedContent = sanitizeNoteHTML(contentToSave);

    const prevAttachmentIds = existing ? extractAttachmentIdsFromNote(existing) : [];
    const passwordProvided = data.password !== undefined;
    const plainPassword = passwordProvided
      ? (data.password ?? '')
      : (existing?.password ?? '');
    const sealedPassword = passwordProvided
      ? (data.password ? await sealSecret(data.password) : '')
      : (rawIdbExisting?.password ?? (plainPassword ? await sealSecret(plainPassword) : ''));

    const noteToSave: QuickNoteItem = {
      id,
      title: titleToSave,
      content: sanitizedContent,
      checklistContent: rawChecklist,
      pinned: data.pinned !== undefined ? Boolean(data.pinned) : (existing?.pinned ?? false),
      color: resolveNoteColor(data.color ?? existing?.color, 'amber'),
      backgroundStyle:
        data.backgroundStyle !== undefined
          ? resolveNoteBackgroundStyle(data.backgroundStyle)
          : resolveNoteBackgroundStyle(existing?.backgroundStyle),
      tags: data.tags ?? existing?.tags ?? [],
      images: incomingType === 'checklist' ? (retainLegacyRich ? existing?.images ?? [] : []) : (data.images !== undefined ? data.images : (existing?.images ?? [])),
      reminderAt: data.reminderAt !== undefined ? data.reminderAt : (existing?.reminderAt ?? null),
      reminderEmail: data.reminderEmail !== undefined ? data.reminderEmail : (existing?.reminderEmail ?? null),
      reminderNotifyDesktop: data.reminderNotifyDesktop !== undefined ? data.reminderNotifyDesktop : (existing?.reminderNotifyDesktop ?? true),
      reminderNotifyEmail: data.reminderNotifyEmail !== undefined ? data.reminderNotifyEmail : (existing?.reminderNotifyEmail ?? false),
      reminderCompleted: data.reminderCompleted !== undefined ? data.reminderCompleted : (existing?.reminderCompleted ?? false),
      taskReminders: data.taskReminders !== undefined ? data.taskReminders : (existing?.taskReminders ?? []),
      emailProvider: data.emailProvider !== undefined ? data.emailProvider : (existing?.emailProvider ?? 'gmail'),
      noteType: data.noteType !== undefined ? data.noteType : (existing?.noteType ?? 'note'),
      isLocked: data.isLocked !== undefined ? Boolean(data.isLocked) : (existing?.isLocked ?? false),
      password: sealedPassword,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    // 1. Persist to IndexedDB first (propagate errors such as QuotaExceededError)
    try {
      // Guard the exact raw persisted version inside the write transaction.
      // Per-tab serialization alone cannot protect a concurrent tab's edit/PIN
      // change/deletion, or a restore that completed while this save was preparing.
      const originalRefs = new Map((noteToSave.images ?? [])
        .filter(img => img.originalAttachmentId)
        .map(img => [img.originalAttachmentId!, { size: img.originalSize, sha: img.originalSha256 }]));
      const priorOriginalRefs = new Set((existing?.images ?? []).map(img => img.originalAttachmentId));
      const documentRefs = new Set(Array.from(noteToSave.content.matchAll(/\bdata-file-id=(["'])([^"']+)\1/gi), m => m[2]));
      const stagedDocumentRefs = new Set(Array.from(noteToSave.content.matchAll(/<[^>]+\bdata-file-occurrence-id=(?:"[^"]+"|'[^']+')[^>]*>/gi))
        .flatMap(m => Array.from(m[0].matchAll(/\bdata-file-id=(["'])([^"']+)\1/gi), value => value[2])));
      const priorDocumentRefs = new Set(Array.from((existing?.content ?? '').matchAll(/\bdata-file-id=(["'])([^"']+)\1/gi), m => m[2]));
      const pendingOriginals = new Map(originals.map(original => [original.id, original]));
      if (originals.some(original =>
        original.blob?.size !== original.size || !/^[a-f0-9]{64}$/.test(original.hash ?? '') ||
        pendingOriginals.get(original.id)?.hash !== original.hash ||
        (original.id.startsWith('att_doc_sha256_') && original.id !== 'att_doc_sha256_' + original.hash) ||
        (originalRefs.has(original.id)
          ? originalRefs.get(original.id)?.size !== original.size || originalRefs.get(original.id)?.sha !== original.hash
          : !documentRefs.has(original.id)))) {
        throw new Error('Tệp gốc không khớp với nội dung hiển thị.');
      }
      const originalChecks = [
        ...[...pendingOriginals.values()].map(original => ({
          id: original.id, test: (current: unknown) => {
            if (current == null) return true;
            const record = current as StoredAttachment;
            // A document deduplicated by hash may already be referenced by
            // another note/tab. Never replace an ID with different bytes.
            return !originalRefs.has(original.id) && record.hash === original.hash && record.size === original.size;
          },
        })),
        ...[...documentRefs].filter(ref => (ref.startsWith('att_doc_sha256_') || stagedDocumentRefs.has(ref)) && !pendingOriginals.has(ref) && !priorDocumentRefs.has(ref))
          .map(ref => ({ id: ref, test: (current: unknown) => {
            const record = current as StoredAttachment | undefined;
            return record?.blob instanceof Blob && record.blob.size === record.size &&
              (!ref.startsWith('att_doc_sha256_') || 'att_doc_sha256_' + record.hash === ref);
          } })),
        // Other optimistic saves may include a just-created image.
        ...[...originalRefs].filter(([ref]) => !pendingOriginals.has(ref) && !priorOriginalRefs.has(ref))
          .map(([ref, expected]) => ({ id: ref, test: (current: unknown) => {
            const record = current as StoredAttachment | undefined;
            return record?.blob instanceof Blob && record.blob.size === expected.size && record.hash === expected.sha;
          } })),
      ];
      await idbMutateStoresAtomic({
        [STORES.NOTES]: {
          puts: [noteToSave],
          checks: [{ id, test: (current) => samePersistedValue(rawIdbExisting, current) }],
        },
        ...(originalChecks.length ? {
          [STORES.ATTACHMENTS]: { puts: [...pendingOriginals.values()], checks: originalChecks },
        } : {}),
      });
    } catch (err) {
      console.error('Failed to save note to IDB:', err);
      throw err;
    }

    // 2. NEVER auto-delete attachments during routine saveNote (transient DOM upgrades or mode switches
    // must never permanently wipe IndexedDB blobs). Orphan cleanup only runs on explicit deleteNote
    // or explicit user click on a file card's delete button.
    void prevAttachmentIds;

    // 3. Serialize encrypted localStorage cache update across all notes (prevents multi-note race condition)
    await withCacheLock(() => {
      const latestCache = getLocalStorageNotes();
      const existsInCache = latestCache.some((n) => n.id === id);
      const updatedCache = isNew || !existsInCache
        ? [noteToSave, ...latestCache]
        : latestCache.map((n) => (n.id === id ? noteToSave : n));
      saveLocalStorageNotes(updatedCache);
    });

    // 4. Schedule background auto-snapshot and notify sibling tabs
    autoBackupManager.scheduleSync();
    notifyCrossTabStorageChange(['notes']);

    return { ...noteToSave, password: plainPassword };
    });
  },

  /**
   * Delete a note
   */
  async deleteNote(id: string): Promise<boolean> {
    return withNoteLock(id, async () => {
      // A cache fallback is not proof that deletion is safe. Read the raw
      // record and refuse to remove a new edit, lock change or restore.
      const targetNote = await idbGetById<QuickNoteItem>(STORES.NOTES, id);
      const candidateAttachmentIds = extractAttachmentIdsFromNote(targetNote);

      // 1. Remove from IndexedDB first (propagate errors so UI doesn't falsely show deletion)
      try {
        if (targetNote) await idbMutateStoresAtomic({
          [STORES.NOTES]: {
            deletes: [id],
            checks: [{id,test:current => samePersistedValue(targetNote,current)}],
          },
        });
      } catch (err) {
        console.error('Failed to delete note from IDB:', err);
        throw err;
      }

      // 2. Serialize encrypted localStorage cache deletion across all notes
      await withCacheLock(() => {
        const cached = getLocalStorageNotes();
        saveLocalStorageNotes(cached.filter((n) => n.id !== id));
      });

      // 3. Clean up orphaned attachments & revoke their cached object URLs
      if (candidateAttachmentIds.length > 0) {
        await cleanupOrphanedAttachments(candidateAttachmentIds);
      }

      autoBackupManager.scheduleSync();
      notifyCrossTabStorageChange(['notes']);
      return true;
    });
  },

  /**
   * Toggle pinned state
   */
  async togglePin(id: string): Promise<QuickNoteItem | null> {
    return mutateNoteMetadata(id, note => ({ pinned: !note.pinned }));
  },

  /**
   * Change note color
   */
  async changeColor(id: string, color: QuickNoteColor): Promise<QuickNoteItem | null> {
    return mutateNoteMetadata(id, () => ({ color: resolveNoteColor(color, 'none') }));
  },

  /**
   * Change note background style
   */
  async changeBackgroundStyle(
    id: string,
    backgroundStyle: QuickNoteBackgroundStyle
  ): Promise<QuickNoteItem | null> {
    return mutateNoteMetadata(id, () => ({ backgroundStyle: resolveNoteBackgroundStyle(backgroundStyle) }));
  },

  /**
   * Atomically update both note color and background style
   */
  async changeAppearance(
    id: string,
    color: QuickNoteColor,
    backgroundStyle: QuickNoteBackgroundStyle
  ): Promise<QuickNoteItem | null> {
    return mutateNoteMetadata(id, () => ({
      color: resolveNoteColor(color, 'none'),
      backgroundStyle: resolveNoteBackgroundStyle(backgroundStyle),
    }));
  },
};
