import { create } from 'zustand';
import toast from 'react-hot-toast';
import { useNoteStore } from '@/stores/note-store';

export interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
  preferInitialWindowPlacement?: boolean;
}

export interface DocumentPictureInPictureAPI {
  readonly window: Window | null;
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
}

type WindowWithDocumentPiP = Window & {
  documentPictureInPicture?: DocumentPictureInPictureAPI;
};

function getDocumentPipApi(win: Window | null | undefined): DocumentPictureInPictureAPI | undefined {
  if (!win || !('documentPictureInPicture' in win)) return undefined;
  return (win as WindowWithDocumentPiP).documentPictureInPicture;
}

export const DESKTOP_PIP_DEFAULT_WIDTH = 390;
export const DESKTOP_PIP_DEFAULT_HEIGHT = 520;

export function isDocumentPipSupported(win: Window | null | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  const api = getDocumentPipApi(win);
  return Boolean(api && typeof api.requestWindow === 'function');
}

/**
 * Validate external URLs before opening from the Desktop Sticky Note window.
 * Allows only `http:`, `https:`, and `mailto:` protocols.
 */
export function isSafeExternalUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Determines whether a note's content must stay shielded inside the Desktop PiP window.
 */
export function isPinnedNoteLocked(
  note: { id: string; isLocked?: boolean } | null | undefined,
  unlockedNoteIds: readonly string[]
): boolean {
  if (!note) return false;
  return Boolean(note.isLocked && !unlockedNoteIds.includes(note.id));
}

function syncRootThemeAttributes(sourceRoot: HTMLElement, targetRoot: HTMLElement): void {
  targetRoot.className = sourceRoot.className;

  // Remove stale data-* attributes on target
  for (const attr of Array.from(targetRoot.attributes)) {
    if (attr.name.startsWith('data-') && !sourceRoot.hasAttribute(attr.name)) {
      targetRoot.removeAttribute(attr.name);
    }
  }
  // Copy all current data-* attributes from source
  for (const attr of Array.from(sourceRoot.attributes)) {
    if (attr.name.startsWith('data-')) {
      targetRoot.setAttribute(attr.name, attr.value);
    }
  }
}

/**
 * Copies active stylesheets and keeps root theme classes / data-* attributes live-synced
 * into the Document Picture-in-Picture window.
 */
export function syncStylesAndThemeToPipWindow(
  sourceDoc: Document,
  pipWin: Window,
  title: string
): () => void {
  const targetDoc = pipWin.document;
  targetDoc.title = title;

  if (targetDoc.head) {
    const copiedHrefs = new Set<string>();
    const sheets = Array.from(sourceDoc.styleSheets || []);

    for (const sheet of sheets) {
      try {
        const rules = Array.from(sheet.cssRules || []);
        if (rules.length > 0) {
          const styleEl = targetDoc.createElement('style');
          styleEl.textContent = rules.map((r) => r.cssText).join('\n');
          targetDoc.head.appendChild(styleEl);
          if (sheet.href) copiedHrefs.add(sheet.href);
          continue;
        }
      } catch {
        // Cross-origin stylesheet: fall back to cloning its <link> element below
      }

      if (sheet.href && !copiedHrefs.has(sheet.href)) {
        const linkEl = targetDoc.createElement('link');
        linkEl.rel = 'stylesheet';
        linkEl.href = sheet.href;
        targetDoc.head.appendChild(linkEl);
        copiedHrefs.add(sheet.href);
      }
    }

    // Fallback for any <link rel="stylesheet"> in sourceDoc.head not yet copied
    if (sourceDoc.head) {
      const linkNodes = Array.from(sourceDoc.head.querySelectorAll('link[rel="stylesheet"]'));
      for (const node of linkNodes) {
        const href = node.getAttribute('href');
        if (href && !copiedHrefs.has(href)) {
          const clone = targetDoc.createElement('link');
          clone.rel = 'stylesheet';
          clone.href = href;
          targetDoc.head.appendChild(clone);
          copiedHrefs.add(href);
        }
      }
    }
  }

  if (sourceDoc.documentElement && targetDoc.documentElement) {
    syncRootThemeAttributes(sourceDoc.documentElement, targetDoc.documentElement);
  }

  if (targetDoc.body) {
    targetDoc.body.style.margin = '0';
    targetDoc.body.style.height = '100vh';
    targetDoc.body.style.overflow = 'hidden';
    targetDoc.body.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif';
  }

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined' && sourceDoc.documentElement && targetDoc.documentElement) {
    observer = new MutationObserver(() => {
      if (!pipWin.closed && sourceDoc.documentElement && targetDoc.documentElement) {
        syncRootThemeAttributes(sourceDoc.documentElement, targetDoc.documentElement);
      }
    });
    observer.observe(sourceDoc.documentElement, {
      attributes: true,
    });
  }

  return () => {
    observer?.disconnect();
    observer = null;
  };
}

interface DesktopPinnedNoteState {
  pinnedNoteId: string | null;
  pipWindow: Window | null;
  unlockedNoteIds: string[];
  setUnlockedNoteIds: (ids: string[]) => void;
  registerFlushHandler: (handler: (() => void) | null) => void;
  pinNoteToDesktop: (noteId: string) => Promise<boolean>;
  unpinDesktopNote: () => void;
  returnToBuyo: () => void;
}

let activeThemeCleanup: (() => void) | null = null;
let activeBeforeUnloadHandler: (() => void) | null = null;
let activePageHideCleanup: (() => void) | null = null;
let activeFlushHandler: (() => void) | null = null;

function teardownPipListeners(): void {
  if (activeThemeCleanup) {
    try {
      activeThemeCleanup();
    } catch {
      // ignore cleanup error
    }
    activeThemeCleanup = null;
  }
  if (activePageHideCleanup) {
    try {
      activePageHideCleanup();
    } catch {
      // ignore cleanup error
    }
    activePageHideCleanup = null;
  }
  if (activeBeforeUnloadHandler && typeof window !== 'undefined') {
    window.removeEventListener('beforeunload', activeBeforeUnloadHandler);
    activeBeforeUnloadHandler = null;
  }
}

function getNoteWindowTitle(noteId: string): string {
  const note = useNoteStore.getState().notes.find((n) => n.id === noteId);
  const rawTitle = note?.title?.trim();
  return `${rawTitle || 'Ghi chú'} - Buyo`;
}

export const useDesktopPinnedNoteStore = create<DesktopPinnedNoteState>((set, get) => ({
  pinnedNoteId: null,
  pipWindow: null,
  unlockedNoteIds: [],

  setUnlockedNoteIds: (ids: string[]) => {
    set({ unlockedNoteIds: ids });
  },

  registerFlushHandler: (handler: (() => void) | null) => {
    activeFlushHandler = handler;
  },

  pinNoteToDesktop: async (noteId: string): Promise<boolean> => {
    if (typeof window === 'undefined' || !isDocumentPipSupported(window)) {
      toast('Ghim ghi chú nổi lên Desktop cần trình duyệt Chrome hoặc Edge Desktop.', {
        id: 'desktop-pip-unsupported',
      });
      return false;
    }

    const existingWin = get().pipWindow;
    if (existingWin && !existingWin.closed) {
      activeFlushHandler?.();
      set({ pinnedNoteId: noteId });
      try {
        existingWin.document.title = getNoteWindowTitle(noteId);
        existingWin.focus();
      } catch {
        // ignore focus error
      }
      return true;
    }

    // Invoke requestWindow synchronously in the click call stack (zero await before this call)
    const pipApi = getDocumentPipApi(window);
    if (!pipApi) return false;

    try {
      const pipWin = await pipApi.requestWindow({
        width: DESKTOP_PIP_DEFAULT_WIDTH,
        height: DESKTOP_PIP_DEFAULT_HEIGHT,
        preferInitialWindowPlacement: true,
      });

      teardownPipListeners();

      if (typeof document !== 'undefined') {
        activeThemeCleanup = syncStylesAndThemeToPipWindow(
          document,
          pipWin,
          getNoteWindowTitle(noteId)
        );
      }

      const handlePageHide = () => {
        activeFlushHandler?.();
        teardownPipListeners();
        set({ pipWindow: null, pinnedNoteId: null });
      };

      pipWin.addEventListener('pagehide', handlePageHide);
      activePageHideCleanup = () => {
        try {
          pipWin.removeEventListener('pagehide', handlePageHide);
        } catch {
          // ignore
        }
      };

      activeBeforeUnloadHandler = () => {
        activeFlushHandler?.();
        try {
          if (!pipWin.closed) pipWin.close();
        } catch {
          // ignore
        }
      };
      window.addEventListener('beforeunload', activeBeforeUnloadHandler);

      set({
        pinnedNoteId: noteId,
        pipWindow: pipWin,
      });
      return true;
    } catch {
      toast.error('Không thể mở cửa sổ ghim nổi trên Desktop. Hãy thử nhấn lại nút ghim.', {
        id: 'desktop-pip-error',
      });
      return false;
    }
  },

  unpinDesktopNote: () => {
    activeFlushHandler?.();
    const win = get().pipWindow;
    teardownPipListeners();
    set({ pipWindow: null, pinnedNoteId: null });
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // ignore
      }
    }
  },

  returnToBuyo: () => {
    const targetId = get().pinnedNoteId;
    get().unpinDesktopNote();
    if (typeof window !== 'undefined') {
      try {
        window.focus();
      } catch {
        // ignore
      }
    }
    if (targetId) {
      useNoteStore.getState().openNote(targetId);
    }
  },
}));

export function useDesktopPinnedNote() {
  const pinnedNoteId = useDesktopPinnedNoteStore((s) => s.pinnedNoteId);
  const pipWindow = useDesktopPinnedNoteStore((s) => s.pipWindow);
  const unlockedNoteIds = useDesktopPinnedNoteStore((s) => s.unlockedNoteIds);
  const pinNoteToDesktop = useDesktopPinnedNoteStore((s) => s.pinNoteToDesktop);
  const unpinDesktopNote = useDesktopPinnedNoteStore((s) => s.unpinDesktopNote);
  const returnToBuyo = useDesktopPinnedNoteStore((s) => s.returnToBuyo);

  return {
    isSupported: isDocumentPipSupported(),
    pinnedNoteId,
    pipWindow,
    unlockedNoteIds,
    pinNoteToDesktop,
    unpinDesktopNote,
    returnToBuyo,
  };
}
