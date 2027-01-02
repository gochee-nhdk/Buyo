import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useDeferredValue } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { createPortal } from 'react-dom';
import { buildSafeZaloUrl, cn } from '@/lib/utils';
import { toSafeHttpHref } from '@/lib/sanitizeHtml';
import { motionTokens, useReducedMotion } from '@/lib/motion';
import { getMotionScrollBehavior } from '@/lib/reducedMotion';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import {
  SFDocument,
  SFPlus,
  SFXmark,
  SFTrash,
  SFSquareOnSquare,
  SFCheckmark,
  SFCheckmarkSquare,
  SFSquareAndPencil,
  SFClock,
  SFBell,
  SFPhoto,
  SFPhotoBadgePlus,
  SFArrowDownToLine,
  SFChevronLeft,
  SFChevronRight,
  SFWandAndSparkles,
  SFSparkles,
  SFListBullet,
  SFListNumber,
  SFTextQuote,
  SFCheckmarkCircle,
  SFCheckmarkCircleFill,
  SFExclamationmarkCircle,
  SFBriefcase,
  SFDocumentOnDocument,
  SFGlobe,
  SFLock,
  SFLockOpen,
  SFPaperclip,
  SFArrowClockwise,
  SFEnvelope,
  SFGearshape,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowDownRightAndArrowUpLeft,
  SFMicrophone,
  SFMicrophoneFill,
  SFCameraFill,
  AppleNotesBadge,
  ZaloLogo,
} from '@/components/ui/AppleIcon';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { useNoteStore } from '@/stores/note-store';
import { QuickNoteItem, NoteImageAttachment } from '@/types/workspace';
import { reminderService, playAppleChime } from '@/services/reminderService';
import {
  copyImageToClipboard,
  InlineImageUnsupportedError,
} from '@/services/noteImageService';
import {
  IMAGE_FILE_ACCEPT,
  DOCUMENT_FILE_ACCEPT,
  partitionImageSelection,
  partitionDocumentSelection,
  isImageFile,
} from './quick-note/quickNoteMediaValidation';
import { QuickNoteVoiceBar } from './quick-note/QuickNoteVoiceBar';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import { useKeyboardSafeEntrance, useMobileVisualViewport } from '@/hooks/useMobileVisualViewport';
import type { LiveTextStatus } from '@/components/notes/LiveTextOverlay';
const QuickNoteCameraModal = React.lazy(() =>
  import('./quick-note/QuickNoteCameraModal').then((m) => ({ default: m.QuickNoteCameraModal }))
);
const QuickNoteImageLightbox = React.lazy(() =>
  import('./quick-note/QuickNoteImageLightbox').then((m) => ({ default: m.QuickNoteImageLightbox }))
);
import {
  SFListBulletClipboard,
  SFMessage,
  SFCalendar,
  SFFlag,
  SFPerson2,
  SFSunrise,
  SFTag,
  SFCart,
  SFArrowLeftArrowRight,
  SFLink,
  SFPhone,
  SFArrowUpRight,
} from 'sf-symbols-lib';
import type { NoteTemplateDraft } from './quick-note/NoteTemplatesModal';
const WritingToolDraftPanel = React.lazy(() =>
  import('./quick-note/WritingToolDraftPanel').then((m) => ({ default: m.WritingToolDraftPanel }))
);
const FilePreviewLightbox = React.lazy(() =>
  import('./quick-note/FilePreviewLightbox').then((m) => ({ default: m.FilePreviewLightbox }))
);
const NoteTemplatesModal = React.lazy(() =>
  import('./quick-note/NoteTemplatesModal').then((m) => ({ default: m.NoteTemplatesModal }))
);
const QuickNoteLockScreen = React.lazy(() =>
  import('./quick-note/QuickNoteLockScreen').then((m) => ({ default: m.QuickNoteLockScreen }))
);
const QuickNotePinModals = React.lazy(() =>
  import('./quick-note/QuickNotePinModals').then((m) => ({ default: m.QuickNotePinModals }))
);
const QuickNoteReminderModals = React.lazy(() =>
  import('./quick-note/QuickNoteReminderModals').then((m) => ({ default: m.QuickNoteReminderModals }))
);
import { NoteBackgroundPicker } from './quick-note/NoteBackgroundPicker';
import { QuickNoteModeSwitcher } from './quick-note/QuickNoteModeSwitcher';
import { NoteEditorHydrationCache, NoteEditorDomCache } from './quick-note/noteEditorHydration';
import { QuickNoteListDisclosureButton, NoteListDisclosureSlot, QuickNoteSidebar } from './quick-note/QuickNoteSidebar';
import { useSidebarMotion } from '@/lib/sidebarMotion';
import {
  formatNoteForZaloMessage,
  getTemplatesForMode,
  loadCustomNoteTemplates,
  saveCustomNoteTemplate,
  deleteCustomNoteTemplate,
  type QuickNoteTemplate,
  type QuickNoteTemplateIcon,
  type ZaloMessageStyle,
} from './quick-note/noteTemplates';

const preloadImageEditorModal = () => import('@/components/notes/ImageEditorModal');
const ImageEditorModal = React.lazy(() =>
  preloadImageEditorModal().then((m) => ({ default: m.ImageEditorModal }))
);
import { tryCalculateInlineMath } from '@/services/mathNotesService';
import type { WritingToolAction } from '@/services/writingToolsService';

let liveTextServicePromise: Promise<typeof import('@/services/liveTextService')> | null = null;
const loadLiveTextService = () => {
  if (!liveTextServicePromise) {
    liveTextServicePromise = import('@/services/liveTextService');
  }
  return liveTextServicePromise;
};
const triggerPrefetchImagesLiveText = (
  images: Array<{ id: string; url: string }>,
  options?: { immediate?: boolean }
) => {
  if (images.length === 0) return;
  void loadLiveTextService()
    .then((m) => m.prefetchImagesLiveText(images, options))
    .catch(() => {});
};
import { attachmentService, type StoredAttachment } from '@/services/attachmentService';
import { prepareNoteImageRepresentation } from '@/services/noteImageOriginal';
import { CloseButton } from '@/components/ui/close-button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import toast from 'react-hot-toast';

import {
  bindNoteImageElements,
  deleteNoteImageById,
  isRenderableNoteImageUrl,
  noteImageById,
  updateNoteImageById,
} from './quick-note/noteImageIdentity';
import {
  COLOR_MAP,
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
  NOTE_CANVAS_ELEVATED_SURFACE,
  NOTE_CANVAS_ELEVATED_DOCK,
  NOTE_CANVAS_ELEVATED_CHIP,
  type ChecklistRow,
  toDatetimeLocal,
  formatReminderBadge,
  playPopSound,
  cleanChecklistText,
  formatWritingToolResultHtml,
  formatWritingToolPlainText,
  convertTextToNoteBlocks,
  getStrictSelectionLineRects,
  generateInlineImageHtml,
  generateFileCardHtml,
  ensureHtml,
  extractPlainText,
  matchesNoteSearch,
  isWritingDraftContextCurrent,
} from './quick-note/noteHelpers';
import { computeSelectionToolbarGeometry, type ToolbarGeometry } from './quick-note/selectionToolbarGeometry';
import {
  NOTE_TEXT_COLORS,
  NOTE_TEXT_COLOR_MAP,
  type NoteTextColorId,
  type NoteSmartEntityType,
  type EditorActiveFormats,
  DEFAULT_EDITOR_ACTIVE_FORMATS,
  areEditorFormatsEqual,
  syncActiveFormatsFromSelection,
  applyNoteTextColor,
  linkifyEditorDomPreservingSelection,
  extractNoteActionEntities,
  isZaloEligiblePhone,
  normalizePhoneKey,
} from './quick-note/noteRichEntities';
import { detectMarkdown, convertMarkdownToNoteHtml } from './quick-note/noteMarkdown';
import { dataUrlToBlob } from './quick-note/documentParsers';
import type { OfficePreviewResult } from '@/services/officePreview/types';
import { isOfficePreviewableExtension } from '@/services/officePreview/officeSecurity';
import { isCurrentFileCard, removeOneFileCard } from './quick-note/fileCardIdentity';
import { clampChecklistScrollTop, getChecklistKeyboardScrollTop, getChecklistWheelPixels, revealChecklistControl, shouldScrollChecklistCanvas } from './quick-note/checklistScroll';
import { captureNoteMediaVanish, createMediaDeletionGate, persistNoteMediaRemoval, type MediaVanish, type MediaVanishKind } from './quick-note/noteMediaDeletionMotion';
import { logRecoveredError } from '@/lib/logger';

async function prepareNoteDocument(file: File, name = file.name, ext = name.split('.').pop()?.toLowerCase() || '') {
  const { record, sizeStr } = await attachmentService.prepareNoteAttachment(file, name);
  const occurrenceId = crypto.randomUUID();
  return { record, occurrenceId, html: generateFileCardHtml(record.id, name, ext, sizeStr, occurrenceId) };
}

// Every insertion represents its own occurrence, even for identical image bytes.
const prepareNoteImage = async (
  file: File,
  fallbackName: string,
): Promise<{ image?: NoteImageAttachment; original?: StoredAttachment; html: string; originalOnly: boolean; fileOccurrenceId?: string }> => {
  const name = file.name || fallbackName;
  try {
    // Keep all regular camera/BuyoBooth/import paths on the same HD preview
    // contract; their full delivered file remains the source of downloads.
    const { image, original } = await prepareNoteImageRepresentation(file, name, 'img_' + crypto.randomUUID());
    return { image, original, html: generateInlineImageHtml(image.url, name, image.id), originalOnly: false };
  } catch (err) {
    if (!(err instanceof InlineImageUnsupportedError)) throw err;
    const prepared = await prepareNoteDocument(file, name);
    return { html: prepared.html, original: prepared.record, originalOnly: true, fileOccurrenceId: prepared.occurrenceId };
  }
};

export const QuickNoteWindow: React.FC = () => {
  const {
    isOpen,
    activeNoteId,
    activeTextNoteId,
    activeChecklistId,
    requestedMode,
    clearRequestedMode,
    notes,
    loadNotes,
    closeNote,
    createNote,
    selectNote,
    updateNote,
    updateActiveNote,
    deleteNote,
    togglePinNote,
    changeColorNote,
    changeBackgroundStyleNote,
    changeNoteAppearanceNote,
  } = useNoteStore(
    useShallow((s) => ({
      isOpen: s.isOpen,
      activeNoteId: s.activeNoteId,
      activeTextNoteId: s.activeTextNoteId,
      activeChecklistId: s.activeChecklistId,
      requestedMode: s.requestedMode,
      clearRequestedMode: s.clearRequestedMode,
      notes: s.notes,
      loadNotes: s.loadNotes,
      closeNote: s.closeNote,
      createNote: s.createNote,
      selectNote: s.selectNote,
      updateNote: s.updateNote,
      updateActiveNote: s.updateActiveNote,
      deleteNote: s.deleteNote,
      togglePinNote: s.togglePinNote,
      changeColorNote: s.changeColorNote,
      changeBackgroundStyleNote: s.changeBackgroundStyleNote,
      changeNoteAppearanceNote: s.changeNoteAppearanceNote,
    }))
  );
  const reducedMotion = useReducedMotion();
  const windowPresence = useAnimatedPresence(isOpen, motionTokens.duration.exit);

  const [noteToDelete, setNoteToDelete] = useState<{ id: string; title: string } | null>(null);

  const [showSidebar, setShowSidebar] = useState(false);
  const sidebarPresence = useAnimatedPresence(showSidebar, motionTokens.duration.sidebar);
  const windowRef = useRef<HTMLDivElement>(null);
  const { capture: captureNoteSidebarMotion, cancel: cancelNoteSidebarMotion } =
    useSidebarMotion(windowRef, showSidebar, reducedMotion, isOpen);
  const noteListDisclosureRef = useRef<HTMLButtonElement>(null);
  const noteListFocusTargetRef = useRef<'open' | 'close' | null>(null);
  const openNoteList = useCallback(() => {
    captureNoteSidebarMotion();
    noteListFocusTargetRef.current = 'close';
    setShowSidebar(true);
  }, [captureNoteSidebarMotion]);
  const closeNoteList = useCallback(() => {
    captureNoteSidebarMotion();
    noteListFocusTargetRef.current = 'open';
    setShowSidebar(false);
  }, [captureNoteSidebarMotion]);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'note' | 'checklist'>('all');
  const [copied, setCopied] = useState(false);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [showZaloMenu, setShowZaloMenu] = useState(false);
  const zaloMenuPresence = useAnimatedPresence(showZaloMenu, 180);
  const [showTemplatesMenu, setShowTemplatesMenu] = useState(false);
  const templatesPresence = useAnimatedPresence(showTemplatesMenu, 180);
  const templatesMenuRef = useRef<HTMLDivElement>(null);
  const [customTemplates, setCustomTemplates] = useState<QuickNoteTemplate[]>(() => loadCustomNoteTemplates());
  const [showCustomTemplateModal, setShowCustomTemplateModal] = useState(false);
  const [templateDraft, setTemplateDraft] = useState<NoteTemplateDraft>({
    name: '',
    subtitle: '',
    noteType: 'note',
    title: '',
    bodyText: '',
  });
  const [editorMode, setEditorMode] = useState<'text' | 'checklist'>('text');
  const modeIntentRef = useRef<'text' | 'checklist'>('text');
  modeIntentRef.current = editorMode;
  const [pendingTextOwner, setPendingTextOwner] = useState<string | null>(null);

  // Main reminder modal state
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [reminderDate, setReminderDate] = useState('');
  const [reminderDesktop, setReminderDesktop] = useState(true);
  const [reminderEmail, setReminderEmail] = useState('');
  const [reminderNotifyEmail, setReminderNotifyEmail] = useState(true);
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);
  const [smtpStatus, setSmtpStatus] = useState<{ configured: boolean; smtpUser?: string | null; senderName?: string } | null>(null);
  const [showSmtpConfig, setShowSmtpConfig] = useState(false);
  const [smtpEmailInput, setSmtpEmailInput] = useState('');
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [isConfiguringSmtp, setIsConfiguringSmtp] = useState(false);

  // GPU FLIP refs for smooth 60-120 FPS compact/expanded window morph
  const compactMorphPrevRectRef = useRef<DOMRect | null>(null);
  const compactMorphAnimRef = useRef<Animation | null>(null);

  // Text color picker menus (Main toolbar + Floating selection toolbar)
  const [showToolbarColorMenu, setShowToolbarColorMenu] = useState(false);
  const toolbarColorPresence = useAnimatedPresence(showToolbarColorMenu, 180);
  const toolbarColorMenuRef = useRef<HTMLDivElement>(null);
  const toolbarColorTriggerRef = useRef<HTMLButtonElement>(null);
  const [showFloatingColorMenu, setShowFloatingColorMenu] = useState(false);
  const floatingColorPresence = useAnimatedPresence(showFloatingColorMenu, 180);
  const floatingColorMenuRef = useRef<HTMLDivElement>(null);
  const floatingSelectionToolbarRef = useRef<HTMLDivElement>(null);

  // Inline Smart Entity (Phone / Email / URL) Quick-Action Popover & copy feedback
  const [activeEntityPopover, setActiveEntityPopover] = useState<{
    type: NoteSmartEntityType;
    value: string;
    label: string;
    href: string;
    top: number;
    left: number;
    openUp: boolean;
  } | null>(null);
  const entityPopoverPresence = useAnimatedPresence(Boolean(activeEntityPopover), 160);
  const lastEntityPopoverRef = useRef<typeof activeEntityPopover>(null);
  if (activeEntityPopover) {
    lastEntityPopoverRef.current = activeEntityPopover;
  }
  const entityPopoverRef = useRef<HTMLDivElement>(null);
  const [copiedNoteEntityKey, setCopiedNoteEntityKey] = useState<string | null>(null);

  // Dedicated To-do item reminder modal state (Separate from note reminder modal)
  const [todoReminderTarget, setTodoReminderTarget] = useState<{
    lineIndex: number;
    taskId: string;
    taskText: string;
    reminderAt: string;
  } | null>(null);

  // Set of note IDs that have been unlocked in the current session
  const [unlockedNotePins, setUnlockedNotePins] = useState<Record<string,string>>({});
  const unlockedNoteIds = useMemo(() => notes.filter(note =>
    note.isLocked && Boolean(note.password) && unlockedNotePins[note.id] === note.password
  ).map(note => note.id), [notes, unlockedNotePins]);
  useLayoutEffect(() => {
    setUnlockedNotePins(previous => {
      const next = Object.fromEntries(Object.entries(previous).filter(([id,pin]) =>
        notes.some(note => note.id === id && note.isLocked && note.password === pin)));
      return Object.keys(next).length === Object.keys(previous).length ? previous : next;
    });
  }, [notes]);
  const forgetUnlockedNote = (id: string) => setUnlockedNotePins(previous => {
    const next = { ...previous };
    delete next[id];
    return next;
  });
  // 6-digit Passcode unlock state
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockShake, setUnlockShake] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  // 6-digit Passcode config & removal modal visibility
  const [showLockConfigModal, setShowLockConfigModal] = useState(false);
  const [showLockRemoveModal, setShowLockRemoveModal] = useState(false);
  const pinModalGuardRef = useRef<{ owner: string; mode: 'config' | 'remove' } | null>(null);

  const editorRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const checklistCanvasRef = useRef<HTMLDivElement>(null);
  const checklistViewportRef = useRef<HTMLDivElement>(null);
  const [checklistScrollWholeCanvas, setChecklistScrollWholeCanvas] = useState(false);
  const checklistScrollOwnerRef = useRef<HTMLDivElement | null>(null);
  const checklistOwnerNoteIdRef = useRef<string | null>(null);
  const checklistScrollAnchorRef = useRef<{ row: HTMLElement; offset: number } | null>(null);
  const pendingChecklistFocusRef = useRef<{ noteId: string; lineIndex: number } | null>(null);
  const mediaVanishLayerRef = useRef<HTMLDivElement>(null);
  const mediaDeletionGate = useRef(createMediaDeletionGate());
  const mediaVanishRef = useRef<MediaVanish | null>(null);
  const cancelMediaVanish = useCallback(() => {
    mediaVanishRef.current?.cancel();
    mediaVanishRef.current = null;
  }, []);
  const prepareMediaVanish = (source: HTMLElement | null, kind: MediaVanishKind) => {
    cancelMediaVanish();
    try {
      const visual = captureNoteMediaVanish(mediaVanishLayerRef.current, editorRef.current, source, kind, () => {
        mediaVanishRef.current = null;
      });
      mediaVanishRef.current = visual;
      return visual;
    } catch {
      // Animation is optional; an unsupported browser must not block deletion.
      return null;
    }
  };

  const [isWindowClosing, setIsWindowClosing] = useState(false);
  const closeWindowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isCompactWindow, setIsCompactWindow] = useState(false);
  // Restore focus after Escape or mobile selection. The disclosure itself
  // stays mounted in the same visual slot while the panel and editor move.
  useLayoutEffect(() => {
    if (!isOpen || isWindowClosing || isCompactWindow) {
      noteListFocusTargetRef.current = null;
      return;
    }
    const target = noteListFocusTargetRef.current;
    if (!target) return;
    const button = (target === 'close') === showSidebar ? noteListDisclosureRef.current : null;
    if (button) {
      noteListFocusTargetRef.current = null;
      button.focus({ preventScroll: true });
    }
  }, [isOpen, isWindowClosing, isCompactWindow, showSidebar, sidebarPresence.shouldRender]);
  const [compactPos, setCompactPos] = useState<{ x: number; y: number } | null>(null);
  const [windowSize, setWindowSize] = useState<{ width: number; height: number }>({
    width: 740,
    height: 580,
  });
  const [compactSize, setCompactSize] = useState<{ width: number; height: number }>({
    width: 380,
    height: 480,
  });
  const [isDraggingCompact, setIsDraggingCompact] = useState(false);
  const resizeRafRef = useRef<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const dragStartRef = useRef<{ startX: number; startY: number; posX: number; posY: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      if (closeWindowTimerRef.current) clearTimeout(closeWindowTimerRef.current);
    };
  }, []);

  const noteOpening = useNoteStore(s => s.loading || s.resolvingOpen);
  const resolvingNote = useNoteStore(s => s.resolvingOpen);
  const noteTransitionPending = resolvingNote || Boolean(requestedMode && requestedMode !== editorMode);
  const [isMobileScreen, setIsMobileScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const mobileViewport = useMobileVisualViewport(isMobileScreen && windowPresence.shouldRender);
  const keyboardInterruptedEntrance = useKeyboardSafeEntrance(windowPresence.shouldRender, Boolean(mobileViewport?.isKeyboardOpen));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileScreen(e.matches);
    setIsMobileScreen(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Dismiss Floating Selection Toolbar immediately whenever Quick Note closes, switches compact/expanded, switches mode, or window resizes
  useEffect(() => {
    const clearFloatingSelection = () => {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      setShowFloatingColorMenu(false);
    };
    if (!isOpen || isWindowClosing || editorMode !== 'text') {
      clearFloatingSelection();
      return;
    }
    clearFloatingSelection();
    window.addEventListener('resize', clearFloatingSelection);
    return () => {
      window.removeEventListener('resize', clearFloatingSelection);
    };
  }, [isOpen, isWindowClosing, isCompactWindow, editorMode, activeNoteId, isDraggingCompact, isResizing]);

  // Lock background page scroll on mobile while Quick Note sheet is open
  useEffect(() => {
    if (!isMobileScreen || !isOpen) return;
    return acquireBodyScrollLock();
  }, [isMobileScreen, isOpen]);


  // Auto-close Note Templates & Zalo Copy popovers when clicking outside or pressing Escape
  useEffect(() => {
    if (!showTemplatesMenu && !showZaloMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (templatesMenuRef.current && !templatesMenuRef.current.contains(e.target as Node)) {
        setShowTemplatesMenu(false);
        setShowZaloMenu(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowTemplatesMenu(false);
        setShowZaloMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showTemplatesMenu, showZaloMenu]);

  const handleToggleCompactMode = () => {
    cancelNoteSidebarMotion();
    if (!isMobileScreen) {
      compactMorphPrevRectRef.current = windowRef.current?.getBoundingClientRect() ?? null;
    }
    if (!isCompactWindow) {
      setIsCompactWindow(true);
      setShowSidebar(false);
      if (!compactPos) {
        setCompactPos({
          x: Math.max(16, window.innerWidth - compactSize.width - 24),
          y: Math.max(16, window.innerHeight - compactSize.height - 24),
        });
      }
    } else {
      setIsCompactWindow(false);
    }
  };

  // True GPU-composited FLIP morph when toggling between Compact and Expanded Quick Note window
  useLayoutEffect(() => {
    if (isMobileScreen || reducedMotion) {
      compactMorphPrevRectRef.current = null;
      compactMorphAnimRef.current?.cancel();
      compactMorphAnimRef.current = null;
      return;
    }
    const prev = compactMorphPrevRectRef.current;
    const el = windowRef.current;
    if (!prev || !el) return;
    compactMorphPrevRectRef.current = null;

    if (compactMorphAnimRef.current) {
      compactMorphAnimRef.current.cancel();
      compactMorphAnimRef.current = null;
    }

    const next = el.getBoundingClientRect();
    if (next.width <= 0 || next.height <= 0 || typeof el.animate !== 'function') return;

    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    const sx = prev.width / next.width;
    const sy = prev.height / next.height;

    const anim = el.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale3d(${sx}, ${sy}, 1)`, opacity: 0.96, transformOrigin: 'top left' },
        { transform: 'translate3d(0, 0, 0) scale3d(1, 1, 1)', opacity: 1, transformOrigin: 'top left' },
      ],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    compactMorphAnimRef.current = anim;
    const cleanup = () => {
      if (compactMorphAnimRef.current === anim) {
        compactMorphAnimRef.current = null;
      }
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
  }, [isCompactWindow, isMobileScreen, reducedMotion]);

  const handleCompactHeaderMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea')) return;
    // When in fixed main tab, dragging is locked to keep it firmly docked at the bottom-right corner.
    // Dragging is active when in compact window mode!
    if (!isCompactWindow) return;
    e.preventDefault();
    setIsDraggingCompact(true);
    const currentW = compactSize.width;
    const currentH = compactSize.height;
    const currentX = compactPos ? compactPos.x : Math.max(16, window.innerWidth - currentW - 24);
    const currentY = compactPos ? compactPos.y : Math.max(16, window.innerHeight - currentH - 24);
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      posX: currentX,
      posY: currentY,
    };

    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    // Disable CSS transitions immediately on DOM for 0ms drag latency
    if (windowRef.current) {
      windowRef.current.style.transition = 'none';
    }

    let finalX = currentX;
    let finalY = currentY;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!dragStartRef.current) return;
      const dx = moveEvent.clientX - dragStartRef.current.startX;
      const dy = moveEvent.clientY - dragStartRef.current.startY;
      const newX = Math.max(8, Math.min(window.innerWidth - 180, dragStartRef.current.posX + dx));
      const newY = Math.max(8, Math.min(window.innerHeight - 80, dragStartRef.current.posY + dy));
      finalX = newX;
      finalY = newY;

      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = requestAnimationFrame(() => {
        if (!windowRef.current) return;
        const newRight = Math.max(0, window.innerWidth - newX - currentW);
        const newBottom = Math.max(0, window.innerHeight - newY - currentH);
        windowRef.current.style.right = `${newRight}px`;
        windowRef.current.style.bottom = `${newBottom}px`;
      });
    };

    const handleMouseUp = () => {
      setIsDraggingCompact(false);
      dragStartRef.current = null;
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) {
        windowRef.current.style.transition = '';
      }
      setCompactPos({ x: finalX, y: finalY });
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      activePointerCleanupRef.current = null;
    };

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = () => {
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) windowRef.current.style.transition = '';
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  type ResizeDirection = 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se';

  const handleResizeStart = (e: React.MouseEvent, direction: ResizeDirection) => {
    cancelNoteSidebarMotion();
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = isCompactWindow ? compactSize.width : windowSize.width;
    const startH = isCompactWindow ? compactSize.height : windowSize.height;
    const currentW = isCompactWindow
      ? compactSize.width
      : (showSidebar ? Math.max(windowSize.width, 740) : windowSize.width);
    const currentPos = compactPos || {
      x: Math.max(16, window.innerWidth - currentW - 24),
      y: Math.max(16, window.innerHeight - (isCompactWindow ? compactSize.height : windowSize.height) - 24),
    };
    const startPosX = currentPos.x;
    const startPosY = currentPos.y;

    const minW = isCompactWindow ? 320 : 540;
    const minH = isCompactWindow ? 360 : 460;
    const fixedRight = startPosX + startW;
    const fixedBottom = startPosY + startH;
    const startRightPx = Math.max(0, window.innerWidth - fixedRight);
    const startBottomPx = Math.max(0, window.innerHeight - fixedBottom);

    // Global cursor lock & user select prevention during rapid resize
    const cursorMap: Record<ResizeDirection, string> = {
      n: 'ns-resize',
      s: 'ns-resize',
      w: 'ew-resize',
      e: 'ew-resize',
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
    };
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursorMap[direction];
    document.body.style.userSelect = 'none';

    // Disable CSS transitions on DOM node immediately for 0ms lag
    if (windowRef.current) {
      windowRef.current.style.transition = 'none';
    }

    let finalW = startW;
    let finalH = startH;
    let finalX = startPosX;
    let finalY = startPosY;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = requestAnimationFrame(() => {
        if (!windowRef.current) return;

        if (isCompactWindow) {
          let targetX = startPosX;
          let targetY = startPosY;
          let targetW = startW;
          let targetH = startH;
          let targetRightPx = startRightPx;
          let targetBottomPx = startBottomPx;

          // Horizontal expansion/shrinking
          if (direction === 'nw' || direction === 'w' || direction === 'sw') {
            targetX = Math.max(8, Math.min(fixedRight - minW, startPosX + dx));
            targetW = fixedRight - targetX;
            targetRightPx = startRightPx; // Right edge is mathematically fixed!
          } else if (direction === 'ne' || direction === 'e' || direction === 'se') {
            targetW = Math.max(minW, Math.min(window.innerWidth - startPosX - 16, startW + dx));
            targetRightPx = Math.max(0, window.innerWidth - (targetX + targetW));
          }

          // Vertical expansion/shrinking
          if (direction === 'nw' || direction === 'n' || direction === 'ne') {
            targetY = Math.max(8, Math.min(fixedBottom - minH, startPosY + dy));
            targetH = fixedBottom - targetY;
            targetBottomPx = startBottomPx; // Bottom edge is mathematically fixed!
          } else if (direction === 'sw' || direction === 's' || direction === 'se') {
            targetH = Math.max(minH, Math.min(window.innerHeight - startPosY - 16, startH + dy));
            targetBottomPx = Math.max(0, window.innerHeight - (targetY + targetH));
          }

          finalW = targetW;
          finalH = targetH;
          finalX = targetX;
          finalY = targetY;

          // DIRECT DOM MUTATION: 0ms delay, 120 FPS hardware acceleration, zero React re-renders during drag
          windowRef.current.style.width = `${targetW}px`;
          windowRef.current.style.height = `${targetH}px`;
          windowRef.current.style.right = `${targetRightPx}px`;
          windowRef.current.style.bottom = `${targetBottomPx}px`;
        } else {
          // Docked window pinned to bottom-right (right: 0, bottom: 0)
          let targetW = startW;
          let targetH = startH;

          if (direction === 'nw' || direction === 'w' || direction === 'sw') {
            targetW = Math.max(minW, Math.min(window.innerWidth - 16, startW - dx));
          }
          if (direction === 'nw' || direction === 'n' || direction === 'ne') {
            targetH = Math.max(minH, Math.min(window.innerHeight - 16, startH - dy));
          }

          finalW = targetW;
          finalH = targetH;

          windowRef.current.style.width = `${targetW}px`;
          windowRef.current.style.height = `${targetH}px`;
        }
      });
    };

    const onMouseUp = () => {
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) {
        windowRef.current.style.transition = '';
      }
      setIsResizing(false);
      if (isCompactWindow) {
        setCompactSize({ width: finalW, height: finalH });
        setCompactPos({ x: finalX, y: finalY });
      } else {
        setWindowSize({ width: finalW, height: finalH });
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      activePointerCleanupRef.current = null;
    };

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = () => {
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) windowRef.current.style.transition = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // Local drafts for instant typing, smooth Vietnamese Telex / IME & zero cursor jumping
  const [localTitle, setLocalTitle] = useState('');
  const [localContent, setLocalContent] = useState(''); // Content cho chế độ text
  const [localChecklist, setLocalChecklist] = useState(''); // Content riêng cho checklist
  const localTitleRef = useRef('');
  const localContentRef = useRef('');
  const localChecklistRef = useRef(''); // Ref riêng cho checklist
  const activeNoteIdRef = useRef<string | null>(null);
  const [hydratedDraftOwner, setHydratedDraftOwner] = useState<string | null>(null);
  const editorHydration = useRef(new NoteEditorHydrationCache());
  const editorDomCache = useRef(new NoteEditorDomCache());
  const creatingNewNoteRef = useRef<symbol | null>(null);
  const [createdTitleFocusId, setCreatedTitleFocusId] = useState<string | null>(null);
  const lastEditorRangeRef = useRef<Range | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const charCountSpanRef = useRef<HTMLSpanElement | null>(null);
  const [hiddenZaloPhones] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('buyo_hidden_zalo_phones_v1');
      if (!raw) return new Set<string>();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set<string>();
    } catch {
      return new Set<string>();
    }
  });

  // Image, Camera & Voice Dictation states
  const [showImagePickerMenu, setShowImagePickerMenu] = useState(false);
  const imagePickerPresence = useAnimatedPresence(showImagePickerMenu, motionTokens.duration.exit);
  const imagePickerMenuRef = useRef<HTMLDivElement>(null);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dropOverlayPresence = useAnimatedPresence(isDraggingFile, motionTokens.duration.exit);
  const [lightboxImage, setLightboxImage] = useState<NoteImageAttachment | null>(null);
  const lightboxOwnerNoteIdRef = useRef<string | null>(null);
  const currentLightboxImageIdRef = useRef<string | null>(null);
  currentLightboxImageIdRef.current = lightboxImage?.id ?? null;
  const lightboxPresence = useAnimatedPresence(Boolean(lightboxImage), 220);
  const lastLightboxImageRef = useRef<NoteImageAttachment | null>(null);
  if (lightboxImage) {
    lastLightboxImageRef.current = lightboxImage;
  }
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isLightboxPanning, setIsLightboxPanning] = useState(false);
  const [isEditingImage, setIsEditingImage] = useState(false);

  // Dismiss iOS/Android virtual keyboard whenever Image Lightbox or Image Editor opens
  useEffect(() => {
    if (!lightboxImage && !isEditingImage) return;
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [lightboxImage, isEditingImage]);
  const [hasOpenedImageEditor, setHasOpenedImageEditor] = useState(false);
  const [hasOpenedFilePreview, setHasOpenedFilePreview] = useState(false);
  const [hasOpenedTemplateModal, setHasOpenedTemplateModal] = useState(false);
  const [hasOpenedCameraModal, setHasOpenedCameraModal] = useState(false);
  const [hasOpenedReminderModals, setHasOpenedReminderModals] = useState(false);
  const [hasOpenedPinModals, setHasOpenedPinModals] = useState(false);

  useEffect(() => {
    if ((showReminderModal || Boolean(todoReminderTarget)) && !hasOpenedReminderModals) {
      setHasOpenedReminderModals(true);
    }
  }, [showReminderModal, todoReminderTarget, hasOpenedReminderModals]);

  useEffect(() => {
    if ((showLockConfigModal || showLockRemoveModal) && !hasOpenedPinModals) {
      setHasOpenedPinModals(true);
    }
  }, [showLockConfigModal, showLockRemoveModal, hasOpenedPinModals]);

  useEffect(() => {
    if (isEditingImage && !hasOpenedImageEditor) {
      setHasOpenedImageEditor(true);
    }
  }, [isEditingImage, hasOpenedImageEditor]);

  useEffect(() => {
    if (showCustomTemplateModal && !hasOpenedTemplateModal) {
      setHasOpenedTemplateModal(true);
    }
  }, [showCustomTemplateModal, hasOpenedTemplateModal]);

  useEffect(() => {
    if (showCameraModal && !hasOpenedCameraModal) {
      setHasOpenedCameraModal(true);
    }
  }, [showCameraModal, hasOpenedCameraModal]);

  // Preload ImageEditorModal chunk & pre-warm Offline OCR worker as soon as Lightbox opens
  useEffect(() => {
    if (!lightboxImage) return;
    void preloadImageEditorModal();
    void loadLiveTextService()
      .then((m) => m.warmupLiveTextWorker())
      .catch(() => {});
  }, [lightboxImage]);
  // Live Text (auto on-image selectable OCR) state
  const [liveTextEnabled, setLiveTextEnabled] = useState(true);
  const [liveTextHighlightAll, setLiveTextHighlightAll] = useState(false);
  const [liveTextRetryToken, setLiveTextRetryToken] = useState(0);
  const [liveTextCopied, setLiveTextCopied] = useState(false);
  const liveTextCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const [liveTextStatus, setLiveTextStatus] = useState<LiveTextStatus>({
    state: 'idle',
    fullText: '',
    lineCount: 0,
  });
  const [showOcrPanel, setShowOcrPanel] = useState(false);
  const ocrPanelPresence = useAnimatedPresence(showOcrPanel, 200);
  const [ocrDraftText, setOcrDraftText] = useState('');
  const ocrDraftDirtyRef = useRef(false);
  const ocrInitialTabSetRef = useRef(false);
  const [ocrInspectorTab, setOcrInspectorTab] = useState<'entities' | 'text'>('entities');
  const [ocrTextViewMode, setOcrTextViewMode] = useState<'lines' | 'edit'>('lines');
  const [ocrSearchQuery, setOcrSearchQuery] = useState('');
  const [copiedOcrKey, setCopiedOcrKey] = useState<string | null>(null);
  const copiedOcrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleOcrStatusChange = useCallback((next: LiveTextStatus) => {
    setLiveTextStatus(next);
    // A progressive update must not erase edits/search or jump tabs while the
    // user is reading first-pass text.
    if (!ocrDraftDirtyRef.current) setOcrDraftText(next.fullText || '');
    if (!ocrInitialTabSetRef.current && next.fullText.trim()) {
      ocrInitialTabSetRef.current = true;
      setOcrInspectorTab(next.smartChips?.length ? 'entities' : 'text');
    }
  }, []);

  const handleCopyOcrSnippet = async (value: string, key: string, toastLabel: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedOcrKey(key);
      toast.success(toastLabel, { id: 'ocr-snippet-copy' });
      if (copiedOcrTimerRef.current) clearTimeout(copiedOcrTimerRef.current);
      copiedOcrTimerRef.current = setTimeout(() => setCopiedOcrKey(null), 1500);
    } catch {
      toast.error('Không thể sao chép vào Clipboard.');
    }
  };
  const lightboxPanStartRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const [filePreviewModal, setFilePreviewModal] = useState<{
    fileId?: string;
    url: string;
    name: string;
    ext: string;
    size: string;
  } | null>(null);
  const lastFilePreviewModalRef = useRef<typeof filePreviewModal>(null);
  // The exact card clicked to open preview. Do not infer an occurrence by filename or URL.
  const filePreviewTargetRef = useRef<{ badge: HTMLElement; noteId: string } | null>(null);
  if (filePreviewModal) {
    lastFilePreviewModalRef.current = filePreviewModal;
  }
  const currentFilePreview = filePreviewModal || lastFilePreviewModalRef.current;
  useEffect(() => {
    if (filePreviewModal && !hasOpenedFilePreview) {
      setHasOpenedFilePreview(true);
    }
  }, [filePreviewModal, hasOpenedFilePreview]);
  // Preload FilePreviewLightbox chunk while Quick Note is open so the very first preview plays its full 120fps open spring
  useEffect(() => {
    if (!isOpen || hasOpenedFilePreview) return;
    const timer = window.setTimeout(() => {
      void import('./quick-note/FilePreviewLightbox');
    }, 400);
    return () => window.clearTimeout(timer);
  }, [isOpen, hasOpenedFilePreview]);
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [previewTextContent, setPreviewTextContent] = useState<string | null>(null);
  const [loadedPreviewSession, setLoadedPreviewSession] = useState<typeof filePreviewModal>(null);
  const [officePreview, setOfficePreview] = useState<OfficePreviewResult | null>(null);
  const [isSwitchingExcelSheet, setIsSwitchingExcelSheet] = useState(false);
  const excelSheetAbortRef = useRef<AbortController | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const reattachInputRef = useRef<HTMLInputElement>(null);
  const pendingReattachTargetRef = useRef<{ badge: HTMLElement; noteId: string; oldFileId: string; ext: string } | null>(null);
  const pendingAttachmentActionRef = useRef<Set<string>>(new Set());


  // AI Writing Tools states (In-place draft directly in active note)
  const [showWritingToolsMenu, setShowWritingToolsMenu] = useState(false);
  const [writingToolLoading, setWritingToolLoading] = useState(false);

  const [currentWritingAction, setCurrentWritingAction] = useState<WritingToolAction | null>(null);
  const [aiDraft, setAiDraft] = useState<{
    action: WritingToolAction;
    title: string;
    result: string;
    usedGemini: boolean;
    needsApiKey?: boolean;
    dictionaryOnly?: boolean;
    noteId: string;
    sourceHtml: string;
    isSelectionOnly: boolean;
    originalText: string;
  } | null>(null);
  const [aiDraftCopied, setAiDraftCopied] = useState(false);
  const [isDraftExpanded, setIsDraftExpanded] = useState(false);
  const savedSelectionRangeRef = useRef<Range | null>(null);
  const [selectionState, setSelectionState] = useState<{
    text: string;
    start: number;
    end: number;
  } | null>(null);
  const [toolbarCoords, setToolbarCoords] = useState<ToolbarGeometry | null>(null);
  const [selectionBounds, setSelectionBounds] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
    lineRects: Array<{ top: number; left: number; width: number; height: number }>;
  } | null>(null);
  const writingToolAbortControllerRef = useRef<AbortController | null>(null);
  const writingToolLoadingRef = useRef(false);
  writingToolLoadingRef.current = writingToolLoading;
  const aiDraftRef = useRef<any>(null);
  aiDraftRef.current = aiDraft;
  const [showFloatingAiMenu, setShowFloatingAiMenu] = useState(false);
  const floatingAiPresence = useAnimatedPresence(showFloatingAiMenu, 180);
  const floatingAiContainerRef = useRef<HTMLDivElement>(null);

  // Auto-close Floating Writing Tools menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!showFloatingAiMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (floatingAiContainerRef.current && !floatingAiContainerRef.current.contains(e.target as Node)) {
        setShowFloatingAiMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowFloatingAiMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showFloatingAiMenu]);
  // The floating toolbar belongs to an active note selection, not to the
  // global picker layer. Suppress it before a child surface can mount, and
  // stop selection/resize callbacks from recreating a stale portal.
  const selectionToolbarBlocked = Boolean(
    noteTransitionPending || showCameraModal || imagePickerPresence.shouldRender || lightboxPresence.shouldRender ||
    isEditingImage || filePreviewModal || showReminderModal || todoReminderTarget ||
    showLockConfigModal || showLockRemoveModal || showCustomTemplateModal ||
    noteToDelete || showSmtpConfig || showTemplatesMenu || showZaloMenu ||
    (showSidebar && isMobileScreen && !isCompactWindow)
  );
  const selectionToolbarBlockedRef = useRef(selectionToolbarBlocked);
  selectionToolbarBlockedRef.current = selectionToolbarBlocked;
  useLayoutEffect(() => {
    if (!selectionToolbarBlocked) return;
    setSelectionState(null);
    setToolbarCoords(null);
    setShowFloatingAiMenu(false);
    setShowFloatingColorMenu(false);
    if (!writingToolLoadingRef.current && !aiDraftRef.current) setSelectionBounds(null);
    const editor = editorRef.current;
    if (!editor) return;
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed &&
        editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) {
      // Keep the insertion point at the end of the selected text, never
      // replace a paragraph just because the user opened the camera.
      const range = selection.getRangeAt(0).cloneRange();
      range.collapse(false);
      lastEditorRangeRef.current = range;
      selection.removeAllRanges();
    } else if (lastEditorRangeRef.current && editor.contains(lastEditorRangeRef.current.commonAncestorContainer)) {
      lastEditorRangeRef.current.collapse(false);
    }
  }, [selectionToolbarBlocked]);

  const [mathAnimatedRowIndex, setMathAnimatedRowIndex] = useState<number | null>(null);

  // Auto-close Text Color pickers & Smart Entity popover on outside click or Escape
  useEffect(() => {
    if (!showToolbarColorMenu && !showFloatingColorMenu && !activeEntityPopover) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        showToolbarColorMenu &&
        toolbarColorMenuRef.current &&
        !toolbarColorMenuRef.current.contains(target) &&
        !(toolbarColorTriggerRef.current && toolbarColorTriggerRef.current.contains(target))
      ) {
        setShowToolbarColorMenu(false);
      }
      if (showFloatingColorMenu && floatingColorMenuRef.current && !floatingColorMenuRef.current.contains(target)) {
        setShowFloatingColorMenu(false);
      }
      if (
        activeEntityPopover &&
        entityPopoverRef.current &&
        !entityPopoverRef.current.contains(target) &&
        !(target instanceof HTMLElement && target.closest('a.apple-note-entity'))
      ) {
        setActiveEntityPopover(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToolbarColorMenu(false);
        setShowFloatingColorMenu(false);
        setActiveEntityPopover(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showToolbarColorMenu, showFloatingColorMenu, activeEntityPopover]);

  // Reset color pickers & entity popover cleanly when switching note or mode
  useEffect(() => {
    setShowToolbarColorMenu(false);
    setShowFloatingColorMenu(false);
    setActiveEntityPopover(null);
    setActiveFormats((prev) =>
      areEditorFormatsEqual(prev, DEFAULT_EDITOR_ACTIVE_FORMATS)
        ? prev
        : DEFAULT_EDITOR_ACTIVE_FORMATS
    );
  }, [activeNoteId, editorMode, isOpen]);

  // Active text formatting states for toolbar highlighting
  const [activeFormats, setActiveFormats] = useState<EditorActiveFormats>(DEFAULT_EDITOR_ACTIVE_FORMATS);

  // Initial load only if store is not yet hydrated by App boot
  useEffect(() => {
    if (useNoteStore.getState().notes.length === 0) {
      void loadNotes();
    }
  }, [loadNotes]);

  // One-time self-healing data repair: restore notes corrupted by old regex noteType bug
  useEffect(() => {
    if (notes.length > 0) {
      notes.forEach((n) => {
        if (
          n.noteType === 'checklist' &&
          (!n.checklistContent || !n.checklistContent.trim()) &&
          n.content &&
          n.content !== '<p><br></p>'
        ) {
          updateNote(n.id, { noteType: 'note' });
        }
      });
    }
  }, [notes, updateNote]);

  // Sync editorMode & sidebar typeFilter whenever openNote(id, mode) opens QuickNoteWindow from outside (e.g. TodayFocusStrip or reminders)
  useEffect(() => {
    if (!isOpen || !requestedMode) return;
    modeIntentRef.current = requestedMode;
    setEditorMode(requestedMode);
    setTypeFilter(requestedMode === 'checklist' ? 'checklist' : 'note');
    clearRequestedMode();
  }, [isOpen, requestedMode, activeNoteId, clearRequestedMode]);

  const activeNote = useMemo(() => {
    if (editorMode === 'checklist') {
      const checklistNotes = notes.filter((n) => n.noteType === 'checklist');
      if (activeChecklistId) {
        const found = checklistNotes.find((n) => n.id === activeChecklistId);
        if (found) return found;
      }
      if (activeNoteId) {
        const found = checklistNotes.find((n) => n.id === activeNoteId);
        if (found) return found;
      }
      return checklistNotes[0] || null;
    } else {
      const textNotes = notes.filter((n) => n.noteType !== 'checklist');
      if (activeTextNoteId) {
        const found = textNotes.find((n) => n.id === activeTextNoteId);
        if (found) return found;
      }
      if (activeNoteId) {
        const found = textNotes.find((n) => n.id === activeNoteId);
        if (found) return found;
      }
      return textNotes[0] || null;
    }
  }, [notes, activeTextNoteId, activeChecklistId, activeNoteId, editorMode]);
  const externalRevision = useNoteStore(state => activeNote ? state.noteRefreshRevisions[activeNote.id] ?? 0 : 0);
  const appliedExternalRevision = useRef<{id:string; revision:number}|null>(null);
  const persistedSaveStatus = useNoteStore((state) => activeNote ? state.noteSaveStatuses[activeNote.id] ?? 'saved' : 'saved');
  const saveStatus = persistedSaveStatus === 'saved' && (titleDebounceTimerRef.current || debounceTimerRef.current)
    ? 'dirty'
    : persistedSaveStatus;
  const isNoteLocked = Boolean(activeNote?.isLocked && !unlockedNoteIds.includes(activeNote?.id || ''));
  useLayoutEffect(() => {
    if (!isOpen || !activeNote || (!showLockConfigModal && !showLockRemoveModal)) {
      pinModalGuardRef.current = null;
      return;
    }
    const previous = pinModalGuardRef.current;
    if (previous && previous.owner !== activeNote.id) {
      pinModalGuardRef.current = null;
      setShowLockConfigModal(false);
      setShowLockRemoveModal(false);
      return;
    }
    pinModalGuardRef.current = {owner:activeNote.id,mode:showLockRemoveModal?'remove':'config'};
  }, [isOpen, activeNote?.id, showLockConfigModal, showLockRemoveModal]);

  const textModeOpening = Boolean(isOpen && editorMode === 'text' && !isNoteLocked && pendingTextOwner === activeNote?.id);
  useEffect(() => {
    if (!pendingTextOwner || isWindowClosing) return;
    if (!textModeOpening) {
      setPendingTextOwner(null);
      return;
    }
    // Give the selected tab and its spring a real frame before mounting a
    // large contentEditable tree. Rapid reversals cancel rather than replay.
    let nextFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      nextFrame = requestAnimationFrame(() => setPendingTextOwner(owner => owner === pendingTextOwner ? null : owner));
    });
    return () => { cancelAnimationFrame(firstFrame); if (nextFrame) cancelAnimationFrame(nextFrame); };
  }, [pendingTextOwner, textModeOpening, isWindowClosing]);

  // A file preview belongs to the note occurrence that opened it. Do not
  // retain a protected document on screen after a lock or a note switch.
  useLayoutEffect(() => {
    const target = filePreviewTargetRef.current;
    if (isNoteLocked && hasOpenedFilePreview) window.dispatchEvent(new Event('buyo:clear-office-preview'));
    if (!target || (!isNoteLocked && isOpen && target.noteId === activeNote?.id)) return;
    filePreviewTargetRef.current = null;
    lastFilePreviewModalRef.current = null;
    setFilePreviewModal(null);
    setLoadedPreviewSession(null);
    setOfficePreview(null);
    setPreviewBlobUrl(null);
    setPreviewTextContent(null);
    setIsPreviewFullscreen(false);
    if (hasOpenedFilePreview && !isNoteLocked) window.dispatchEvent(new Event('buyo:clear-office-preview'));
  }, [activeNote?.id, isNoteLocked, isOpen, hasOpenedFilePreview]);

  // Exactly one real vertical scrollbar, even if the keyboard or voice HUD
  // consumes nearly all the remaining space. Measure fixed chrome, not the
  // list's intrinsic height, so changing owners cannot oscillate.
  useLayoutEffect(() => {
    const canvas = checklistCanvasRef.current;
    const list = checklistViewportRef.current;
    if (!isOpen || isWindowClosing || isNoteLocked || editorMode !== 'checklist' || !canvas || !list) return;
    let raf: number | null = null;
    let disposed = false;
    const update = () => {
      if (disposed) return;
      const style = getComputedStyle(canvas);
      const number = (value: string) => Number.parseFloat(value) || 0;
      const padding = number(style.paddingTop) + number(style.paddingBottom);
      const fixedHeight = [...canvas.children].reduce((sum, child) => {
        if (child === list || !(child instanceof HTMLElement)) return sum;
        const childStyle = getComputedStyle(child);
        return childStyle.position === 'absolute' || childStyle.position === 'fixed' || childStyle.display === 'none'
          ? sum : sum + child.offsetHeight + number(childStyle.marginTop) + number(childStyle.marginBottom);
      }, 0);
      const next = shouldScrollChecklistCanvas(canvas.clientHeight, fixedHeight, padding);
      const owner = checklistScrollOwnerRef.current;
      if (owner && (next ? canvas : list) !== owner && owner.scrollTop > 1) {
        const ownerRect = owner.getBoundingClientRect();
        const row = [...list.querySelectorAll<HTMLElement>('[data-checklist-row]')].find((item) => item.getBoundingClientRect().bottom > ownerRect.top);
        checklistScrollAnchorRef.current = row ? { row, offset: row.getBoundingClientRect().top - ownerRect.top } : null;
      }
      setChecklistScrollWholeCanvas(next);
      const focused = document.activeElement;
      if (owner && focused instanceof HTMLElement && list.contains(focused)) revealChecklistControl(owner, focused);
    };
    const schedule = () => {
      if (disposed || raf !== null) return;
      raf = requestAnimationFrame(() => { raf = null; update(); });
    };
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    const observeChrome = () => {
      resizeObserver?.disconnect();
      resizeObserver?.observe(canvas);
      for (const child of canvas.children) if (child !== list) resizeObserver?.observe(child);
      schedule();
    };
    const mutationObserver = typeof MutationObserver !== 'undefined' ? new MutationObserver(observeChrome) : null;
    mutationObserver?.observe(canvas, { childList: true });
    observeChrome();
    update();
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      disposed = true;
      if (raf !== null) cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [isOpen, isWindowClosing, isNoteLocked, editorMode, activeNoteId, isCompactWindow, noteTransitionPending]);

  useLayoutEffect(() => {
    const list = checklistViewportRef.current;
    const canvas = checklistCanvasRef.current;
    const next = checklistScrollWholeCanvas ? canvas : list;
    if (!isOpen || isWindowClosing || isNoteLocked || editorMode !== 'checklist' || !list || !canvas || !next) {
      checklistScrollOwnerRef.current = null;
      checklistOwnerNoteIdRef.current = null;
      checklistScrollAnchorRef.current = null;
      pendingChecklistFocusRef.current = null;
      return;
    }
    const old = checklistScrollOwnerRef.current;
    const sameNote = checklistOwnerNoteIdRef.current === activeNoteId;
    checklistScrollOwnerRef.current = next;
    checklistOwnerNoteIdRef.current = activeNoteId;
    if (!sameNote) {
      if (old) old.scrollTop = 0;
      next.scrollTop = 0;
      pendingChecklistFocusRef.current = null;
    } else if (old && old !== next) {
      old.scrollTop = 0;
      next.scrollTop = 0;
      const anchor = checklistScrollAnchorRef.current;
      if (anchor && list.contains(anchor.row)) {
        const rect = next.getBoundingClientRect();
        const scale = rect.height / Math.max(1, next.clientHeight);
        if (scale > 0) next.scrollTop = clampChecklistScrollTop(next, (anchor.row.getBoundingClientRect().top - rect.top - anchor.offset) / scale);
      }
    }
    checklistScrollAnchorRef.current = null;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && list.contains(focused)) revealChecklistControl(next, focused);

  }, [isOpen, isWindowClosing, isNoteLocked, editorMode, checklistScrollWholeCanvas, activeNoteId, noteTransitionPending]);

  const focusPendingChecklistRow = useCallback(() => {
    const pending = pendingChecklistFocusRef.current;
    const list = checklistViewportRef.current;
    if (!pending || !list) return;
    if (pending.noteId !== activeNoteIdRef.current || pending.noteId !== checklistOwnerNoteIdRef.current) {
      pendingChecklistFocusRef.current = null;
      return;
    }
    const input = list.querySelector<HTMLInputElement>(`[data-checklist-line-index="${pending.lineIndex}"]`);
    if (!input) return;
    pendingChecklistFocusRef.current = null;
    input.focus({ preventScroll: true });
    if (checklistScrollOwnerRef.current) revealChecklistControl(checklistScrollOwnerRef.current, input);
  }, []);

  useLayoutEffect(() => {
    focusPendingChecklistRow();
  }, [focusPendingChecklistRow, localChecklist, activeNoteId]);

  const handleChecklistOwnerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const owner = checklistScrollOwnerRef.current;
    // Do not steal arrows, Home/End or Space from text inputs/checkboxes.
    if (!owner || event.target !== owner || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const top = getChecklistKeyboardScrollTop(event.key, owner, event.shiftKey);
    if (top === null) return;
    event.preventDefault();
    event.stopPropagation();
    owner.scrollTop = top;
  };

  useEffect(() => {
    if (!isOpen || isWindowClosing || isNoteLocked || editorMode !== 'checklist') return;
    const root = windowRef.current;
    if (!root) return;
    // Let wheel/trackpad scroll natively inside the real owner. Redirect a
    // vertical wheel over fixed Note chrome, and contain boundary events rather
    // than letting the dashboard behind the floating window move.
    const onWheel = (event: WheelEvent) => {
      const owner = checklistScrollOwnerRef.current;
      if (!owner || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      let node = event.target instanceof Element ? event.target : null;
      while (node && node !== root && node !== owner) {
        if (node instanceof HTMLElement) {
          const style = getComputedStyle(node);
          if ((/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) ||
              (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth)) return;
        }
        node = node.parentElement;
      }
      const delta = getChecklistWheelPixels(event.deltaY, event.deltaMode, owner.clientHeight);
      if (!delta) return;
      const next = clampChecklistScrollTop(owner, owner.scrollTop + delta);
      const hasRoom = delta > 0 ? owner.scrollTop < owner.scrollHeight - owner.clientHeight - 0.5 : owner.scrollTop > 0.5;
      if (node === owner && hasRoom) return;
      if (event.cancelable) event.preventDefault();
      if (node !== owner) owner.scrollTop = next;
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [isOpen, isWindowClosing, isNoteLocked, editorMode]);

  useLayoutEffect(() => {
    // Cancel the inert snapshot on privacy or context changes, never the save.
    return cancelMediaVanish;
  }, [activeNoteId, editorMode, isNoteLocked, isOpen, isWindowClosing, isCompactWindow, cancelMediaVanish]);

  // ──────── Ultra-fast memoized character count (zero DOM reflow) ────────
  const localCharCount = useMemo(() => {
    if (!localContent) return 0;
    return localContent
      .replace(/data:[^"'\s)]+/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z0-9#]+;/gi, ' ')
      .trim().length;
  }, [localContent]);

  // ──────── Helper: Chèn HTML trực tiếp vào khung soạn thảo tại con trỏ (hoặc cuối ghi chú nếu chưa click vào note) ────────
  const insertHtmlIntoEditor = useCallback((html: string, options?: { skipSave?: boolean }) => {
    const targetEl = editorRef.current;
    if (!targetEl) return '';

    // Sanitize injected HTML to prevent XSS execution
    const safeHtml = sanitizeNoteHTML(html);

    // Xác định vùng chọn / con trỏ TRƯỚC khi focus (vì focus() tự đặt con trỏ về đầu nếu chưa từng click)
    let savedRange: Range | null = null;
    const currentSel = window.getSelection();
    if (
      document.activeElement === targetEl &&
      currentSel &&
      currentSel.rangeCount > 0 &&
      targetEl.contains(currentSel.anchorNode)
    ) {
      savedRange = currentSel.getRangeAt(0).cloneRange();
    } else if (
      lastEditorRangeRef.current &&
      targetEl.contains(lastEditorRangeRef.current.startContainer) &&
      targetEl.contains(lastEditorRangeRef.current.endContainer)
    ) {
      savedRange = lastEditorRangeRef.current.cloneRange();
    }

    const isEmptyEditableBlock = (el: Node | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.tagName !== 'P' && el.tagName !== 'DIV') return false;
      if (el.querySelector('.apple-file-attachment, .apple-img-wrapper, img')) return false;
      return (el.textContent || '').replace(/\u200B|\u00A0/g, '').trim().length === 0;
    };

    const tempContainer = document.createElement('div');
    tempContainer.innerHTML = sanitizeNoteHTML(safeHtml);
    const insertedCards = Array.from(
      tempContainer.querySelectorAll<HTMLElement>('.apple-file-attachment, .apple-img-wrapper')
    );
    const endsWithMedia = Boolean(
      tempContainer.lastElementChild?.querySelector('.apple-file-attachment, .apple-img-wrapper')
    );

    const frag = document.createDocumentFragment();
    let node: ChildNode | null;
    let lastNode: ChildNode | null = null;
    while ((node = tempContainer.firstChild)) {
      lastNode = frag.appendChild(node);
    }

    // Add exactly ONE trailing blank line after the whole batch (never between items)
    let trailingBlock: HTMLParagraphElement | null = null;
    if (endsWithMedia) {
      trailingBlock = document.createElement('p');
      trailingBlock.appendChild(document.createElement('br'));
      lastNode = frag.appendChild(trailingBlock);
    }

    if (savedRange) {
      targetEl.focus();
      const anchorNode = savedRange.startContainer;
      const anchorEl = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
      const insideCard = anchorEl?.closest('.apple-file-attachment, .apple-img-wrapper');

      let directBlock: HTMLElement | null = anchorEl instanceof HTMLElement ? anchorEl : null;
      while (directBlock && directBlock.parentElement !== targetEl) {
        directBlock = directBlock.parentElement;
      }

      if (insideCard) {
        const cardBlock =
          insideCard.parentElement && insideCard.parentElement.parentElement === targetEl
            ? insideCard.parentElement
            : null;
        if (cardBlock) {
          if (isEmptyEditableBlock(cardBlock.nextElementSibling)) {
            cardBlock.nextElementSibling?.remove();
          }
          cardBlock.after(frag);
        } else {
          savedRange.setStartAfter(insideCard);
          savedRange.collapse(true);
          savedRange.insertNode(frag);
        }
      } else if (directBlock && isEmptyEditableBlock(directBlock)) {
        directBlock.replaceWith(frag);
      } else if (
        directBlock &&
        (directBlock.tagName === 'P' || directBlock.tagName === 'DIV') &&
        savedRange.collapsed
      ) {
        const tailRange = document.createRange();
        tailRange.selectNodeContents(directBlock);
        tailRange.setStart(savedRange.endContainer, savedRange.endOffset);
        const isAtBlockEnd = tailRange.toString().replace(/\u200B/g, '').trim().length === 0;
        if (isAtBlockEnd) {
          directBlock.after(frag);
        } else {
          savedRange.insertNode(frag);
        }
      } else {
        if (!savedRange.collapsed) {
          const cloned = savedRange.cloneContents();
          if (cloned.querySelector('.apple-file-attachment, .apple-img-wrapper')) {
            savedRange.collapse(false);
          } else {
            savedRange.deleteContents();
          }
        }
        savedRange.insertNode(frag);
      }

      const selAfter = window.getSelection();
      if (selAfter) {
        const caretRange = document.createRange();
        if (trailingBlock) {
          caretRange.setStart(trailingBlock, 0);
          caretRange.collapse(true);
        } else if (lastNode) {
          caretRange.setStartAfter(lastNode);
          caretRange.collapse(true);
        }
        selAfter.removeAllRanges();
        selAfter.addRange(caretRange);
        lastEditorRangeRef.current = caretRange.cloneRange();
      }
    } else {
      // Strip redundant trailing empty <p><br></p> so consecutive drops stack tightly without blank lines
      while (
        targetEl.lastChild &&
        ((targetEl.lastChild.nodeType === Node.TEXT_NODE &&
          !(targetEl.lastChild.textContent || '').trim()) ||
          isEmptyEditableBlock(targetEl.lastChild))
      ) {
        targetEl.lastChild.remove();
      }
      targetEl.appendChild(frag);
      lastEditorRangeRef.current = null;
      requestAnimationFrame(() => {
        if (targetEl) {
          targetEl.scrollTop = targetEl.scrollHeight;
        }
      });
    }

    // Snapshot clean HTML BEFORE applying transient spring entrance classes.
    // The new snapshot already includes every pending typed character. An older
    // debounce must not later overwrite this image/file/voice insertion.
    const updated = targetEl.innerHTML;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // Trigger 120fps GPU-only staggered Apple spring entrance on newly inserted attachments
    if (insertedCards.length > 0) {
      insertedCards.forEach((card, idx) => {
        const delayMs = Math.min(idx * 38, 190);
        card.style.setProperty('--apple-enter-delay', `${delayMs}ms`);
        card.classList.add('apple-attachment-entering');
        const cleanup = () => {
          card.classList.remove('apple-attachment-entering');
          card.style.removeProperty('--apple-enter-delay');
        };
        card.addEventListener('animationend', cleanup, { once: true });
        window.setTimeout(cleanup, 480 + delayMs);
      });
    }

    setLocalContent(updated);
    localContentRef.current = updated;
    if (!options?.skipSave && activeNoteIdRef.current) {
      void updateNote(activeNoteIdRef.current, { content: updated }).catch(() => {});
    }
    return updated;
  }, [updateNote]);

  // ──────── Image, Camera, File & Voice Dictation Handlers ────────
  const mediaOpen = isOpen && !noteTransitionPending;
  const mediaContextRef = useRef({ noteId: activeNote?.id, mode: editorMode, locked: isNoteLocked, isOpen: mediaOpen, epoch: 0 });
  const previousMediaContext = mediaContextRef.current;
  const mediaContextChanged = previousMediaContext.noteId !== activeNote?.id || previousMediaContext.mode !== editorMode ||
    previousMediaContext.locked !== isNoteLocked || previousMediaContext.isOpen !== mediaOpen;
  mediaContextRef.current = { noteId: activeNote?.id, mode: editorMode, locked: isNoteLocked, isOpen: mediaOpen, epoch: previousMediaContext.epoch + Number(mediaContextChanged) };
  const isMediaTarget = (noteId: string, epoch: number) => {
    const context = mediaContextRef.current;
    return !useNoteStore.getState().resolvingOpen && context.epoch === epoch && context.noteId === noteId && activeNoteIdRef.current === noteId &&
      context.mode === 'text' && !context.locked && context.isOpen && !!editorRef.current;
  };
  const rollbackImageInsertion = (noteId: string, beforeHtml: string, insertedHtml: string, inserted: NoteImageAttachment[], fileOccurrences: string[] = []) => {
    const editor = editorRef.current;
    if (activeNoteIdRef.current !== noteId || !editor) return;
    const records = useNoteStore.getState().notes.find(note => note.id === noteId)?.images ?? [];
    const normalize = (html: string) => sanitizeNoteHTML(ensureHtml(html, [...records, ...inserted]));
    let restored: string;
    if (normalize(localContentRef.current) === normalize(insertedHtml)) {
      restored = sanitizeNoteHTML(beforeHtml);
    } else {
      // Hydration can normalize HTML during a slow write. Remove only the
      // exact staged occurrences, keeping unrelated typing and existing media.
      const ids = new Set(inserted.map(image => image.id));
      const doc = new DOMParser().parseFromString(editor.innerHTML, 'text/html');
      for (const image of doc.querySelectorAll('img[data-image-id]')) {
        if (!ids.has(image.getAttribute('data-image-id') || '')) continue;
        const node = image.closest('.apple-img-wrapper') || image;
        const parent = node.parentElement;
        node.remove();
        if (parent?.tagName === 'P' && !parent.textContent?.trim() && !parent.children.length) parent.remove();
      }
      const occurrenceIds = new Set(fileOccurrences);
      for (const card of doc.querySelectorAll('.apple-file-attachment[data-file-occurrence-id]')) {
        if (!occurrenceIds.has(card.getAttribute('data-file-occurrence-id') || '')) continue;
        const parent = card.parentElement;
        card.remove();
        if (parent?.tagName === 'P' && !parent.textContent?.trim() && !parent.children.length) parent.remove();
      }
      restored = sanitizeNoteHTML(doc.body.innerHTML);
    }
    const hadPending = Boolean(debounceTimerRef.current);
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = null;
    editor.innerHTML = sanitizeNoteHTML(restored);
    setLocalContent(restored);
    localContentRef.current = restored;
    syncPlaceholderVisibility(restored);
    if (hadPending && restored !== normalize(beforeHtml)) void updateNote(noteId, { content: restored }).catch(() => {});
  };
  const handleInsertImageFiles = useCallback(
    async (files: File[]) => {
      if (!files.length || !activeNote || isNoteLocked) return false;
      const targetNoteId = activeNote.id;
      const epoch = mediaContextRef.current.epoch;
      if (editorMode === 'checklist') {
        toast('Chế độ To-do chỉ quản lý việc cần làm, vui lòng chuyển sang Ghi chú để chèn hình ảnh.', { id: 'note-img-mode' });
        return false;
      }

      const { validImages, rejectedNames } = partitionImageSelection(files);
      if (rejectedNames.length > 0) {
        toast.error('Nút Chèn ảnh chỉ nhận tệp hình ảnh (PNG, JPG, WebP, HEIC...).', { id: 'note-img-reject' });
      }
      if (validImages.length === 0) return false;

      try {
        const newAttachments: NoteImageAttachment[] = [];
          const originals: StoredAttachment[] = [];
        const fileOccurrences: string[] = [];
        let combinedHtml = '';

        const originalOnlyNames: string[] = [];
        for (let i = 0; i < validImages.length; i += 1) {
          const file = validImages[i];
          const prepared = await prepareNoteImage(file, `Anh_${i + 1}.jpg`);
          if (prepared.image) newAttachments.push(prepared.image);
          if (prepared.original) originals.push(prepared.original);
          if (prepared.fileOccurrenceId) fileOccurrences.push(prepared.fileOccurrenceId);
          if (prepared.originalOnly) originalOnlyNames.push(file.name);
          combinedHtml += prepared.html;
        }

        if (combinedHtml && isMediaTarget(targetNoteId, epoch) && editorRef.current) {
          const beforeHtml = editorRef.current.innerHTML;
          const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
          const currentImages = useNoteStore.getState().notes.find((note) => note.id === targetNoteId)?.images || [];
          const nextImages = [...currentImages, ...newAttachments];

          try {
            await updateNote(targetNoteId, { content: updatedHtml, images: nextImages }, undefined, originals);
          } catch (error) {
            rollbackImageInsertion(targetNoteId, beforeHtml, updatedHtml, newAttachments, fileOccurrences);
            throw error;
          }

          triggerPrefetchImagesLiveText(
            newAttachments.map((a) => ({ id: a.id, url: a.url })),
            { immediate: true }
          );

          if (originalOnlyNames.length) toast(`Đã lưu tệp gốc (không hiển thị nội tuyến): ${originalOnlyNames.join(', ')}`, { id: 'note-image-original-only', duration: 5000 });
          playAppleChime();
          return true;
        }
        return false;
      } catch (err: any) {
        toast.error(err.message || 'Lỗi khi nạp ảnh', { id: 'note-img-process' });
        return false;
      }
    },
    [activeNote, editorMode, isNoteLocked, insertHtmlIntoEditor, updateNote, triggerPrefetchImagesLiveText]
  );

  const handlePickImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    try {
      await handleInsertImageFiles(files);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const cameraTargetNoteRef = useRef<string | null>(null);
  const nativeCameraTargetNoteRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen || isNoteLocked || editorMode !== 'text' ||
      (cameraTargetNoteRef.current && cameraTargetNoteRef.current !== activeNoteId)) {
      cameraTargetNoteRef.current = null;
      setShowCameraModal(false);
    }
    if (!isOpen || isNoteLocked || editorMode !== 'text' ||
      (nativeCameraTargetNoteRef.current && nativeCameraTargetNoteRef.current !== activeNoteId)) {
      nativeCameraTargetNoteRef.current = null;
    }
  }, [isOpen, isNoteLocked, editorMode, activeNoteId]);

  const handleNativeCamera = () => {
    const context = mediaContextRef.current;
    if (!context.noteId || !context.isOpen || context.locked || context.mode !== 'text' || !cameraInputRef.current) return;
    nativeCameraTargetNoteRef.current = context.noteId;
    cameraInputRef.current.click();
  };

  const handleNativeCameraCaptured = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    const targetNoteId = nativeCameraTargetNoteRef.current;
    nativeCameraTargetNoteRef.current = null;
    // A system camera can return later, after note selection changes. Never
    // attach its result to a different, locked, checklist, or closed note.
    const context = mediaContextRef.current;
    try {
      if (!files.length) return;
      if (!targetNoteId || targetNoteId !== activeNoteIdRef.current || context.noteId !== targetNoteId ||
          context.mode !== 'text' || context.locked || !context.isOpen) {
        toast.error('Ghi chú đã thay đổi. Ảnh camera chưa được chèn để tránh lưu nhầm.');
        return;
      }
      await handleInsertImageFiles(files);
    } finally {
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleTriggerCamera = () => {
    if (!activeNoteIdRef.current || isNoteLocked || editorMode !== 'text') return;
    setShowImagePickerMenu(false);
    // Mobile can now use the same grid/lighting/quality UI as desktop, with
    // an explicit native camera fallback available for browser/device limits.
    if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
      cameraTargetNoteRef.current = activeNoteIdRef.current;
      setShowCameraModal(true);
    } else {
      handleNativeCamera();
    }
  };

  // Strictly non-image document attachments (PDF, Word, Excel, ZIP, Text, etc.)
  const handlePickFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0 || !activeNote || isNoteLocked) return;
    const targetNoteId = activeNote.id;
    const epoch = mediaContextRef.current.epoch;

    if (editorMode === 'checklist') {
      toast('Chế độ To-do chỉ quản lý việc cần làm, vui lòng chuyển sang Ghi chú để đính kèm tệp tin.', { id: 'note-file-mode' });
      return;
    }

    const { validDocuments, rejectedImages } = partitionDocumentSelection(files);
    if (rejectedImages.length > 0) {
      toast.error('Nút Đính kèm file chỉ nhận tài liệu (PDF, Word, Excel, ZIP...). Vui lòng dùng nút Chèn ảnh cho hình ảnh.', { id: 'note-file-reject-img' });
    }
    if (validDocuments.length === 0) {
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
      return;
    }

    try {
      let combinedHtml = '';
      const originals: StoredAttachment[] = [];
      const fileOccurrences: string[] = [];
      for (let i = 0; i < validDocuments.length; i += 1) {
        const file = validDocuments[i];
        const prepared = await prepareNoteDocument(file);
        originals.push(prepared.record);
        fileOccurrences.push(prepared.occurrenceId);
        combinedHtml += prepared.html;
      }

      if (combinedHtml && isMediaTarget(targetNoteId, epoch) && editorRef.current) {
        const beforeHtml = editorRef.current.innerHTML;
        const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
        try {
          await updateNote(targetNoteId, { content: updatedHtml }, undefined, originals);
        } catch (error) {
          rollbackImageInsertion(targetNoteId, beforeHtml, updatedHtml, [], fileOccurrences);
          throw error;
        }
        playAppleChime();
      } else toast('Ghi chú đã thay đổi. Tệp chưa được đính kèm.', { id: 'note-file-cancelled' });
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi đính kèm tệp tin', { id: 'note-file-process' });
    } finally {
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
    }
  };

  const [showVoiceHud, setShowVoiceHud] = useState(false);
  const dictationModeRef = useRef<'text' | 'checklist' | null>(null);
  const dictationTargetNoteIdRef = useRef<string | null>(null);
  const handleVoiceTranscript = useCallback(
    (transcript: string) => {
      const clean = transcript.trim();
      if (!clean || !activeNoteIdRef.current || isNoteLocked || dictationTargetNoteIdRef.current !== activeNoteIdRef.current || dictationModeRef.current !== editorMode) return;
      if (editorMode === 'checklist') {
        const previousChecklist = localChecklistRef.current || '';
        const currentLines = previousChecklist ? previousChecklist.split('\n') : [];
        const appended = clean
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => `- [ ] ${s}`);
        const nextChecklist = [...currentLines, ...appended].join('\n');
        // Supersede the pending typed checklist snapshot with this newer one.
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        setLocalChecklist(nextChecklist);
        localChecklistRef.current = nextChecklist;
        const targetNoteId = activeNoteIdRef.current;
        void updateNote(targetNoteId, { checklistContent: nextChecklist }).catch(() => {
          if (activeNoteIdRef.current === targetNoteId && localChecklistRef.current === nextChecklist) {
            setLocalChecklist(previousChecklist);
            localChecklistRef.current = previousChecklist;
          }
        });
        return;
      }
      const escapedHtml = clean
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br />');
      // Dictation inserts text without replacing an accidentally selected paragraph.
      if (editorRef.current) {
        const selection = window.getSelection();
        if (selection?.rangeCount && editorRef.current.contains(selection.getRangeAt(0).commonAncestorContainer)) {
          const range = selection.getRangeAt(0).cloneRange();
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
          lastEditorRangeRef.current = range.cloneRange();
        } else if (lastEditorRangeRef.current && editorRef.current.contains(lastEditorRangeRef.current.commonAncestorContainer)) {
          lastEditorRangeRef.current.collapse(false);
        }
      }
      if (!editorRef.current) return;
      const before = localContentRef.current;
      const targetNoteId = activeNoteIdRef.current;
      const updated = insertHtmlIntoEditor(`${escapedHtml} `, { skipSave: true });
      void updateNote(targetNoteId, { content: updated }).catch(() => {
        if (activeNoteIdRef.current === targetNoteId && localContentRef.current === updated && editorRef.current) {
          editorRef.current.innerHTML = sanitizeNoteHTML(before);
          setLocalContent(before);
          localContentRef.current = before;
        }
      });
    },
    [editorMode, isNoteLocked, insertHtmlIntoEditor, updateNote]
  );

  const voiceDictation = useVoiceDictation({
    onFinalTranscript: handleVoiceTranscript,
    onError: (msg) => toast.error(msg, { id: 'quick-note-voice-err' }),
  });

  const handleVoiceStart = () => {
    if (isNoteLocked || !activeNoteIdRef.current || voiceDictation.hasRetryAudio) return;
    dictationTargetNoteIdRef.current = activeNoteIdRef.current;
    dictationModeRef.current = editorMode;
    setShowVoiceHud(true);
    voiceDictation.start();
  };
  const handleVoiceRetry = () => {
    // Retry only the original session; never retarget an old clip to a newly selected note.
    if (!isOpen || isNoteLocked || isCompactWindow || dictationTargetNoteIdRef.current !== activeNoteIdRef.current || dictationModeRef.current !== editorMode) {
      voiceDictation.cancel();
      return;
    }
    voiceDictation.retryAudio();
  };
  const handleVoiceCancel = useCallback(() => {
    dictationTargetNoteIdRef.current = null;
    dictationModeRef.current = null;
    voiceDictation.cancel();
    setShowVoiceHud(false);
  }, [voiceDictation.cancel]);
  const handleVoiceToggle = () => {
    if (voiceDictation.isListening || voiceDictation.isStarting) voiceDictation.stop();
    else if (!voiceDictation.isStopping && !voiceDictation.isTranscribingAi) handleVoiceStart();
  };

  // Note switch, lock, compact, mode change or close invalidate pending mic permissions,
  // recording callbacks and pending provider results without uploading private audio.
  useEffect(() => {
    if (!isOpen || isNoteLocked || isCompactWindow ||
      (dictationTargetNoteIdRef.current && (dictationTargetNoteIdRef.current !== activeNoteId || dictationModeRef.current !== editorMode))) {
      handleVoiceCancel();
    }
  }, [isOpen, activeNoteId, isNoteLocked, editorMode, isCompactWindow, handleVoiceCancel]);

  // Close image picker popover on outside click
  useEffect(() => {
    if (!showImagePickerMenu) return;
    const handleOutside = (ev: MouseEvent) => {
      if (imagePickerMenuRef.current && !imagePickerMenuRef.current.contains(ev.target as Node)) {
        setShowImagePickerMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showImagePickerMenu]);

  // ──────── Apple Intelligence Writing Tools (In-place Draft) ────────
  const handleCancelWritingTool = () => {
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
    }
    setWritingToolLoading(false);
    setCurrentWritingAction(null);
    toast.dismiss('ai-writing');
  };


  const handleApplyAiDraft = (mode: 'replace' | 'append') => {
    if (!aiDraft || aiDraft.dictionaryOnly) return;
    const editor = editorRef.current;
    const savedRange = savedSelectionRangeRef.current;
    if (
      !editor || !savedRange || editorMode !== 'text' ||
      !editor.contains(savedRange.commonAncestorContainer) ||
      !isWritingDraftContextCurrent(aiDraft, {
        noteId: activeNoteIdRef.current,
        sourceHtml: editor.innerHTML,
        selectedText: savedRange.toString(),
        locked: isNoteLocked,
      })
    ) {
      toast.error('Ghi chú hoặc vùng chọn đã thay đổi. Hãy chọn lại văn bản và tạo bản nháp mới.');
      handleDiscardAiDraft();
      return;
    }

    editor.focus();
    if (mode === 'replace') {
      // Replacing only the selected Range preserves unselected text (including
      // the prefix/suffix of a multi-paragraph selection). Never remove whole
      // blocks or overwrite the note if the selection is detached/stale.
      const fragment = document.createDocumentFragment();
      for (const [index, line] of aiDraft.result.split('\n').entries()) {
        if (index) fragment.appendChild(document.createElement('br'));
        fragment.appendChild(document.createTextNode(line));
      }
      savedRange.deleteContents();
      savedRange.insertNode(fragment);
    } else {
      // Insert complete formatted blocks below the selection, without changing
      // any original text or accidentally appending to another note.
      const fragment = document.createDocumentFragment();
      const separator = document.createElement('p');
      separator.appendChild(document.createElement('br'));
      fragment.appendChild(separator);
      for (const block of convertTextToNoteBlocks(aiDraft.result)) fragment.appendChild(block);
      let target: Node | null = savedRange.endContainer;
      while (target && target.parentNode !== editor) target = target.parentNode;
      if (target?.parentNode === editor) {
        editor.insertBefore(fragment, target.nextSibling);
      } else {
        editor.appendChild(fragment);
      }
    }
    const updated = editor.innerHTML;
    setLocalContent(updated);
    localContentRef.current = updated;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    void updateNote(aiDraft.noteId, { content: updated }).catch(() => {
      // Save state and error toast are handled by the note store.
    });

    playAppleChime();
    setAiDraft(null);
    setAiDraftCopied(false);
    setIsDraftExpanded(false);
    setSelectionState(null);
    setSelectionBounds(null);
    savedSelectionRangeRef.current = null;
  };

  const handleCopyAiDraft = async () => {
    if (!aiDraft) return;
    try {
      const plainText = formatWritingToolPlainText(aiDraft.result);
      const htmlText = formatWritingToolResultHtml(aiDraft.result, { forEditor: true });
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/plain': new Blob([plainText], { type: 'text/plain' }),
              'text/html': new Blob([htmlText], { type: 'text/html' }),
            }),
          ]);
        } catch {
          await navigator.clipboard.writeText(plainText);
        }
      } else {
        await navigator.clipboard.writeText(plainText);
      }
      setAiDraftCopied(true);
      playAppleChime();
      toast.success('Đã sao chép bản nháp AI vào bộ nhớ tạm!');
      setTimeout(() => setAiDraftCopied(false), 2000);
    } catch {
      toast.error('Không thể sao chép');
    }
  };

  const handleDiscardAiDraft = () => {
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    setAiDraft(null);
    setAiDraftCopied(false);
    setIsDraftExpanded(false);
    savedSelectionRangeRef.current = null;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionBounds(null);
    }
  };

  // Switch between Ghi chú (Notes) and To-do (Reminders) modules - 2 ngăn hoàn toàn độc lập
  const handleSwitchNoteMode = async (targetMode: 'note' | 'checklist') => {
    const isTargetChecklist = targetMode === 'checklist';
    const isCurrentChecklist = editorMode === 'checklist';
    if (isTargetChecklist === isCurrentChecklist) return;

    playPopSound();
    handleDiscardAiDraft();
    savePendingDraft(activeNoteIdRef.current);

    // Keep the mode, selected record and draft in the same urgent commit.
    // Draft ownership switches immediately; a heavy editor may mount after the selected tab paints.
    const candidates = notes.filter((n) => isTargetChecklist ? n.noteType === 'checklist' : n.noteType !== 'checklist');
    const preferredId = isTargetChecklist ? activeChecklistId : activeTextNoteId;
    const target = candidates.find((n) => n.id === preferredId) ?? candidates[0];
    const targetId = target?.id;
    setPendingTextOwner(!isTargetChecklist && target && !target.isLocked &&
      (target.content.length >= 24_000 || (target.images?.length ?? 0) >= 6) ? target.id : null);
    modeIntentRef.current = isTargetChecklist ? 'checklist' : 'text';
    setEditorMode(modeIntentRef.current);
    setTypeFilter(isTargetChecklist ? 'checklist' : 'note');
    if (targetId) {
      selectNote(targetId);
    } else {
      // A missing in-memory compartment may already exist on disk while
      // startup hydration is pending. Share the authoritative open path and
      // its latest-intent/cross-tab creation guard, rather than creating a
      // second default here. Reversing mode cancels the pending open intent.
      activeNoteIdRef.current = null;
      useNoteStore.getState().openNote(undefined, modeIntentRef.current);
    }
  };

  // Web Crypto PBKDF2-SHA256 salted note password hashing (format: v2:<saltHex>:<hashHex>)
  const hashNotePasswordV2 = async (plainPin: string, existingSaltHex?: string): Promise<string> => {
    const saltHex =
      existingSaltHex ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(plainPin),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(`FM_NOTE_LOCK_V2::${saltHex}`),
        iterations: 100_000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    const hashHex = Array.from(new Uint8Array(derivedBits))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `v2:${saltHex}:${hashHex}`;
  };

  const verifyNotePassword = async (
    candidatePin: string,
    storedPassword?: string
  ): Promise<{ valid: boolean; needsUpgrade: boolean }> => {
    if (!storedPassword) return { valid: false, needsUpgrade: false };
    const timingSafeEqual = (a: string, b: string): boolean => {
      if (a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      }
      return diff === 0;
    };
    if (storedPassword.startsWith('v2:')) {
      const parts = storedPassword.split(':');
      if (parts.length !== 3 || !parts[1] || !parts[2]) {
        return { valid: false, needsUpgrade: false };
      }
      const computed = await hashNotePasswordV2(candidatePin, parts[1]);
      return { valid: timingSafeEqual(computed, storedPassword), needsUpgrade: false };
    }
    const valid = timingSafeEqual(candidatePin, storedPassword);
    return { valid, needsUpgrade: valid };
  };

  // Unlock active note with 6-digit PIN auto-verification
  const handleUnlockPasscodeChange = async (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 6);
    setUnlockPasscode(clean);
    if (unlockError) setUnlockError('');

    if (clean.length === 6 && activeNote) {
      const owner = activeNote.id;
      const { valid, needsUpgrade } = await verifyNotePassword(clean, activeNote.password);
      if (activeNoteIdRef.current !== owner || !useNoteStore.getState().isOpen) return;
      const latest = useNoteStore.getState().notes.find(note => note.id === owner);
      if (!latest?.isLocked || latest.password !== activeNote.password) return;
      if (valid) {
        let verifiedHash = activeNote.password!;
        if (needsUpgrade) {
          const upgradedHash = await hashNotePasswordV2(clean);
          if (activeNoteIdRef.current !== owner || !useNoteStore.getState().isOpen) return;
          try {
            await updateNote(owner, { password: upgradedHash }, {isLocked:true,password:activeNote.password});
            verifiedHash = upgradedHash;
          } catch { return; }
        }
        if (activeNoteIdRef.current !== owner || !useNoteStore.getState().isOpen ||
            useNoteStore.getState().notes.find(note => note.id === owner)?.password !== verifiedHash) return;
        // Pre-hydrate content synchronously before unlocking to prevent any blank renders
        const noteContent = activeNote.content || '';
        const html = editorHydration.current.prepare(activeNote.id, noteContent, activeNote.images, false);
        setLocalContent(html);
        localContentRef.current = html;

        setUnlockedNotePins(prev => ({...prev,[owner]:verifiedHash}));
        setUnlockPasscode('');
        setUnlockError('');
        playAppleChime();
      } else {
        setUnlockShake(true);
        setUnlockError('Mã PIN không đúng. Vui lòng thử lại!');
        setTimeout(() => {
          setUnlockShake(false);
          setUnlockPasscode('');
          setUnlockError('');
          const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
          input?.focus();
        }, 500);
      }
    }
  };

  // Lock active note back
  const handleLockActiveNoteImmediately = () => {
    if (!activeNote) return;
    forgetUnlockedNote(activeNote.id);
  };

  const handleOpenLockConfig = () => {
    setShowReminderModal(false);
    setShowFloatingAiMenu(false);
    setShowLockConfigModal(true);
  };

  // Save new 6-digit lock passcode
  const handleSaveLockPassword = async (owner: string, customPass = '', customConfirm = ''): Promise<boolean> => {
    const scope = pinModalGuardRef.current;
    if (!scope || scope.owner !== owner || scope.mode !== 'config' || activeNote?.id !== owner) return false;
    if (activeNote.isLocked && !unlockedNoteIds.includes(owner)) {
      toast.error('Ghi chú đang bị khóa. Bạn phải mở khóa trước khi đổi mã PIN!');
      return false;
    }
    const cleanPass = customPass.replace(/\D/g, '');
    const cleanConfirm = customConfirm.replace(/\D/g, '');
    if (cleanPass.length !== 6 || cleanPass !== cleanConfirm) {
      toast.error('Mã PIN hoặc mã xác nhận không hợp lệ', { id: 'note-lock-err' });
      return false;
    }
    try {
      const hashedPassword = await hashNotePasswordV2(cleanPass);
      if (pinModalGuardRef.current !== scope || useNoteStore.getState().activeNoteId !== owner || !useNoteStore.getState().isOpen) return false;
      await updateNote(owner, { isLocked: true, password: hashedPassword }, {
        isLocked: Boolean(activeNote.isLocked), password: activeNote.password,
      });
      if (pinModalGuardRef.current === scope) {
        setUnlockedNotePins(prev => ({...prev,[owner]:hashedPassword}));
        setShowLockConfigModal(false);
      }
      playAppleChime();
      toast.success('Đã cài mật khẩu 6 số bảo vệ ghi chú thành công!', { id: 'note-lock-set' });
      return true;
    } catch {
      toast.error('Không thể lưu mã PIN. Vui lòng thử lại.', {id:'note-lock-err'});
      return false;
    }
  };

  const handleRemoveNoteLock = async (owner: string, verifiedHash?: string): Promise<boolean> => {
    const scope = pinModalGuardRef.current;
    if (!scope || scope.owner !== owner || scope.mode !== 'remove' ||
        useNoteStore.getState().activeNoteId !== owner || !useNoteStore.getState().isOpen || !verifiedHash) return false;
    try {
      await updateNote(owner, {isLocked:false,password:''}, {isLocked:true,password:verifiedHash});
      forgetUnlockedNote(owner);
      if (pinModalGuardRef.current === scope) setShowLockRemoveModal(false);
      return true;
    } catch {
      toast.error('Không thể gỡ mã PIN. Vui lòng xác thực lại.', {id:'note-pin-remove-err'});
      return false;
    }
  };


  const handleEditorSelect = useCallback(() => {
    if (selectionToolbarBlockedRef.current || !editorRef.current || !canvasRef.current) return;
    // A document selection can survive focus moving into a modal. Never
    // resurrect the formatting portal for an inactive editor.
    const focused = document.activeElement;
    if (!editorRef.current.contains(focused) && !floatingSelectionToolbarRef.current?.contains(focused)) {
      setSelectionState(null); setToolbarCoords(null);
      setShowFloatingAiMenu(false); setShowFloatingColorMenu(false);
      return;
    }
    const sel = window.getSelection();
    const isInsideEditor = Boolean(
      sel && sel.rangeCount > 0 && sel.anchorNode && sel.focusNode && editorRef.current.contains(sel.anchorNode) && editorRef.current.contains(sel.focusNode)
    );

    if (isInsideEditor && sel) {
      try {
        lastEditorRangeRef.current = sel.getRangeAt(0).cloneRange();
      } catch {
        // ignore detached range errors
      }
      const nextFormats = syncActiveFormatsFromSelection(sel, editorRef.current);
      setActiveFormats((prev) => (areEditorFormatsEqual(prev, nextFormats) ? prev : nextFormats));
    } else {
      setActiveFormats((prev) =>
        areEditorFormatsEqual(prev, DEFAULT_EDITOR_ACTIVE_FORMATS)
          ? prev
          : DEFAULT_EDITOR_ACTIVE_FORMATS
      );
    }

    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      setShowFloatingColorMenu(false);
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }
    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    if (!editorRef.current.contains(anchor) || !editorRef.current.contains(focus)) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      setShowFloatingColorMenu(false);
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }
    const text = sel.toString();
    if (!text.trim()) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      setShowFloatingColorMenu(false);
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }

    try {
      const range = sel.getRangeAt(0);
      const selectedLines = Array.from(range.getClientRects());
      if (selectedLines.length) {
        const noteRect = windowRef.current?.getBoundingClientRect();
        const editorRect = editorRef.current.getBoundingClientRect();
        const vv = window.visualViewport;
        const viewportRect = { top: vv?.offsetTop ?? 0, left: vv?.offsetLeft ?? 0,
          bottom: (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight),
          right: (vv?.offsetLeft ?? 0) + (vv?.width ?? window.innerWidth) };
        // Use per-line rectangles intersected with the *scrolling editor*, the
        // note window and the actual visual viewport. DOM Range bounds extend
        // above/below the visible editor for long or scrolled selections.
        const layout = noteRect && computeSelectionToolbarGeometry(editorRect, noteRect, viewportRect, selectedLines);
        if (!layout) {
          setSelectionState(null); setToolbarCoords(null); setShowFloatingAiMenu(false); setShowFloatingColorMenu(false);
          return;
        }
        if (layout.maxMenuHeight < 40) {
          setShowFloatingAiMenu(false); setShowFloatingColorMenu(false);
        }
        setToolbarCoords(layout);
        setSelectionState({ text, start: 0, end: text.length });
        return;
      }
    } catch (err) { logRecoveredError('QuickNoteWindow', err); }

    setSelectionState(null);
    setToolbarCoords(null);
    setShowFloatingAiMenu(false);
    setShowFloatingColorMenu(false);
    if (!writingToolLoadingRef.current && !aiDraftRef.current) {
      setSelectionBounds(null);
    }
  }, []);

  // Recompute once per frame, including editor-only resize/scroll and mobile
  // visualViewport movement; never use a stale document Range as a fixed anchor.
  useEffect(() => {
    if (!isOpen || isWindowClosing || editorMode !== 'text' || isNoteLocked || isDraggingCompact || isResizing || selectionToolbarBlocked) return;
    let frame: number | null = null;
    const handleReposition = (event?: Event) => {
      if (event?.target instanceof Node && floatingSelectionToolbarRef.current?.contains(event.target)) return;
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => { frame = null; handleEditorSelect(); });
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => handleReposition()) : null;
    if (editorRef.current) observer?.observe(editorRef.current);
    if (windowRef.current) observer?.observe(windowRef.current);
    document.addEventListener('selectionchange', handleReposition);
    document.addEventListener('focusin', handleReposition);
    window.addEventListener('scroll', handleReposition, { capture: true, passive: true });
    window.addEventListener('resize', handleReposition, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('scroll', handleReposition, { passive: true });
    vv?.addEventListener('resize', handleReposition, { passive: true });
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener('selectionchange', handleReposition);
      document.removeEventListener('focusin', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      vv?.removeEventListener('scroll', handleReposition);
      vv?.removeEventListener('resize', handleReposition);
    };
  }, [isOpen, isWindowClosing, editorMode, isNoteLocked, isDraggingCompact, isResizing, activeNoteId, selectionToolbarBlocked, handleEditorSelect]);



  const handleApplyFormat = (
    format: 'bold' | 'italic' | 'underline' | 'strike' | 'bullet' | 'number' | 'h1' | 'h2' | 'h3',
    source: 'toolbar' | 'floating' = 'floating'
  ) => {
    const targetEl = editorRef.current;
    if (!targetEl) return;
    if (source === 'toolbar') {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingColorMenu(false);
      setShowFloatingAiMenu(false);
    }
    targetEl.focus();

    switch (format) {
      case 'bold':
        document.execCommand('bold', false);
        break;
      case 'italic':
        document.execCommand('italic', false);
        break;
      case 'underline':
        document.execCommand('underline', false);
        break;
      case 'strike':
        document.execCommand('strikeThrough', false);
        break;
      case 'bullet':
        document.execCommand('insertUnorderedList', false);
        break;
      case 'number':
        document.execCommand('insertOrderedList', false);
        break;
      case 'h1': {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (el?.closest('h1')) {
          document.execCommand('formatBlock', false, '<p>'); // toggle off
        } else {
          document.execCommand('formatBlock', false, '<h1>');
          const headingNode = (window.getSelection()?.anchorNode as Element)?.closest?.('h1') || (window.getSelection()?.anchorNode?.parentElement?.closest?.('h1'));
          headingNode?.querySelectorAll('b, strong').forEach((bNode) => {
            bNode.replaceWith(...Array.from(bNode.childNodes));
          });
        }
        break;
      }
      case 'h2': {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (el?.closest('h2')) {
          document.execCommand('formatBlock', false, '<p>'); // toggle off
        } else {
          document.execCommand('formatBlock', false, '<h2>');
          const headingNode = (window.getSelection()?.anchorNode as Element)?.closest?.('h2') || (window.getSelection()?.anchorNode?.parentElement?.closest?.('h2'));
          headingNode?.querySelectorAll('b, strong').forEach((bNode) => {
            bNode.replaceWith(...Array.from(bNode.childNodes));
          });
        }
        break;
      }
      case 'h3': {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (el?.closest('h3')) {
          document.execCommand('formatBlock', false, '<p>'); // toggle off
        } else {
          document.execCommand('formatBlock', false, '<h3>');
          const headingNode = (window.getSelection()?.anchorNode as Element)?.closest?.('h3') || (window.getSelection()?.anchorNode?.parentElement?.closest?.('h3'));
          headingNode?.querySelectorAll('b, strong').forEach((bNode) => {
            bNode.replaceWith(...Array.from(bNode.childNodes));
          });
        }
        break;
      }
    }

    // Refresh active formatting state immediately
    const nextFormats = syncActiveFormatsFromSelection(window.getSelection(), targetEl);
    setActiveFormats((prev) => (areEditorFormatsEqual(prev, nextFormats) ? prev : nextFormats));

    const updatedHtml = targetEl.innerHTML;
    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    if (source !== 'toolbar') {
      // Re-anchor floating selection toolbar after block/heading reflow so it never overlaps enlarged H1-H3 lines
      requestAnimationFrame(() => {
        handleEditorSelect();
      });
    }
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const targetNoteId = activeNoteIdRef.current;
    if (targetNoteId) useNoteStore.getState().markNoteDirty(targetNoteId);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (targetNoteId) void updateNote(targetNoteId, { content: updatedHtml }).catch(() => {});
    }, 300);
    playPopSound();
  };

  const handleApplyTextColor = (colorId: NoteTextColorId) => {
    const targetEl = editorRef.current;
    if (!targetEl) return;
    targetEl.focus();

    applyNoteTextColor(targetEl, colorId);
    setActiveFormats((prev) => ({ ...prev, textColor: colorId }));
    setShowToolbarColorMenu(false);
    setShowFloatingColorMenu(false);

    const updatedHtml = targetEl.innerHTML;
    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const targetNoteId = activeNoteIdRef.current;
    if (targetNoteId) useNoteStore.getState().markNoteDirty(targetNoteId);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (targetNoteId) void updateNote(targetNoteId, { content: updatedHtml }).catch(() => {});
    }, 300);
    playPopSound();
  };

  const handleCopyNoteEntity = useCallback(async (value: string, key: string, message: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedNoteEntityKey(key);
      toast.success(message, { duration: 1500 });
      playPopSound();
      window.setTimeout(() => {
        setCopiedNoteEntityKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      toast.error('Không thể sao chép vào bộ nhớ tạm');
    }
  }, []);

  const syncSmartEntitiesInEditor = useCallback(() => {
    if (useNoteStore.getState().resolvingOpen) return;
    const targetEl = editorRef.current;
    if (!targetEl) return;
    const hydrated = lastHydratedRef.current;
    if (hydrated?.editor === targetEl && hydrated.id === activeNoteIdRef.current &&
      hydrated.html === localContentRef.current && !debounceTimerRef.current) return;
    const mutated = linkifyEditorDomPreservingSelection(targetEl);
    if (!mutated) return;
    const updatedHtml = targetEl.innerHTML;
    localContentRef.current = updatedHtml;
    setLocalContent(updatedHtml);
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const targetNoteId = activeNoteIdRef.current;
    if (targetNoteId) useNoteStore.getState().markNoteDirty(targetNoteId);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (targetNoteId) void updateNote(targetNoteId, { content: updatedHtml }).catch(() => {});
    }, 300);
  }, [updateNote]);

  const handleExecuteSelectedWritingTool = async (action: WritingToolAction) => {
    // Cancel any previous in-flight Writing Tools request cleanly
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
    }
    setAiDraft(null);
    setAiDraftCopied(false);
    if (!selectionState || !selectionState.text.trim()) return;
    const targetText = selectionState.text.trim();
    savedSelectionRangeRef.current = null;
    const sourceEditor = editorRef.current;
    const sourceNoteId = activeNoteIdRef.current;
    const sourceHtml = sourceEditor?.innerHTML;
    if (!sourceEditor || !sourceNoteId || sourceHtml == null || isNoteLocked) return;

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current?.contains(sel.anchorNode) && canvasRef.current) {
      const range = sel.getRangeAt(0);
      savedSelectionRangeRef.current = range.cloneRange();
      const selRect = range.getBoundingClientRect();
      const canvasRect = canvasRef.current.getBoundingClientRect();
      const lineRects = getStrictSelectionLineRects(range, canvasRect, sourceEditor.getBoundingClientRect());
      let minLeft = selRect.left - canvasRect.left;
      let maxRight = selRect.right - canvasRect.left;
      let minTop = selRect.top - canvasRect.top;
      let maxBottom = selRect.bottom - canvasRect.top;

      if (lineRects.length > 0) {
        minLeft = Math.min(...lineRects.map((r) => r.left));
        maxRight = Math.max(...lineRects.map((r) => r.left + r.width));
        minTop = Math.min(...lineRects.map((r) => r.top));
        maxBottom = Math.max(...lineRects.map((r) => r.top + r.height));
      }

      setSelectionBounds({
        top: minTop,
        bottom: maxBottom,
        left: minLeft,
        right: maxRight,
        width: Math.max(20, maxRight - minLeft),
        height: Math.max(16, maxBottom - minTop),
        lineRects,
      });
    }

    const selectedRange = savedSelectionRangeRef.current;
    if (!selectedRange || !sourceEditor.contains(selectedRange.commonAncestorContainer) || selectedRange.toString().trim() !== targetText) {
      toast.error('Vùng chọn đã thay đổi. Vui lòng chọn lại văn bản.');
      return;
    }
    const controller = new AbortController();
    writingToolAbortControllerRef.current = controller;

    setWritingToolLoading(true);
    setCurrentWritingAction(action);
    setShowFloatingAiMenu(false);
    toast.loading('AI Writing Tool đang tạo bản nháp...', { id: 'ai-writing' });
    try {
      const { runWritingTool } = await import('@/services/writingToolsService');
      const result = await runWritingTool(targetText, action, controller.signal);
      if (controller.signal.aborted || activeNoteIdRef.current !== sourceNoteId || editorRef.current?.innerHTML !== sourceHtml) {
        toast.dismiss('ai-writing');
        return;
      }
      playAppleChime();
      const title =
        action === 'summarize'
          ? 'Tóm tắt đoạn văn bản'
          : action === 'keypoints'
          ? 'Rút ra các ý chính'
          : action === 'professional'
          ? 'Viết lại chuyên nghiệp'
          : action === 'concise'
          ? 'Viết ngắn gọn, súc tích'
          : action === 'proofread'
          ? 'Sửa chính tả & câu từ'
          : action === 'expand'
          ? 'Mở rộng & phát triển ý'
          : action === 'action_items'
          ? 'Liệt kê công việc cần làm'
          : action === 'translate_en'
          ? 'Dịch sang tiếng Anh'
          : 'Dịch sang tiếng Việt';
      setAiDraft({
        action,
        title,
        result: result.result,
        usedGemini: result.usedGemini,
        needsApiKey: result.needsApiKey,
        dictionaryOnly: !result.usedGemini && (action === 'translate_en' || action === 'translate_vi'),
        noteId: sourceNoteId,
        sourceHtml,
        isSelectionOnly: true,
        originalText: targetText,
      });
      toast.dismiss('ai-writing');
      if (result.usedFallbackKey) {
        toast(`Đã tự động chuyển sang khóa dự phòng (${result.usedKeyName || 'Khóa phụ'}) để tiếp tục!`, {
          id: 'ai-fallback-notify',
          duration: 4000,
        });
      }
    } catch (err: any) {
      if (err.name === 'AbortError' || err.message?.includes('aborted') || controller.signal.aborted) {
        return;
      }
      toast.error(err.message || 'Không thể xử lý văn bản', { id: 'ai-writing' });
    } finally {
      if (writingToolAbortControllerRef.current === controller) {
        writingToolAbortControllerRef.current = null;
        setWritingToolLoading(false);

        setCurrentWritingAction(null);
      }
    }
  };

  // Close AI Draft on Escape
  useEffect(() => {
    if (!aiDraft) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAiDraft(null);
        setAiDraftCopied(false);
        savedSelectionRangeRef.current = null;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [aiDraft]);

  const handleDeleteImage = async (imageId?: string, _imageUrl?: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!activeNote || isNoteLocked || !imageId || activeNoteIdRef.current !== activeNote.id) return;
    const targetNoteId = activeNote.id;
    const release = mediaDeletionGate.current.enter(targetNoteId);
    if (!release) return;
    const editor = editorRef.current;
    let visual: MediaVanish | null = null;
    try {
      const sourceHtml = editor?.innerHTML ?? localContentRef.current ?? activeNote.content ?? '';
      const doc = new DOMParser().parseFromString(sourceHtml, 'text/html');
      const images = useNoteStore.getState().notes.find((n) => n.id === targetNoteId)?.images || [];
      bindNoteImageElements(doc, images);
      const image = [...doc.querySelectorAll('img')].find((img) => img.getAttribute('data-image-id') === imageId);
      if (!image) {
        toast.error('Không tìm thấy đúng ảnh cần xóa. Vui lòng mở lại ghi chú.');
        return;
      }
      // Snapshot exactly the live occurrence selected for deletion, never one
      // with an identical URL. This snapshot is outside the saved note DOM.
      const liveImage = editor && [...editor.querySelectorAll<HTMLImageElement>('img')]
        .find((img) => img.getAttribute('data-image-id') === imageId);
      const liveWrapper = liveImage?.closest<HTMLElement>('.apple-img-wrapper') || liveImage || null;
      visual = prepareMediaVanish(liveWrapper, 'image');
      const wrapper = image.closest('.apple-img-wrapper') || image;
      const parent = wrapper.parentElement;
      wrapper.remove();
      if (parent?.tagName === 'P' && parent.children.length === 0 && !parent.textContent?.trim()) parent.remove();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const updatedHtml = sanitizeNoteHTML(doc.body.innerHTML);
      const updatedImages = deleteNoteImageById(images, imageId);
      if (editor) editor.innerHTML = sanitizeNoteHTML(updatedHtml);
      setLocalContent(updatedHtml);
      localContentRef.current = updatedHtml;
      syncPlaceholderVisibility(updatedHtml);
      await persistNoteMediaRemoval(
        () => updateNote(targetNoteId, { images: updatedImages, content: updatedHtml }),
        visual,
        () => {
          if (activeNoteIdRef.current !== targetNoteId) return 0;
          // A slow save must not dismiss a different image the user navigated to.
          const closingPreview = lightboxOwnerNoteIdRef.current === targetNoteId && currentLightboxImageIdRef.current === imageId;
          if (closingPreview) {
            setShowOcrPanel(false);
            setLightboxImage(null);
            setLightboxZoom(1);
            setLightboxPan({ x: 0, y: 0 });
          }
          playPopSound();
          // Let the lightbox exit, then send the selected thumbnail outside the viewport.
          return closingPreview ? motionTokens.duration.modal : 0;
        },
        () => {
          if (activeNoteIdRef.current === targetNoteId && localContentRef.current === updatedHtml) {
            if (editorRef.current === editor && editor) editor.innerHTML = sanitizeNoteHTML(sourceHtml);
            setLocalContent(sourceHtml);
            localContentRef.current = sourceHtml;
            syncPlaceholderVisibility(sourceHtml);
          }
        },
      );
    } catch {
      visual?.cancel();
    } finally {
      release();
    }
  };

  // Delete exactly one card occurrence. Binary attachments are deduplicated across
  // notes: removing a card must not eagerly erase bytes that another note or a
  // concurrent editor might still reference.
  const removeFileCardOccurrence = async (badge: HTMLElement, noteId: string, closePreview?: () => number): Promise<boolean> => {
    const editor = editorRef.current;
    if (!editor || activeNoteIdRef.current !== noteId || isNoteLocked ||
        !editor.contains(badge) || !badge.classList.contains('apple-file-attachment')) {
      toast.error('Tệp hoặc ghi chú đã thay đổi. Hãy mở lại ghi chú và chọn đúng tệp.');
      return false;
    }
    const release = mediaDeletionGate.current.enter(noteId);
    if (!release) return false;
    let visual: MediaVanish | null = null;
    try {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const before = editor.innerHTML;
      const occurrenceIndex = [...editor.querySelectorAll('.apple-file-attachment')].indexOf(badge);
      visual = prepareMediaVanish(badge, 'file');
      if (!removeOneFileCard(editor, badge)) {
        visual?.cancel();
        return false;
      }
      const updated = editor.innerHTML;
      setLocalContent(updated);
      localContentRef.current = updated;
      syncPlaceholderVisibility(updated);
      return await persistNoteMediaRemoval(
        () => updateNote(noteId, { content: updated }),
        visual,
        () => {
          if (activeNoteIdRef.current !== noteId) return 0;
          playPopSound();
          return closePreview?.() ?? 0;
        },
        () => {
          // Retain original bytes and never replace text edited during the save.
          if (activeNoteIdRef.current === noteId && editorRef.current === editor && editor.innerHTML === updated) {
            editor.innerHTML = sanitizeNoteHTML(before);
            setLocalContent(before);
            localContentRef.current = before;
            syncPlaceholderVisibility(before);
            // Restore the exact preview occurrence so the failed deletion is retryable.
            const preview = filePreviewTargetRef.current;
            const restored = editor.querySelectorAll<HTMLElement>('.apple-file-attachment')[occurrenceIndex];
            if (preview?.badge === badge && preview.noteId === noteId && restored) preview.badge = restored;
          }
          toast.error('Không thể lưu thay đổi xóa tệp; tệp gốc vẫn được giữ lại.');
        },
      );
    } catch {
      visual?.cancel();
      return false;
    } finally {
      release();
    }
  };

  const handleDeleteFileFromPreview = async () => {
    const target = filePreviewTargetRef.current;
    if (!target) return;
    await removeFileCardOccurrence(target.badge, target.noteId, () => {
      if (filePreviewTargetRef.current !== target) return 0;
      setFilePreviewModal(null);
      setIsPreviewFullscreen(false);
      filePreviewTargetRef.current = null;
      return motionTokens.duration.tabContent;
    });
  };

  const handleCopyImage = async (img: NoteImageAttachment) => {
    const ok = await copyImageToClipboard(img.url);
    if (ok) {
      toast.success('Đã sao chép ảnh vào bộ nhớ tạm!', { id: 'note-img-copy' });
    } else {
      toast.error('Trình duyệt chưa hỗ trợ sao chép ảnh trực tiếp, bạn hãy tải ảnh về máy!', { id: 'note-img-copy' });
    }
  };

  const handleSaveEditedImage = async (editedDataUrl: string, name: string) => {
    if (!activeNote || isNoteLocked || activeNoteIdRef.current !== lightboxOwnerNoteIdRef.current) {
      throw new Error('Ghi chú đã thay đổi. Vui lòng mở lại ảnh.');
    }
    const currentActiveImg = lightboxImage || lastLightboxImageRef.current;
    if (!currentActiveImg || !isRenderableNoteImageUrl(editedDataUrl)) throw new Error('Ảnh không còn khả dụng.');
    const targetNoteId = activeNote.id;
    const oldId = currentActiveImg.id;
    const editedBlob = await dataUrlToBlob(editedDataUrl);
    const prepared = await prepareNoteImageRepresentation(editedBlob, name, oldId, currentActiveImg.createdAt);
    if (activeNoteIdRef.current !== targetNoteId || mediaContextRef.current.locked ||
        !mediaContextRef.current.isOpen || currentLightboxImageIdRef.current !== oldId) {
      throw new Error('Ghi chú hoặc ảnh đã thay đổi. Vui lòng mở lại ảnh.');
    }
    const images = useNoteStore.getState().notes.find((n) => n.id === targetNoteId)?.images || [];
    const currentHtml = editorRef.current?.innerHTML ?? localContentRef.current ?? activeNote.content ?? '';
    const doc = new DOMParser().parseFromString(currentHtml, 'text/html');
    bindNoteImageElements(doc, images);
    const targetImage = [...doc.querySelectorAll('img')].find((image) => image.getAttribute('data-image-id') === oldId);
    if (!targetImage) throw new Error('Không tìm thấy đúng ảnh cần cập nhật. Vui lòng mở lại ảnh.');

    // A URL is content, not identity: identical uploads remain independently
    // editable. Only this occurrence ID changes, never every matching src.
    targetImage.setAttribute('src', prepared.image.url);
    targetImage.setAttribute('alt', name);
    const updatedImage = prepared.image;
    const updatedImages = updateNoteImageById(images, updatedImage);
    const updatedHtml = sanitizeNoteHTML(doc.body.innerHTML);
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (editorRef.current) editorRef.current.innerHTML = sanitizeNoteHTML(updatedHtml);
    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    try {
      await updateNote(targetNoteId, { images: updatedImages, content: updatedHtml }, undefined, prepared.original ? [prepared.original] : []);
    } catch (err) {
      if (activeNoteIdRef.current === targetNoteId && localContentRef.current === updatedHtml) {
        if (editorRef.current) editorRef.current.innerHTML = sanitizeNoteHTML(currentHtml);
        setLocalContent(currentHtml);
        localContentRef.current = currentHtml;
      }
      throw err;
    }
    if (activeNoteIdRef.current !== targetNoteId) return;
    setLightboxImage(updatedImage);
    playPopSound();
    toast.success('Đã lưu ảnh đã chỉnh sửa vào ghi chú!');
  };

  // ─── Live Text (Auto on-image selectable OCR in Lightbox) ─────────────────
  useLayoutEffect(() => {
    setLiveTextEnabled(true);
    setLiveTextHighlightAll(false);
    setLiveTextRetryToken(0);
    setLiveTextCopied(false);
    ocrDraftDirtyRef.current = false;
    ocrInitialTabSetRef.current = false;
    setOcrDraftText('');
    setOcrSearchQuery('');
    setOcrInspectorTab('entities');
    setOcrTextViewMode('lines');
    // The overlay is the single owner of cache hydration/scan status. A
    // duplicate async cache lookup here could overwrite a newer progress update.
    setLiveTextStatus({ state: lightboxImage ? 'scanning' : 'idle', fullText: '', lineCount: 0 });
  }, [lightboxImage?.id, lightboxImage?.url, Boolean(lightboxImage)]);

  useEffect(() => {
    return () => {
      if (liveTextCopiedTimerRef.current) {
        clearTimeout(liveTextCopiedTimerRef.current);
      }
    };
  }, []);


  // ─────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return;

    const handleGlobalPaste = async (e: ClipboardEvent) => {
      if (!isOpen || !activeNote || isNoteLocked || !windowRef.current?.contains(e.target as Node)) return;
      if (textModeOpening || noteTransitionPending || useNoteStore.getState().resolvingOpen) {
        // There is no editable target yet. Preserve the user's clipboard and
        // explain why this paste cannot be inserted in another record.
        toast('Ghi chú đang mở. Vui lòng dán lại khi nội dung sẵn sàng.', { id: 'note-opening-paste' });
        return;
      }
      const targetNoteId = activeNote.id;
      const epoch = mediaContextRef.current.epoch;
      const items = e.clipboardData?.items;
      if (!items) return;

      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) imageFiles.push(file);
        }
      }

      if (editorMode === 'checklist') {
        if (imageFiles.length > 0) {
          e.preventDefault();
          toast('Chế độ To-do chỉ quản lý danh sách việc cần làm. Vui lòng chuyển sang Ghi chú để dán hình ảnh.', {
            id: 'note-paste-checklist-hint',
          });
          return;
        }

        const text = e.clipboardData?.getData('text/plain');
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (text && activeTag !== 'input' && activeTag !== 'textarea') {
          e.preventDefault();
          const cleanLines = text
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => {
              const cleaned = l.replace(/^(?:-\s*)?\[([ xX])\]\s*/, '').replace(/^[-*•]\s*/, '').trim();
              return cleaned ? `- [ ] ${cleaned}` : '';
            })
            .filter(Boolean);

          if (cleanLines.length > 0) {
            const currentLines = localChecklist.split('\n').filter((l) => l.trim() && l.trim() !== '- [ ]');
            const combined = [...currentLines, ...cleanLines].join('\n');
            setLocalChecklist(combined);
            localChecklistRef.current = combined;
            if (activeNoteIdRef.current) {
              updateNote(activeNoteIdRef.current, { checklistContent: combined });
            }
          }
        }
        return;
      }

      if (imageFiles.length > 0) {
        if (!editorRef.current?.contains(e.target as Node)) return;
        e.preventDefault();
        try {
          const newAttachments: NoteImageAttachment[] = [];
          const originals: StoredAttachment[] = [];
          const fileOccurrences: string[] = [];
          let combinedHtml = '';
          const originalOnlyNames: string[] = [];
          for (const f of imageFiles) {
            const prepared = await prepareNoteImage(f, 'Anh_dan.jpg');
            if (prepared.image) newAttachments.push(prepared.image);
            if (prepared.original) originals.push(prepared.original);
            if (prepared.fileOccurrenceId) fileOccurrences.push(prepared.fileOccurrenceId);
            if (prepared.originalOnly) originalOnlyNames.push(f.name || 'Ảnh dán');
            combinedHtml += prepared.html;
          }
          if (!isMediaTarget(targetNoteId, epoch)) return;
          const beforeHtml = editorRef.current?.innerHTML ?? localContentRef.current ?? '';
          const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
          const currentImages = useNoteStore.getState().notes.find((note) => note.id === targetNoteId)?.images || [];
          const nextImages = [...currentImages, ...newAttachments];
          try {
            await updateNote(targetNoteId, { content: updatedHtml, images: nextImages }, undefined, originals);
          } catch (err) {
            rollbackImageInsertion(targetNoteId, beforeHtml, updatedHtml, newAttachments, fileOccurrences);
            throw err;
          }
          triggerPrefetchImagesLiveText(
            newAttachments.map((a) => ({ id: a.id, url: a.url })),
            { immediate: true }
          );
          if (originalOnlyNames.length) toast(`Đã lưu tệp gốc (không hiển thị nội tuyến): ${originalOnlyNames.join(', ')}`, { id: 'note-image-original-only', duration: 5000 });
          playAppleChime();
        } catch (err: any) {
          toast.error(err.message || 'Lỗi khi dán hình ảnh', { id: 'note-img-paste' });
        }
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [isOpen, activeNote, editorMode, isNoteLocked, textModeOpening, noteTransitionPending, insertHtmlIntoEditor, localChecklist, updateNote]);

  // Load and parse in-app file preview when filePreviewModal changes
  useEffect(() => {
    excelSheetAbortRef.current?.abort();
    excelSheetAbortRef.current = null;
    if (!filePreviewModal) {
      // Wait for the Apple Quick Look exit animation before clearing preview content and revoking blob URLs
      const blobToRevoke = previewBlobUrl;
      const cleanupTimer = window.setTimeout(() => {
        setPreviewTextContent(null);
        setLoadedPreviewSession(null);
        setOfficePreview(null);
        setIsSwitchingExcelSheet(false);
        setIsPreviewLoading(false);
        if (blobToRevoke) {
          setPreviewBlobUrl((prev) => (prev === blobToRevoke ? null : prev));
        }
      }, 210);
      return () => window.clearTimeout(cleanupTimer);
    }

    const ext = filePreviewModal.ext.toLowerCase();
    setIsPreviewLoading(true);
    setLoadedPreviewSession(filePreviewModal);
    setPreviewBlobUrl(null);
    setOfficePreview(null);
    setPreviewTextContent(null);

    const abortController = new AbortController();
    let isCancelled = false;
    let localBlobUrl: string | null = null;

    const loadPreview = async () => {
      try {
        let blob: Blob | null = null;
        if (filePreviewModal.fileId) {
          const res = await attachmentService.getAttachmentBlob(filePreviewModal.fileId);
          blob = res?.blob || null;
        }

        if (!blob) {
          if (filePreviewModal.url.startsWith('data:') || filePreviewModal.url.startsWith('blob:')) {
            blob = await dataUrlToBlob(filePreviewModal.url);
          } else if (filePreviewModal.url.startsWith('http')) {
            const res = await fetch(filePreviewModal.url, { signal: abortController.signal });
            blob = await res.blob();
          }
        }

        if (isCancelled || !blob) {
          if (!isCancelled) setIsPreviewLoading(false);
          return;
        }

        // Tạo fresh blob URL cho session preview hiện tại
        localBlobUrl = URL.createObjectURL(blob);
        setPreviewBlobUrl(localBlobUrl);

        if (isOfficePreviewableExtension(ext)) {
          const [buf, { loadOfficePreviewFromBuffer }] = await Promise.all([
            blob.arrayBuffer(),
            import('@/services/officePreview/officePreviewEngine'),
          ]);
          if (isCancelled) return;
          const result = await loadOfficePreviewFromBuffer(
            buf,
            { filename: filePreviewModal.name, ext },
            { signal: abortController.signal }
          );
          if (!isCancelled) {
            setOfficePreview(result);
            setIsPreviewLoading(false);
          }
        } else if (['txt', 'md', 'json', 'js', 'ts', 'jsx', 'tsx', 'html', 'css', 'py', 'log', 'xml', 'yaml', 'yml'].includes(ext)) {
          const text = await blob.text();
          if (!isCancelled) {
            setPreviewTextContent(text);
            setIsPreviewLoading(false);
          }
        } else {
          if (!isCancelled) setIsPreviewLoading(false);
        }
      } catch (err) {
        console.error('Lỗi khi nạp bản xem trước tệp:', err);
        if (!isCancelled) setIsPreviewLoading(false);
      }
    };

    void loadPreview();

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        filePreviewTargetRef.current = null;
        setFilePreviewModal(null);
        setIsPreviewFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      isCancelled = true;
      abortController.abort();
      excelSheetAbortRef.current?.abort();
      excelSheetAbortRef.current = null;
      window.removeEventListener('keydown', handleEsc);
      if (localBlobUrl) {
        // Keep this exact URL alive until Quick Look exit completes; do not
        // rely on the next open/close effect (which may be cancelled).
        const releasedUrl = localBlobUrl;
        window.setTimeout(() => URL.revokeObjectURL(releasedUrl), 220);
      }
    };
  }, [filePreviewModal]);

  // Active note images computed strictly from occurrence IDs in actual note HTML.
  const noteImages: NoteImageAttachment[] = useMemo(() => {
    if (!isOpen || isNoteLocked || editorMode !== 'text' || !activeNote ||
      hydratedDraftOwner !== activeNote.id) return [];
    return editorHydration.current.images(activeNote.id, localContent, activeNote.images,
      activeNote.updatedAt, !activeNote.isLocked);
  }, [isOpen, isNoteLocked, editorMode, activeNote?.id, activeNote?.images, activeNote?.updatedAt, activeNote?.isLocked, localContent, hydratedDraftOwner]);

  // OCR is ancillary. Delay both model/cache warmup and OCR dispatch until
  // the mode switch has settled, and cancel the timer on owner/lock changes.
  useEffect(() => {
    if (!isOpen || isNoteLocked || noteImages.length === 0) return;
    let cancelled = false;
    const imgList = noteImages.map((img) => ({ id: img.id, url: img.url }));
    const prefetchTimer = window.setTimeout(() => {
      void loadLiveTextService().then(async (m) => {
        if (cancelled) return;
        await m.hydrateLiveTextMemoryCache(imgList);
        if (!cancelled) m.prefetchImagesLiveText(imgList);
      }).catch(() => {});
    }, 650);
    return () => {
      cancelled = true;
      window.clearTimeout(prefetchTimer);
    };
  }, [isOpen, isNoteLocked, activeNote?.id, noteImages]);

  const currentImageIndex = lightboxImage
    ? noteImages.findIndex(
        (img) => img.id === lightboxImage.id
      )
    : -1;

  const handleResetLightboxZoom = useCallback(() => {
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
    setIsLightboxPanning(false);
  }, []);

  const handleZoomInLightbox = useCallback(() => {
    setLightboxZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
  }, []);

  const handleZoomOutLightbox = useCallback(() => {
    setLightboxZoom((z) => {
      const nextZoom = Math.max(0.5, +(z - 0.25).toFixed(2));
      if (nextZoom <= 1) {
        setLightboxPan({ x: 0, y: 0 });
      }
      return nextZoom;
    });
  }, []);

  const handleToggleDoubleZoom = useCallback(() => {
    if (lightboxZoom > 1.05) {
      handleResetLightboxZoom();
    } else {
      setLightboxZoom(2);
    }
  }, [lightboxZoom, handleResetLightboxZoom]);

  const handlePrevImage = useCallback(() => {
    if (noteImages.length <= 1 || currentImageIndex === -1) return;
    const prevIdx = (currentImageIndex - 1 + noteImages.length) % noteImages.length;
    setLightboxImage(noteImages[prevIdx]);
    handleResetLightboxZoom();
  }, [noteImages, currentImageIndex, handleResetLightboxZoom]);

  const handleNextImage = useCallback(() => {
    if (noteImages.length <= 1 || currentImageIndex === -1) return;
    const nextIdx = (currentImageIndex + 1) % noteImages.length;
    setLightboxImage(noteImages[nextIdx]);
    handleResetLightboxZoom();
  }, [noteImages, currentImageIndex, handleResetLightboxZoom]);

  // Global mousemove and mouseup listeners for Lightbox Pan Dragging
  useEffect(() => {
    if (!isLightboxPanning) return;
    const onMouseMove = (e: MouseEvent) => {
      if (!lightboxPanStartRef.current) return;
      const dx = e.clientX - lightboxPanStartRef.current.startX;
      const dy = e.clientY - lightboxPanStartRef.current.startY;
      setLightboxPan({
        x: lightboxPanStartRef.current.originX + dx,
        y: lightboxPanStartRef.current.originY + dy,
      });
    };
    const onMouseUp = () => {
      setIsLightboxPanning(false);
      lightboxPanStartRef.current = null;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isLightboxPanning]);

  // Keyboard controls for Lightbox (Escape, ArrowLeft, ArrowRight, Zoom)
  // Must stay completely inactive while ImageEditorModal is open or user is typing/composing
  useEffect(() => {
    if (!lightboxImage || isEditingImage) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const isEditable = (el: HTMLElement | null) =>
        Boolean(
          el &&
            (el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT' ||
              el.isContentEditable)
        );
      if (isEditable(target) || isEditable(activeEl)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightboxImage(null);
        handleResetLightboxZoom();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevImage();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextImage();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomInLightbox();
      } else if (e.key === '-') {
        e.preventDefault();
        handleZoomOutLightbox();
      } else if (e.key === '0') {
        e.preventDefault();
        handleResetLightboxZoom();
      } else if (e.key.toLowerCase() === 'e' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShowOcrPanel(false);
        setIsEditingImage(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    lightboxImage,
    isEditingImage,
    handlePrevImage,
    handleNextImage,
    handleZoomInLightbox,
    handleZoomOutLightbox,
    handleResetLightboxZoom,
  ]);

  // Auto-dismiss Writing Tools menu on outside click
  useEffect(() => {
    if (!showWritingToolsMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.writing-tools-container')) {
        setShowWritingToolsMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [showWritingToolsMenu]);

  // Flush current draft immediately to persistent store using specific note id
  const savePendingDraft = useCallback(
    (targetId?: string | null) => {
      const noteId = targetId || activeNoteIdRef.current;
      const hadPendingDebounce = Boolean(debounceTimerRef.current);
      const hadPendingTitle = Boolean(titleDebounceTimerRef.current);
      if (titleDebounceTimerRef.current) {
        clearTimeout(titleDebounceTimerRef.current);
        titleDebounceTimerRef.current = null;
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      // Only flush when an actual unsaved debounced edit exists.
      // Prevents stale localChecklistRef/localContentRef from overwriting external updates (e.g. TodayFocusStrip task completion) before reload.
      if (!hadPendingDebounce && !hadPendingTitle) return;
      if (noteId) {
        const current = useNoteStore.getState().notes.find((n) => n.id === noteId);
        if (!current) return;
        const newTitle = hadPendingTitle ? localTitleRef.current : current.title;
        if (!hadPendingDebounce) {
          if (hadPendingTitle) void updateNote(noteId, { title: newTitle }).catch(() => {});
          return;
        }

        if (current.noteType === 'checklist') {
          const newChecklist = localChecklistRef.current;
          // Settle even an edit reverted to its original value. Otherwise
          // the captured draft base would remain pending forever after switching.
          void updateNote(noteId, {
            ...(hadPendingTitle ? { title: newTitle } : {}),
            checklistContent: newChecklist,
            content: '<p><br></p>',
            images: [],
          }).catch(() => {});
        } else {
          const newContent = localContentRef.current;

          // Safety guard: Don't overwrite an existing note with empty content if editor was not even rendered or typed in
          if (
            current.content &&
            current.content.trim().length > 0 &&
            (!newContent || newContent === '<p><br></p>') &&
            !editorRef.current
          ) {
            return;
          }

          void updateNote(noteId, {
            ...(hadPendingTitle ? { title: newTitle } : {}),
            content: newContent,
            checklistContent: '',
          }).catch(() => {});
        }
      }
    },
    [updateNote]
  );
  const savePendingDraftRef = useRef(savePendingDraft);
  savePendingDraftRef.current = savePendingDraft;

  const handleCreateNewNote = async (type: 'note' | 'checklist' = 'note') => {
    if (useNoteStore.getState().resolvingOpen) return;
    const intent = Symbol('create-note');
    creatingNewNoteRef.current = intent;
    handleDiscardAiDraft();
    savePendingDraft(activeNoteIdRef.current);
    try {
      const created = await createNote(type);
      const state = useNoteStore.getState();
      // The store's latest open intent decides which durable record is active.
      // Do not reverse a subsequent mode change, selection or close here.
      if (creatingNewNoteRef.current === intent && state.isOpen && state.activeNoteId === created.id) {
        setTypeFilter(type);
        setEditorMode(type === 'checklist' ? 'checklist' : 'text');
        if (isMobileScreen && showSidebar) closeNoteList();
        setCreatedTitleFocusId(created.id);
      }
    } catch {
      toast.error('Chưa tạo được ghi chú. Ghi chú hiện tại vẫn được giữ; hãy thử lại.', { id: 'note-create-failed' });
    } finally {
      if (creatingNewNoteRef.current === intent) creatingNewNoteRef.current = null;
    }
  };

  const handleSelectNote = (id: string) => {
    if (id === activeNote?.id && !useNoteStore.getState().resolvingOpen) {
      if (isMobileScreen && showSidebar) closeNoteList();
      return;
    }
    handleDiscardAiDraft();
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    savePendingDraft(activeNoteIdRef.current);
    setUnlockedNotePins({}); // Relock tất cả khi chuyển sang note khác
    setPendingTextOwner(null);
    selectNote(id);
    if (isMobileScreen && showSidebar) {
      closeNoteList();
    }
  };

  const handleCloseNote = useCallback(() => {
    useNoteStore.getState().cancelOpenResolution();
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    savePendingDraft(activeNoteIdRef.current);
    setIsWindowClosing(true);
    if (closeWindowTimerRef.current) clearTimeout(closeWindowTimerRef.current);
    closeWindowTimerRef.current = setTimeout(() => {
      setUnlockedNotePins({}); // Relock tất cả ghi chú khi đóng cửa sổ
      activeNoteIdRef.current = null;
      setIsWindowClosing(false);
      closeNote();
    }, 200);
  }, [closeNote, savePendingDraft]);

  // Flush pending draft when closed externally (header toggle button or Alt+N / Ctrl+J)
  const prevIsOpenRef = useRef(isOpen);
  useEffect(() => {
    if (prevIsOpenRef.current && !isOpen) {
      savePendingDraft(activeNoteIdRef.current);
      setUnlockedNotePins({});
      setAiDraft(null);
      savedSelectionRangeRef.current = null;
      setIsWindowClosing(false);
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, savePendingDraft]);

  // Clean up closing timer & any in-flight Writing Tools request on unmount
  useEffect(() => {
    return () => {
      if (closeWindowTimerRef.current) {
        clearTimeout(closeWindowTimerRef.current);
      }
      if (writingToolAbortControllerRef.current) {
        writingToolAbortControllerRef.current.abort();
        writingToolAbortControllerRef.current = null;
      }
    };
  }, []);

  // Handle Escape key to close note window smoothly if no inner popup is active
  useEffect(() => {
    if (!isOpen || isWindowClosing) return;

    const handleWindowEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;

      // If any modal/popover/preview/editor/camera is currently open, let their own handlers dismiss them first
      if (isEditingImage || showCameraModal) {
        return;
      }

      if (
        lightboxImage ||
        filePreviewModal ||
        showImagePickerMenu ||
        showReminderModal ||
        todoReminderTarget ||
        showLockConfigModal ||
        showWritingToolsMenu ||
        showFloatingAiMenu ||
        showSmtpConfig
      ) {
        if (showImagePickerMenu) setShowImagePickerMenu(false);
        if (showFloatingAiMenu) setShowFloatingAiMenu(false);
        if (showWritingToolsMenu) setShowWritingToolsMenu(false);
        if (showReminderModal) setShowReminderModal(false);
        if (todoReminderTarget) setTodoReminderTarget(null);
        if (showLockConfigModal) setShowLockConfigModal(false);
        if (showSmtpConfig) setShowSmtpConfig(false);
        return;
      }

      e.preventDefault();
      if (showSidebar && !isCompactWindow) {
        closeNoteList();
        return;
      }
      handleCloseNote();
    };

    window.addEventListener('keydown', handleWindowEscape);
    return () => window.removeEventListener('keydown', handleWindowEscape);
  }, [
    isOpen,
    isWindowClosing,
    isEditingImage,
    showCameraModal,
    showImagePickerMenu,
    lightboxImage,
    filePreviewModal,
    showReminderModal,
    todoReminderTarget,
    showLockConfigModal,
    showWritingToolsMenu,
    showFloatingAiMenu,
    showSmtpConfig,
    showSidebar,
    isCompactWindow,
    closeNoteList,
    handleCloseNote,
  ]);

  // Sync the selected record and its local draft before the next paint; a new
  // title, checklist or HTML must never appear with the previous record.
  useLayoutEffect(() => {
    if (isOpen && !isWindowClosing && activeNote && !noteTransitionPending) {
      const modeMismatch = (activeNote.noteType === 'checklist' && editorMode !== 'checklist') ||
                           (activeNote.noteType !== 'checklist' && editorMode === 'checklist');

      if (textModeOpening) {
        if (activeNoteIdRef.current && activeNoteIdRef.current !== activeNote.id) savePendingDraft(activeNoteIdRef.current);
        activeNoteIdRef.current = activeNote.id;
        setHydratedDraftOwner(null);
        return;
      }
      if (activeNoteIdRef.current !== activeNote.id || hydratedDraftOwner !== activeNote.id || modeMismatch) {
        if (activeNoteIdRef.current && activeNoteIdRef.current !== activeNote.id) {
          savePendingDraft(activeNoteIdRef.current);
        }
        activeNoteIdRef.current = activeNote.id;
        appliedExternalRevision.current = {id:activeNote.id,revision:externalRevision};
        setHydratedDraftOwner(activeNote.id);
        lastEditorRangeRef.current = null;
        const initialTitle = activeNote?.title || '';
        const initialContent = activeNote?.content || '';

        setLocalTitle(initialTitle);
        localTitleRef.current = initialTitle;

        const isChecklist = activeNote.noteType === 'checklist';

        if (isChecklist) {
          setEditorMode('checklist');
          // Ghi chú và To-do hoàn toàn tách biệt: checklist CHỈ lấy từ checklistContent
          // Tuyệt đối không nạp HTML/file attachments từ note content vào checklist
          const rawChecklist = activeNote.checklistContent || '';
          const checklistData = cleanChecklistText(rawChecklist);
          setLocalChecklist(checklistData);
          localChecklistRef.current = checklistData;
          setLocalContent('');
          localContentRef.current = '';

          // Dọn dẹp triệt để nếu note checklist này từng bị dính content hoặc file từ các phiên bản trước
          if (
            (activeNote.images && activeNote.images.length > 0) ||
            (activeNote.content && activeNote.content !== '<p><br></p>')
          ) {
            updateNote(activeNote.id, {
              content: '<p><br></p>',
              images: [],
            });
          }
        } else {
          setEditorMode('text');
          const prepared = isNoteLocked ? null : editorHydration.current.prepare(activeNote.id, initialContent, activeNote.images, !activeNote.isLocked);
          const html = prepared ?? '';
          setLocalContent(html);
          localContentRef.current = html;
          setLocalChecklist('- [ ] ');
          localChecklistRef.current = '- [ ] ';
          if (editorRef.current && prepared !== null) {
            editorDomCache.current.mount(editorRef.current,activeNote.id,prepared,activeNote.images,!activeNote.isLocked);
            lastHydratedRef.current = { editor: editorRef.current, id: activeNote.id, html, images: activeNote.images };
            syncPlaceholderVisibility(html);
          }
        }

        // Sync note-level reminder state
        if (activeNote.reminderAt) {
          try {
            const d = new Date(activeNote.reminderAt);
            setReminderDate(toDatetimeLocal(d));
          } catch {
            setReminderDate('');
          }
        } else {
          setReminderDate('');
        }
        setReminderDesktop(activeNote.reminderNotifyDesktop ?? true);
      } else if (appliedExternalRevision.current?.id === activeNote.id &&
          appliedExternalRevision.current.revision !== externalRevision) {
        // A committed external refresh changes a clean editor in place, even
        // when it was focused. Dirty/pending buffers keep their original base
        // in the store and will be conflict-checked before writing.
        appliedExternalRevision.current = {id:activeNote.id,revision:externalRevision};
        const store = useNoteStore.getState();
        const keepTitle = !isNoteLocked && store.hasPendingDraft(activeNote.id,'title');
        const keepBody = !isNoteLocked && store.hasPendingDraft(activeNote.id,activeNote.noteType==='checklist'?'checklistContent':'content');
        if (!keepTitle) {
          if (titleDebounceTimerRef.current) clearTimeout(titleDebounceTimerRef.current);
          titleDebounceTimerRef.current = null;
          const title = activeNote.title || '';
          setLocalTitle(title); localTitleRef.current = title;
        }
        if (keepBody) return;
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        lastEditorRangeRef.current = null;
        if (activeNote.noteType === 'checklist') {
          const next = cleanChecklistText(activeNote.checklistContent || '');
          setLocalChecklist(next); localChecklistRef.current = next;
        } else {
          // Invalidate the existing branded hydration path below. Raw input
          // stays in a ref only until prepare() sanitizes it, never enters DOM.
          localContentRef.current = isNoteLocked ? '' : activeNote.content || '';
          lastHydratedRef.current = null;
        }
      } else if (activeNote.noteType === 'checklist' && editorMode === 'checklist') {
        // Never overwrite unsaved in-flight typing while a debounce save is pending.
        if (debounceTimerRef.current !== null) return;
        // Sync external updates (e.g. completing a task from TodayFocusStrip) immediately into QuickNoteWindow,
        // while never stripping trailing spaces on an actively focused checklist input.
        const externalChecklist = cleanChecklistText(activeNote.checklistContent || '');
        const currentChecklist = localChecklistRef.current;
        if (externalChecklist !== currentChecklist) {
          const isEditingChecklistInput =
            typeof document !== 'undefined' &&
            document.activeElement instanceof HTMLElement &&
            document.activeElement.classList.contains('checklist-item-input');
          const stripTrailingPerLine = (val: string) =>
            val
              .split('\n')
              .map((line) => {
                let end = line.length;
                while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
                  end -= 1;
                }
                return end === line.length ? line : line.slice(0, end);
              })
              .join('\n');
          if (isEditingChecklistInput && stripTrailingPerLine(externalChecklist) === stripTrailingPerLine(currentChecklist)) {
            return;
          }
          setLocalChecklist(externalChecklist);
          localChecklistRef.current = externalChecklist;
        }
      }
    }
  }, [activeNote, editorMode, savePendingDraft, hydratedDraftOwner, textModeOpening, isOpen, isWindowClosing, externalRevision, isNoteLocked, noteTransitionPending]);

  // Ensure editorRef.current has the content when mounted, switching to text mode, active note changes, OR when unlocked!
  // IMPORTANT: Never overwrite innerHTML while the editor is actively focused, otherwise the cursor jumps to start of note
  // when typing Space after a phone number or deleting digits that unlink a smart entity.
  const lastHydratedRef = useRef<{ editor: HTMLDivElement; id: string; html: string; images?: NoteImageAttachment[] } | null>(null);
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const syncPlaceholderVisibility = (html: string) => {
    if (!placeholderRef.current) return;
    const trimmed = (html || '').trim();
    const isEmpty =
      !trimmed ||
      trimmed === '<p><br></p>' ||
      trimmed === '<br>' ||
      trimmed === '<div><br></div>';
    placeholderRef.current.style.display = isEmpty ? '' : 'none';
  };
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (isOpen && editorMode === 'text' && !isNoteLocked && !textModeOpening && !noteTransitionPending && activeNote && editor) {
      const last = lastHydratedRef.current;
      if (last?.editor === editor && last.id === activeNote.id &&
          (document.activeElement === editor || useNoteStore.getState().hasPendingDraft(activeNote.id,'content'))) return;
      // The record-selection layout effect just populated this exact DOM
      // node. Never run another HTML/DOMPurify pipeline before its first paint.
      if (last?.editor === editor && last.id === activeNote.id && last.images === activeNote.images && editor.childNodes.length) return;
      const source = activeNoteIdRef.current === activeNote.id
        ? localContentRef.current : activeNote.content || '';
      const html = editorHydration.current.prepare(activeNote.id, source, activeNote.images, !activeNote.isLocked);
      if (last?.editor !== editor || last.id !== activeNote.id || last.html !== html || !editor.childNodes.length) {
        editorDomCache.current.mount(editor,activeNote.id,html,activeNote.images,!activeNote.isLocked);
      }
      lastHydratedRef.current = { editor, id: activeNote.id, html, images: activeNote.images };
      if (localContentRef.current !== html) {
        localContentRef.current = html;
        setLocalContent(html);
      }
      syncPlaceholderVisibility(html);
    } else {
      lastHydratedRef.current = null;
      const owner=editorDomCache.current.owner;
      const parkedNote=owner?useNoteStore.getState().notes.find(n=>n.id===owner):null;
      editorDomCache.current.park(Boolean(isOpen&&!isNoteLocked&&parkedNote&&!parkedNote.isLocked));
      if (!isOpen || isNoteLocked) {
        editorHydration.current.clear();
        editorDomCache.current.clear();
      }
    }
  }, [isOpen, editorMode, activeNote?.id, isNoteLocked, activeNote?.images, textModeOpening, externalRevision, noteTransitionPending]);


  // Protected or deleted records must not survive as detached document nodes.
  useLayoutEffect(()=>{
    const owner=editorDomCache.current.owner;
    if(owner&&!notes.some(n=>n.id===owner&&!n.isLocked))editorDomCache.current.clear();
  },[notes]);
  useEffect(()=>()=>editorDomCache.current.clear(),[]);

  // Image errors are presentation failures, never permission to substitute
  // another attachment or persist modified content. Hydration can recover
  // only the exact occurrence ID; a failed decode leaves the original intact.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const handleImgError = (event: Event) => {
      const image = event.target;
      if (image instanceof HTMLImageElement && editor.contains(image)) {
        toast.error(`Không thể hiển thị ảnh "${image.alt || 'không xác định'}". Dữ liệu gốc chưa bị thay đổi.`, { id: 'note-image-unavailable' });
      }
    };
    editor.addEventListener('error', handleImgError, true);
    return () => editor.removeEventListener('error', handleImgError, true);
  }, [activeNote?.id, isOpen, isNoteLocked, noteTransitionPending]);

  // Clean up and flush ONLY genuine pending drafts on true unmount or pagehide (never on every notes store update)
  useEffect(() => {
    const handlePageHide = () => {
      savePendingDraftRef.current(activeNoteIdRef.current);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      savePendingDraftRef.current(activeNoteIdRef.current);
    };
  }, []);

  const deferredSearchTerm = useDeferredValue(searchTerm);

  // Filter notes by search, type filter & smart tags, with pinned notes always prioritized on top
  const filteredNotes = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    return notes
      .filter((n) => {
        const isChecklist = n.noteType === 'checklist';

        // 2 Ngăn độc lập: Ngăn Ghi chú chỉ hiển thị note văn bản, Ngăn To-do chỉ hiển thị việc cần làm
        if (editorMode === 'checklist' && !isChecklist) return false;
        if (editorMode === 'text' && isChecklist) return false;

        if (typeFilter === 'note' && isChecklist) return false;
        if (typeFilter === 'checklist' && !isChecklist) return false;

        if (!q) return true;
        return matchesNoteSearch(n, q, unlockedNoteIds.includes(n.id));
      })
      .sort((a, b) => {
        const aPinned = Boolean(a.pinned);
        const bPinned = Boolean(b.pinned);
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
  }, [notes, editorMode, typeFilter, deferredSearchTerm, unlockedNoteIds]);

  useLayoutEffect(() => {
    if (!createdTitleFocusId) return;
    if (!isOpen || isWindowClosing || useNoteStore.getState().activeNoteId !== createdTitleFocusId) {
      setCreatedTitleFocusId(null);
      return;
    }
    if (noteTransitionPending || activeNote?.id !== createdTitleFocusId || hydratedDraftOwner !== createdTitleFocusId) return;
    const input = windowRef.current?.querySelector<HTMLInputElement>('[data-note-title-input]');
    const focused = document.activeElement;
    if (input && (!focused || focused === document.body || focused.hasAttribute('data-note-header-create'))) {
      input.focus({ preventScroll: true });
      input.select();
    }
    setCreatedTitleFocusId(null);
  }, [createdTitleFocusId, isOpen, isWindowClosing, noteTransitionPending, activeNote?.id, hydratedDraftOwner]);

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (noteTransitionPending || useNoteStore.getState().resolvingOpen ||
        activeNoteIdRef.current !== activeNote?.id || hydratedDraftOwner !== activeNote?.id) return;
    const val = e.target.value;
    setLocalTitle(val);
    localTitleRef.current = val;

    if (titleDebounceTimerRef.current) clearTimeout(titleDebounceTimerRef.current);
    const targetNoteId = activeNoteIdRef.current;
    if (targetNoteId) useNoteStore.getState().markNoteDirty(targetNoteId, 'title');
    titleDebounceTimerRef.current = setTimeout(() => {
      titleDebounceTimerRef.current = null;
      if (targetNoteId) void updateNote(targetNoteId, { title: val }).catch(() => {});
    }, 250);
  };

  const handleEditorInput = (e: { currentTarget: HTMLDivElement; nativeEvent: Event }) => {
    const target = e.currentTarget;
    if (noteTransitionPending || useNoteStore.getState().resolvingOpen || target !== editorRef.current ||
        activeNoteIdRef.current !== activeNote?.id || hydratedDraftOwner !== activeNote?.id) return;
    const html = target.innerHTML;

    // Safety guard: If target.innerHTML is suddenly empty, but localContentRef had existing content (>20 chars),
    // and this is not an intentional user deletion, do NOT wipe!
    if ((!html || html === '<p><br></p>' || html === '<br>') && localContentRef.current && localContentRef.current.length > 20) {
      const nativeEvent = e.nativeEvent as Partial<InputEvent>;
      const isDeleting = nativeEvent?.inputType?.startsWith('delete');
      if (!isDeleting) {
        target.innerHTML = sanitizeNoteHTML(localContentRef.current);
        return;
      }
    }

    // When editor is completely cleared, strip residual empty heading/list/color wrappers & reset activeFormats
    let nextHtml = html;
    const plainText = (target.innerText || '').replace(/[\u200B\u00A0]/g, '').trim();
    const hasMedia = Boolean(target.querySelector('.apple-file-attachment, .apple-img-wrapper, img'));
    if (!plainText && !hasMedia) {
      if (target.innerHTML !== '') {
        target.innerHTML = '';
      }
      nextHtml = '';
      setActiveFormats((prev) =>
        areEditorFormatsEqual(prev, DEFAULT_EDITOR_ACTIVE_FORMATS)
          ? prev
          : DEFAULT_EDITOR_ACTIVE_FORMATS
      );
    }

    // Keep typing 100% zero-re-render: update ref, live char counter, & placeholder DOM immediately
    localContentRef.current = nextHtml;
    const targetNoteId = activeNoteIdRef.current;
    if (targetNoteId) useNoteStore.getState().markNoteDirty(targetNoteId);
    if (charCountSpanRef.current) {
      charCountSpanRef.current.textContent = String(plainText.length);
    }
    syncPlaceholderVisibility(nextHtml);

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setLocalContent(nextHtml);
      if (targetNoteId) void updateNote(targetNoteId, { content: nextHtml }).catch(() => {});
    }, 300);

    const nativeEvent = e.nativeEvent as InputEvent;
    const isTypingEqual = nativeEvent?.data === '=';
    const isDeleting = nativeEvent?.inputType?.startsWith('delete');

    if (isTypingEqual && !isDeleting) {
      const sel = window.getSelection();
      if (sel && sel.focusNode) {
        const text = sel.focusNode.textContent || '';
        const offset = sel.focusOffset;
        const textBefore = text.substring(0, offset);

        const mathRes = tryCalculateInlineMath(textBefore, textBefore.length);
        if (mathRes) {
          const resultHtml = `&nbsp;<span class="apple-math-result-text">${mathRes.resultStr}</span>&nbsp;`;
          document.execCommand('insertHTML', false, resultHtml);
          playPopSound();
          const updated = target.innerHTML;
          setLocalContent(updated);
          updateActiveNote({ content: updated });
        }
      }
    }

    // ── Markdown auto-format shortcuts triggered on Space ──────────────────────
    // Guards: skip during IME composition, skip delete events
    const isInsertingSpace =
      nativeEvent?.data === ' ' &&
      nativeEvent?.inputType === 'insertText' &&
      !nativeEvent?.isComposing;
    if (isInsertingSpace && !isDeleting) {
      const sel = window.getSelection();
      if (sel && sel.focusNode && editorRef.current?.contains(sel.focusNode)) {
        const node = sel.focusNode;
        const offset = sel.focusOffset;
        const fullText = node.textContent || '';
        // Text before the space that was just inserted (space is already in DOM at offset-1)
        const beforeSpace = fullText.substring(0, offset - 1);
        // Only trigger when this text is at the very START of the block (no other content before it)
        const trimmedBefore = beforeSpace.trimStart();

        /**
         * applyBlockShortcut:
         *  - deleteCount: number of trigger chars to remove (not counting the space itself)
         *  - execFn: the formatting command to run
         */
        const applyBlockShortcut = (deleteCount: number, execFn: () => void) => {
          try {
            const range = sel.getRangeAt(0);
            // Select from start of trigger to current position (including the space)
            const startOffset = offset - 1 - deleteCount;
            if (startOffset < 0) return;
            range.setStart(node, startOffset);
            range.setEnd(node, offset);
            range.deleteContents();
            execFn();
            const updated = editorRef.current?.innerHTML || '';
            setLocalContent(updated);
            localContentRef.current = updated;
            if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
            const mathNoteId = activeNoteIdRef.current;
            if (mathNoteId) useNoteStore.getState().markNoteDirty(mathNoteId);
            debounceTimerRef.current = setTimeout(() => {
              debounceTimerRef.current = null;
              if (mathNoteId) void updateNote(mathNoteId, { content: updated }).catch(() => {});
            }, 300);
          } catch (err) { logRecoveredError('QuickNoteWindow', err); }
        };

        // "- " → unordered list
        if (trimmedBefore === '-') {
          applyBlockShortcut(1, () => document.execCommand('insertUnorderedList', false));
          return;
        }
        // "* " → unordered list
        if (trimmedBefore === '*') {
          applyBlockShortcut(1, () => document.execCommand('insertUnorderedList', false));
          return;
        }
        // "1. " or "1) " → ordered list
        if (trimmedBefore === '1.' || trimmedBefore === '1)') {
          applyBlockShortcut(trimmedBefore.length, () => document.execCommand('insertOrderedList', false));
          return;
        }
        // "### " → H3 (must check before ## and #)
        if (trimmedBefore === '###') {
          applyBlockShortcut(3, () => {
            document.execCommand('formatBlock', false, '<h3>');
            const h = window.getSelection()?.anchorNode;
            const hEl = h instanceof Element ? h : h?.parentElement;
            hEl?.closest('h3')?.querySelectorAll('b, strong').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
          });
          return;
        }
        // "## " → H2
        if (trimmedBefore === '##') {
          applyBlockShortcut(2, () => {
            document.execCommand('formatBlock', false, '<h2>');
            const h = window.getSelection()?.anchorNode;
            const hEl = h instanceof Element ? h : h?.parentElement;
            hEl?.closest('h2')?.querySelectorAll('b, strong').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
          });
          return;
        }
        // "# " → H1
        if (trimmedBefore === '#') {
          applyBlockShortcut(1, () => {
            document.execCommand('formatBlock', false, '<h1>');
            const h = window.getSelection()?.anchorNode;
            const hEl = h instanceof Element ? h : h?.parentElement;
            hEl?.closest('h1')?.querySelectorAll('b, strong').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
          });
          return;
        }
      }
    }
    // ── End Markdown shortcuts ──────────────────────────────────────────────────

    // Dismiss any open entity action pill while user is actively editing
    if (activeEntityPopover) {
      setActiveEntityPopover(null);
    }

    // Fast O(1) inline linkification trigger on Space or Enter (zero IME interference)
    const isBoundaryKey =
      !nativeEvent?.isComposing &&
      !isDeleting &&
      (nativeEvent?.data === ' ' || nativeEvent?.inputType === 'insertParagraph' || nativeEvent?.inputType === 'insertLineBreak');
    if (isBoundaryKey) {
      const sel = window.getSelection();
      const focusText = sel?.focusNode?.textContent || '';
      if (/@|\.|:\/\/|\d{4,}/.test(focusText)) {
        syncSmartEntitiesInEditor();
      }
    }
  };

  const handleEditorPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text || e.clipboardData.types.includes('Files')) return;

    e.preventDefault();
    const targetEl = editorRef.current;
    let insideCodeBlock = false;
    if (targetEl) {
      const sel = window.getSelection();
      const anchorEl = sel?.anchorNode
        ? (sel.anchorNode.nodeType === Node.ELEMENT_NODE
            ? (sel.anchorNode as HTMLElement)
            : sel.anchorNode.parentElement)
        : null;
      insideCodeBlock = Boolean(anchorEl?.closest('pre, code'));
      const currentBlock = anchorEl?.closest('p, div, li, h1, h2, h3');
      const blockText = (currentBlock?.textContent || '').replace(/[\u200B\u00A0]/g, '').trim();
      const editorPlain = (targetEl.innerText || '').replace(/[\u200B\u00A0]/g, '').trim();
      // Reset stale inline color when pasting into an empty note or blank line
      if (!editorPlain || !blockText) {
        document.execCommand('removeFormat', false);
        setActiveFormats((prev) => (prev.textColor === 'default' ? prev : { ...prev, textColor: 'default' }));
      }
    }

    const shouldAutoFormatMarkdown = !insideCodeBlock && detectMarkdown(text).isMarkdown;
    if (shouldAutoFormatMarkdown && targetEl) {
      const prePasteHtml = targetEl.innerHTML;
      const formattedHtml = convertMarkdownToNoteHtml(text, { forEditor: true });
      if (formattedHtml) {
        const inserted = document.execCommand('insertHTML', false, formattedHtml);
        if (!inserted) {
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            const template = document.createElement('template');
            template.innerHTML = sanitizeNoteHTML(formattedHtml);
            const lastNode = template.content.lastChild;
            range.insertNode(template.content);
            if (lastNode) {
              range.setStartAfter(lastNode);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }
        }

        const nextHtml = targetEl.innerHTML;
        const plainText = (targetEl.innerText || '').replace(/[\u200B\u00A0]/g, '').trim();
        localContentRef.current = nextHtml;
        if (charCountSpanRef.current) {
          charCountSpanRef.current.textContent = String(plainText.length);
        }
        syncPlaceholderVisibility(nextHtml);

        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        const pasteNoteId = activeNoteIdRef.current;
        if (pasteNoteId) useNoteStore.getState().markNoteDirty(pasteNoteId);
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          if (activeNoteIdRef.current === pasteNoteId) setLocalContent(nextHtml);
          if (pasteNoteId) void updateNote(pasteNoteId, { content: nextHtml }).catch(() => {});
        }, 300);

        if (/@|\.|:\/\/|\d{4,}/.test(text)) {
          window.setTimeout(() => syncSmartEntitiesInEditor(), 0);
        }

        toast(
          (t) => (
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                aria-hidden="true"
                className="w-6 h-6 rounded-full bg-[#34c759] text-white flex items-center justify-center shrink-0"
              >
                <SFCheckmarkCircleFill size={15} />
              </div>
              <span className="text-[13px] leading-snug font-medium text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight whitespace-nowrap">
                Đã tự động định dạng Markdown
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (editorRef.current) {
                    editorRef.current.innerHTML = sanitizeNoteHTML(prePasteHtml);
                    const restoredPlain = (editorRef.current.innerText || '').replace(/[\u200B\u00A0]/g, '').trim();
                    localContentRef.current = prePasteHtml;
                    if (charCountSpanRef.current) {
                      charCountSpanRef.current.textContent = String(restoredPlain.length);
                    }
                    syncPlaceholderVisibility(prePasteHtml);
                    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
                    setLocalContent(prePasteHtml);
                    if (activeNoteIdRef.current) {
                      updateNote(activeNoteIdRef.current, { content: prePasteHtml });
                    }
                    editorRef.current.focus();
                  }
                  toast.dismiss(t.id);
                }}
                className="px-3 py-1 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/26 text-[#0071e3] dark:text-[#409cff] text-[12.5px] font-semibold active:scale-95 transition-[transform,background-color] duration-micro ease-spring transform-gpu cursor-pointer shrink-0"
              >
                Hoàn tác
              </button>
            </div>
          ),
          { id: 'note-md-autoformat', duration: 5000, className: 'toast-action-pill' }
        );
        return;
      }
    }

    document.execCommand('insertText', false, text);
    if (/@|\.|:\/\/|\d{4,}/.test(text)) {
      window.setTimeout(() => syncSmartEntitiesInEditor(), 0);
    }
  };

  /**
   * Word-like keyboard handling for rich text note editor:
   * - Enter in empty list item: unlists item to normal paragraph (like Word)
   * - Shift+Enter: soft line break (<br>) within list item or paragraph
   * - Tab / Shift+Tab: indent / outdent list item or insert 4-space tab without losing focus
   * - Backspace at start of list item: unlists item back to regular text
   * - Ctrl+B, Ctrl+I, Ctrl+U: standard bold/italic/underline
   * - Zero interference with Vietnamese IME (EVKey/Unikey/typing composition)
   */
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // 1. Never intercept Vietnamese IME composition (EVKey, Unikey, etc.)
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }

    // 2. Tab & Shift+Tab handling (Word-like indentation)
    if (e.key === 'Tab') {
      e.preventDefault();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;

      const range = sel.getRangeAt(0);
      const liNode = (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement)?.closest('li');

      if (liNode) {
        // Inside a list: Tab indents, Shift+Tab outdents
        if (e.shiftKey) {
          document.execCommand('outdent', false);
        } else {
          document.execCommand('indent', false);
        }
      } else {
        // Outside a list: insert 4 spaces or tab indentation without blurring the editor
        if (e.shiftKey) {
          document.execCommand('outdent', false);
        } else {
          document.execCommand('insertText', false, '    ');
        }
      }

      if (editorRef.current) {
        handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
      }
      return;
    }

    // 3. Enter key handling - Word-like behavior
    if (e.key === 'Enter') {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const liNode = (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement)?.closest('li');

        if (liNode) {
          // 3a. Shift+Enter inside a list → soft line break (<br>) within same bullet
          if (e.shiftKey) {
            e.preventDefault();
            document.execCommand('insertLineBreak', false);
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
            }
            return;
          }

          // 3b. Enter on EMPTY list item → exit list (become normal paragraph)
          const textContent = liNode.textContent || '';
          const isEmpty = textContent.trim().length === 0 && !liNode.querySelector('img, .apple-file-attachment');
          if (isEmpty) {
            e.preventDefault();
            document.execCommand('outdent', false);
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
            }
            return;
          }

          // 3c. Enter on NON-EMPTY list item → let browser handle it naturally.
          // The browser contentEditable already creates the next <li> (with bullet or incremented number).
          // We only need to sync state after the browser finishes.
          // Do NOT preventDefault here - allow the default browser behavior.
          // Sync after a microtask so the DOM is updated.
          requestAnimationFrame(() => {
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
            }
          });
          return;
        }
      }
    }

    // 4. Backspace at start of list item (Word-like bullet removal)
    if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const liNode = (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement)?.closest('li');

        if (liNode) {
          const preRange = range.cloneRange();
          preRange.selectNodeContents(liNode);
          preRange.setEnd(range.startContainer, range.startOffset);
          if (preRange.toString().length === 0 && !preRange.cloneContents().querySelector('img, .apple-file-attachment')) {
            e.preventDefault();
            document.execCommand('outdent', false);
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
            }
            return;
          }
        }
      }
    }

    // 5. Standard Shortcuts: Ctrl+B, Ctrl+I, Ctrl+U
    const isMod = e.ctrlKey || e.metaKey;
    if (isMod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        document.execCommand('bold', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
        }
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        document.execCommand('italic', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
        }
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        document.execCommand('underline', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent });
        }
        return;
      }
    }
  };

  const handleEditorMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isInteractive = target.closest(
      '.apple-file-delete-btn, .apple-img-delete-btn, .apple-img-zoom-btn, .apple-file-preview-btn, .apple-img-download-btn, .apple-file-download-btn'
    );
    if (isInteractive) {
      // Ngăn browser contenteditable selection can thiệp làm mất sự kiện click
      e.stopPropagation();
    }
  };

  const openInlineImage = (img: HTMLImageElement) => {
    const editor = editorRef.current;
    if (!activeNote || !editor?.contains(img) || isNoteLocked) return;
    bindNoteImageElements(editor, activeNote.images || []);
    const id = img.getAttribute('data-image-id') || '';
    const src = img.getAttribute('src') || '';
    if (!id || !isRenderableNoteImageUrl(src)) {
      toast.error('Ảnh này không thể hiển thị. Dữ liệu gốc chưa bị thay đổi.');
      return;
    }
    const store = useNoteStore.getState();
    const savedNote = store.notes.find(note => note.id === activeNote.id);
    const stored = noteImageById(savedNote?.images, id);
    // A staged HD occurrence is visible before the note+original transaction
    // commits. Never expose a download that could mistake its preview for the
    // original while the metadata is not yet committed.
    const pendingStatus = store.noteSaveStatuses[activeNote.id];
    if (!stored && id.startsWith('img_') && (pendingStatus === 'saving' || pendingStatus === 'dirty' || pendingStatus === 'error')) {
      toast('Đang lưu ảnh gốc. Vui lòng thử lại.', {id:'note-original-pending'});
      return;
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    lightboxOwnerNoteIdRef.current = activeNote.id;
    setLightboxImage({
      id,
      url: src,
      name: stored?.name || img.alt || 'Ảnh chi tiết',
      size: stored?.size,
      originalAttachmentId: stored?.originalAttachmentId,
      originalSize: stored?.originalSize,
      originalSha256: stored?.originalSha256,
      createdAt: stored?.createdAt || activeNote.updatedAt,
    });
    handleResetLightboxZoom();
    playPopSound();
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    const occurrence = target.closest('.apple-file-attachment')?.getAttribute('data-file-occurrence-id');
    const owner = activeNoteIdRef.current;
    if (occurrence && owner) {
      const store = useNoteStore.getState();
      const status = store.noteSaveStatuses[owner];
      if ((status === 'saving' || status === 'dirty' || status === 'error') &&
          !store.notes.find(note => note.id === owner)?.content.includes(`data-file-occurrence-id="${occurrence}"`)) {
        e.preventDefault();
        e.stopPropagation();
        toast('Đang lưu tệp gốc. Vui lòng thử lại.', { id: 'note-file-pending' });
        return;
      }
    }

    // 1. Remove the exact clicked document card, not its deduplicated blob.
    const fileDeleteBtn = target.closest('.apple-file-delete-btn');
    if (fileDeleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      const badge = fileDeleteBtn.closest('.apple-file-attachment') as HTMLElement | null;
      const noteIdAtClick = activeNoteIdRef.current;
      if (badge && noteIdAtClick) void removeFileCardOccurrence(badge, noteIdAtClick);
      return;
    }

    const showMissingAttachmentToast = (badge: HTMLElement, noteId: string, oldFileId: string, ext: string) => {
      if (activeNoteIdRef.current !== noteId || !editorRef.current?.contains(badge)) return;
      toast.error(
        (t) => (
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              aria-hidden="true"
              className="w-6 h-6 rounded-full bg-[#ff3b30] text-white flex items-center justify-center shrink-0"
            >
              <SFExclamationmarkCircle size={15} />
            </div>
            <span className="text-[13px] leading-snug font-medium text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
              Không tìm thấy tệp trong bộ nhớ cục bộ
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toast.dismiss(t.id);
                if (activeNoteIdRef.current !== noteId || !editorRef.current?.contains(badge)) return;
                pendingReattachTargetRef.current = { badge, noteId, oldFileId, ext };
                reattachInputRef.current?.click();
              }}
              className="px-3 py-1 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/26 text-[#0071e3] dark:text-[#409cff] text-[12.5px] font-semibold whitespace-nowrap active:scale-95 transition-[transform,background-color] duration-micro ease-spring transform-gpu cursor-pointer shrink-0"
            >
              Đính kèm lại tệp
            </button>
          </div>
        ),
        { id: 'quicknote-attachment-missing', duration: 7000, className: 'toast-action-pill' }
      );
    };

    // 1b. Nhấp vào nút Tải xuống tệp đính kèm
    const fileDownloadBtn = target.closest('.apple-file-download-btn');
    if (fileDownloadBtn) {
      const badge = fileDownloadBtn.closest('.apple-file-attachment') as HTMLElement | null;
      if (badge) {
        const fileId = badge.getAttribute('data-file-id');
        const fileName = badge.getAttribute('data-file-name') || 'tep_tin';
        const fileExt = badge.getAttribute('data-file-ext') || fileName.split('.').pop()?.toLowerCase() || '';
        const downloadNoteId = activeNoteIdRef.current;
        if (fileId && downloadNoteId && !isNoteLocked) {
          e.preventDefault();
          e.stopPropagation();
          const actionKey = `dl:${fileId}`;
          if (pendingAttachmentActionRef.current.has(actionKey)) return;
          pendingAttachmentActionRef.current.add(actionKey);
          void attachmentService
            .downloadAttachment(fileId, fileName)
            .then((ok) => {
              if (!ok) {
                showMissingAttachmentToast(badge, downloadNoteId, fileId, fileExt);
              }
            })
            .finally(() => {
              pendingAttachmentActionRef.current.delete(actionKey);
            });
          return;
        }
      }
    }

    // 2. Delete one inline occurrence by its persistent ID.
    const imgDeleteBtn = target.closest('.apple-img-delete-btn');
    if (imgDeleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      const editor = editorRef.current;
      const image = imgDeleteBtn.closest('.apple-img-wrapper')?.querySelector('img');
      if (!editor || !image || !activeNote) return;
      bindNoteImageElements(editor, activeNote.images || []);
      const id = image.getAttribute('data-image-id');
      if (id) void handleDeleteImage(id);
      return;
    }

    // 3. Open the exact inline occurrence (also supports legacy zoom buttons).
    const imgZoomBtn = target.closest('.apple-img-zoom-btn');
    if (imgZoomBtn) {
      e.preventDefault();
      e.stopPropagation();
      const image = imgZoomBtn.closest('.apple-img-wrapper')?.querySelector('img');
      if (image) openInlineImage(image);
      return;
    }

    // 4. Nhấp vào nút Xem trước (Preview) hoặc click vào thẻ tệp đính kèm
    const previewBtn = target.closest('.apple-file-preview-btn');
    const badge = target.closest('.apple-file-attachment') as HTMLElement | null;
    if (previewBtn || (badge && !target.closest('.apple-file-delete-btn') && !target.closest('.apple-file-download-btn') && !target.closest('a'))) {
      const targetBadge = badge || (previewBtn?.closest('.apple-file-attachment') as HTMLElement | null);
      if (targetBadge) {
        e.preventDefault();
        e.stopPropagation();
        const previewNoteId = activeNoteIdRef.current;
        if (!previewNoteId || isNoteLocked) return;
        const fileId = targetBadge.getAttribute('data-file-id');
        const url = targetBadge.getAttribute('data-file-url') || targetBadge.querySelector('a')?.getAttribute('href') || '';
        const name = targetBadge.getAttribute('data-file-name') || targetBadge.querySelector('a')?.getAttribute('download') || 'Tệp đính kèm';
        const ext = targetBadge.getAttribute('data-file-ext') || name.split('.').pop()?.toLowerCase() || '';
        const size = targetBadge.getAttribute('data-file-size') || '';

        if (fileId) {
          const actionKey = `preview:${fileId}`;
          if (pendingAttachmentActionRef.current.has(actionKey)) return;
          pendingAttachmentActionRef.current.add(actionKey);
          void attachmentService
            .getAttachment(fileId)
            .then((att) => {
              if (att) {
                if (activeNoteIdRef.current !== previewNoteId || !editorRef.current?.contains(targetBadge)) return;
                filePreviewTargetRef.current = { badge: targetBadge, noteId: previewNoteId };
                setFilePreviewModal({ fileId, url: att.url, name, ext, size: att.sizeStr || size });
                playPopSound();
              } else {
                showMissingAttachmentToast(targetBadge, previewNoteId, fileId, ext);
              }
            })
            .finally(() => {
              pendingAttachmentActionRef.current.delete(actionKey);
            });
          return;
        }

        if (url) {
          filePreviewTargetRef.current = { badge: targetBadge, noteId: previewNoteId };
          setFilePreviewModal({ url, name, ext, size });
          playPopSound();
        }
      }
      return;
    }

    // 5. Nhấp vào ảnh để phóng to Lightbox (loại trừ khi bấm trúng các nút tác vụ xóa/phóng to/tải về)
    const imgEl = target.closest('img');
    if (
      imgEl &&
      editorRef.current?.contains(imgEl) &&
      !target.closest('.apple-img-delete-btn') &&
      !target.closest('.apple-img-zoom-btn') &&
      !target.closest('.apple-img-download-btn')
    ) {
      e.preventDefault();
      e.stopPropagation();
      openInlineImage(imgEl);
      return;
    }

    // 6. Nhấp vào thực thể thông minh (SĐT / Email / Link) trong nội dung ghi chú
    const entityEl = target.closest('a.apple-note-entity') as HTMLAnchorElement | null;
    if (entityEl && editorRef.current?.contains(entityEl)) {
      e.preventDefault();
      const entityType = (entityEl.getAttribute('data-smart-entity') || 'url') as NoteSmartEntityType;
      const rawEntityValue = entityEl.getAttribute('data-entity-value') || entityEl.getAttribute('href') || '';
      const rawEntityHref = entityEl.getAttribute('href') || '';
      const safeHttpHref = entityType === 'url' ? toSafeHttpHref(rawEntityValue || rawEntityHref) : '';
      const entityValue = entityType === 'url' ? safeHttpHref : rawEntityValue;
      const entityHref = entityType === 'url' ? safeHttpHref : rawEntityHref;
      const entityLabel = entityEl.getAttribute('data-entity-label') || entityEl.textContent?.trim() || entityValue;

      // Ctrl+Click / Cmd+Click: mở trực tiếp hành động chính
      if (e.ctrlKey || e.metaKey) {
        if (entityType === 'url') {
          if (safeHttpHref) {
            window.open(safeHttpHref, '_blank', 'noopener,noreferrer');
            toast.success('Đang mở liên kết...', { duration: 1400 });
          }
        } else if (entityType === 'email' && entityValue.trim()) {
          window.location.href = `mailto:${encodeURIComponent(entityValue.trim())}`;
        } else if (entityType === 'phone' && entityValue.trim()) {
          const safeZaloHref = isZaloEligiblePhone(entityValue) ? buildSafeZaloUrl(entityValue) : '';
          if (safeZaloHref) {
            window.open(safeZaloHref, '_blank', 'noopener,noreferrer');
            toast.success('Đang mở Zalo...', { duration: 1400 });
          } else {
            const dial = entityValue.replace(/[^\d+*#]/g, '');
            if (dial) window.location.href = `tel:${dial}`;
          }
        }
        setActiveEntityPopover(null);
        return;
      }

      // Nhấp thường (không bôi đen): mở thanh tác vụ nhanh ngay sát thực thể mà vẫn giữ con trỏ chỉnh sửa
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        const canvasRect = canvasRef.current?.getBoundingClientRect();
        const elRect = entityEl.getBoundingClientRect();
        if (canvasRect) {
          const rawLeft = elRect.left - canvasRect.left + elRect.width / 2;
          const halfGuard = Math.min(155, Math.max(80, Math.floor(canvasRect.width / 2) - 8));
          const clampedLeft = Math.max(halfGuard, Math.min(canvasRect.width - halfGuard, rawLeft));
          const spaceAbove = elRect.top - canvasRect.top;
          const spaceBelow = canvasRect.bottom - elRect.bottom;
          // Prefer opening cleanly below the entity so it never covers password/text lines or file cards above
          const openUp = spaceBelow < 48 && spaceAbove >= 48;
          const top = openUp
            ? Math.max(4, elRect.top - canvasRect.top - 46)
            : Math.min(canvasRect.height - 42, elRect.bottom - canvasRect.top + 8);
          setActiveEntityPopover({
            type: entityType,
            value: entityValue,
            label: entityLabel,
            href: entityHref,
            top,
            left: clampedLeft,
            openUp,
          });
          playPopSound();
        }
      }
      return;
    }

    if (activeEntityPopover) {
      setActiveEntityPopover(null);
    }
    handleEditorSelect();
  };

  // ──────── Detected Smart Entities (Phone / Email / Link) for Quick Action Strip ────────
  const entityInput = useMemo(() => ({ id: hydratedDraftOwner, mode: editorMode, content: editorMode === 'checklist' ? localChecklist : localContent }), [hydratedDraftOwner, editorMode, localChecklist, localContent]);
  const deferredEntityInput = useDeferredValue(entityInput);
  const detectedNoteEntities = useMemo(() => {
    if (!isOpen || isNoteLocked || deferredEntityInput.id !== activeNote?.id || deferredEntityInput.mode !== editorMode) return [];
    return extractNoteActionEntities(editorMode === 'checklist' ? deferredEntityInput.content : extractPlainText(deferredEntityInput.content));
  }, [isOpen, isNoteLocked, activeNote?.id, editorMode, deferredEntityInput]);

  // Formatting Toolbar horizontal overflow fade detection (UX-09)
  const formatToolbarRef = useRef<HTMLDivElement>(null);
  const [formatToolbarOverflow, setFormatToolbarOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const updateFormatToolbarOverflow = useCallback(() => {
    const el = formatToolbarRef.current;
    if (!el) {
      setFormatToolbarOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const nextLeft = el.scrollLeft > 2;
    const nextRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setFormatToolbarOverflow((prev) =>
      prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight }
    );
  }, []);

  useEffect(() => {
    const el = formatToolbarRef.current;
    if (!el) return;
    updateFormatToolbarOverflow();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateFormatToolbarOverflow) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
    };
  }, [isCompactWindow, editorMode, updateFormatToolbarOverflow]);

  // Smart Entities Strip horizontal wheel scrolling & dynamic edge-fade / chevron overflow detection
  const entitiesStripRef = useRef<HTMLDivElement>(null);
  const [entitiesStripOverflow, setEntitiesStripOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const updateEntitiesStripOverflow = useCallback(() => {
    const el = entitiesStripRef.current;
    if (!el) {
      setEntitiesStripOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const nextLeft = el.scrollLeft > 2;
    const nextRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEntitiesStripOverflow((prev) =>
      prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight }
    );
  }, []);

  useEffect(() => {
    const el = entitiesStripRef.current;
    if (!el) return;
    updateEntitiesStripOverflow();
    const rafId = window.requestAnimationFrame(updateEntitiesStripOverflow);
    const handleStripWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
        updateEntitiesStripOverflow();
      }
    };
    el.addEventListener('wheel', handleStripWheel, { passive: false });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateEntitiesStripOverflow) : null;
    ro?.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('wheel', handleStripWheel);
      ro?.disconnect();
    };
  }, [activeNoteId, detectedNoteEntities, isCompactWindow, updateEntitiesStripOverflow]);

  // ──────── Parse Checklist Rows & match taskReminders ────────
  const checklistRows: ChecklistRow[] = useMemo(() => {
    const raw = localChecklist || '';
    const lines = raw.split('\n');
    const rows: ChecklistRow[] = [];
    const taskReminders = activeNote?.taskReminders || [];

    lines.forEach((line, idx) => {
      const match = line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      if (match) {
        const taskText = match[2];
        const trimmed = taskText.trim();
        // Match primarily by trimmed task text, or by task id
        const reminder = taskReminders.find(
          (tr) => (tr.taskText.trim() === trimmed || tr.id === `task-${idx}`) && !tr.reminderCompleted
        );
        const taskId = reminder ? reminder.id : `task-${idx}`;

        rows.push({
          lineIndex: idx,
          taskId,
          completed: match[1].toLowerCase() === 'x',
          text: taskText,
          reminderAt: reminder?.reminderAt || null,
        });
      }
    });
    return rows;
  }, [localChecklist, activeNote?.taskReminders]);

  const checklistTasks = checklistRows.filter((row) => row.text.trim());
  const checklistTotal = checklistTasks.length;
  const checklistCompleted = checklistTasks.filter((row) => row.completed).length;
  const checklistPercent = checklistTotal > 0 ? Math.round((checklistCompleted / checklistTotal) * 100) : 0;

  // Toggle single checklist row directly in note (cancels any pending text debounce so stale [ ] never overwrites [x])
  const handleToggleChecklistRow = (lineIndex: number) => {
    playPopSound();
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const lines = localChecklistRef.current.split('\n');
    const targetLine = lines[lineIndex];
    if (!targetLine) return;

    const match = targetLine.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
    if (match && match[2].trim()) {
      const isCurrentlyChecked = match[1].toLowerCase() === 'x';
      const nextChecked = !isCurrentlyChecked;
      const newCheck = nextChecked ? 'x' : ' ';
      const taskTrimmed = match[2].trim();
      lines[lineIndex] = `- [${newCheck}] ${match[2]}`;
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;
      const targetNoteId = activeNote?.id || activeNoteIdRef.current;
      if (targetNoteId) {
        const existingReminders = activeNote?.taskReminders;
        const syncedReminders = Array.isArray(existingReminders)
          ? existingReminders.map((tr) =>
              tr.id === `task-${lineIndex}` || tr.taskText.trim() === taskTrimmed
                ? { ...tr, reminderCompleted: nextChecked }
                : tr
            )
          : existingReminders;
        void updateNote(targetNoteId, {
          checklistContent: newContent,
          ...(syncedReminders !== undefined ? { taskReminders: syncedReminders } : {}),
        }).catch(() => {});
      }
    }
  };

  // Update text of single checklist row with synchronized reminder tracking & Math Notes
  const handleUpdateChecklistRowText = (lineIndex: number, newText: string) => {
    const lines = localChecklistRef.current.split('\n');
    const targetLine = lines[lineIndex];
    if (!targetLine) return;

    const match = targetLine.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
    if (match) {
      // Calculate inline math if user just typed '='
      const isTypingEqual = newText.endsWith('=') && newText.length > (match[2] || '').length;
      let finalText = newText;
      if (isTypingEqual) {
        const mathRes = tryCalculateInlineMath(newText, newText.length);
        if (mathRes) {
          finalText = mathRes.newText;
          setMathAnimatedRowIndex(lineIndex);
          setTimeout(() => setMathAnimatedRowIndex(null), 1200);
          playPopSound();
        }
      }

      const oldTrimmed = match[2].trim();
      const nextTrimmed = finalText.trim();
      lines[lineIndex] = `- [${match[1]}] ${finalText}`;
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;

      // Seamlessly keep active reminder bound to updated task text
      let updatedReminders = activeNote?.taskReminders || [];
      if (oldTrimmed && nextTrimmed && oldTrimmed !== nextTrimmed) {
        updatedReminders = updatedReminders.map((tr) => {
          if (tr.taskText.trim() === oldTrimmed) {
            return { ...tr, taskText: nextTrimmed };
          }
          return tr;
        });
      }

      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      const targetNoteId = activeNote?.id || activeNoteIdRef.current;
      if (targetNoteId) useNoteStore.getState().markNoteDirty(targetNoteId, 'checklistContent');
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        if (targetNoteId) {
          void updateNote(targetNoteId, { checklistContent: newContent, taskReminders: updatedReminders }).catch(() => {});
        }
      }, 750);
    }
  };

  // Delete single checklist row & cleanly purge only its associated reminder
  const handleDeleteChecklistRow = (lineIndex: number) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const lines = localChecklistRef.current.split('\n');
    const targetLine = lines[lineIndex];
    let deletedText = '';
    if (targetLine) {
      const match = targetLine.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      if (match) deletedText = match[2].trim();
    }
    lines.splice(lineIndex, 1);
    const newContent = lines.join('\n');
    setLocalChecklist(newContent);
    localChecklistRef.current = newContent;

    // Clean up task reminder for this deleted row by text and row id
    const currentReminders = activeNote?.taskReminders || [];
    const filteredReminders = deletedText
      ? currentReminders.filter((tr) => tr.taskText.trim() !== deletedText)
      : currentReminders;

    const targetNoteId = activeNote?.id || activeNoteIdRef.current;
    if (targetNoteId) {
      void updateNote(targetNoteId, { checklistContent: newContent, taskReminders: filteredReminders });
    }
  };

  // Insert a new checklist row below lineIndex or at end
  const handleInsertChecklistRowAfter = (lineIndex?: number) => {
    const lines = localChecklist.split('\n');
    const isEmptyChecklistLine = (line: string) => {
      const match = line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      return Boolean(match && !match[2].trim());
    };
    let focusLineIndex: number;
    let contentChanged = false;

    if (lineIndex !== undefined && lineIndex >= 0) {
      if (isEmptyChecklistLine(lines[lineIndex] || '')) {
        focusLineIndex = lineIndex;
      } else {
        const existingEmptyIndex = lines.findIndex(
          (line, index) => index > lineIndex && isEmptyChecklistLine(line)
        );
        if (existingEmptyIndex >= 0) {
          focusLineIndex = existingEmptyIndex;
        } else {
          focusLineIndex = lineIndex + 1;
          lines.splice(focusLineIndex, 0, '- [ ] ');
          contentChanged = true;
        }
      }
    } else {
      const existingEmptyIndex = lines.map(isEmptyChecklistLine).lastIndexOf(true);
      if (existingEmptyIndex >= 0) {
        focusLineIndex = existingEmptyIndex;
      } else {
        if (lines.length === 1 && lines[0].trim() === '') {
          lines[0] = '- [ ] ';
          focusLineIndex = 0;
        } else {
          focusLineIndex = lines.length;
          lines.push('- [ ] ');
        }
        contentChanged = true;
      }
    }

    if (activeNoteIdRef.current) pendingChecklistFocusRef.current = { noteId: activeNoteIdRef.current, lineIndex: focusLineIndex };
    if (contentChanged) {
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { checklistContent: newContent });
      }
    }

    // Focus only the originating Note/line after the React commit. The owner
    // reveal above never scrolls the dashboard or a different Note.
    if (!contentChanged) focusPendingChecklistRow();
  };

  // Complete / Uncomplete all checklist rows
  const handleToggleAllChecklist = (completed: boolean) => {
    const char = completed ? 'x' : ' ';
    const lines = localChecklist.split('\n');
    const updated = lines.map((line) => {
      const match = line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      if (match && match[2].trim()) {
        return line.replace(/^(?:-\s*)?\[([ xX])\]/, `- [${char}]`);
      }
      return line;
    });
    const newContent = updated.join('\n');
    setLocalChecklist(newContent);
    localChecklistRef.current = newContent;
    if (activeNoteIdRef.current) {
      updateNote(activeNoteIdRef.current, { checklistContent: newContent });
    }
  };

  // 1-Click copy whole note
  const handleCopyNote = async () => {
    if (!activeNote || isNoteLocked) return;
    const title = localTitle.trim() || activeNote?.title || 'Ghi chú';
    const plain = editorMode === 'checklist' ? localChecklistRef.current : extractPlainText(localContentRef.current);
    let text = `${title}\n\n${plain}`.trim();
    if (activeNote.images && activeNote.images.length > 0) {
      text += `\n\n[Đính kèm ${activeNote.images.length} hình ảnh]`;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Đã sao chép nội dung ghi chú!', { id: 'note-copied' });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép nội dung.', { id: 'note-copied' });
    }
  };

  // Pro Zalo Message Copy (supports 'work' standard & 'compact' styles, with To-do progress & reminder times)
  const handleCopyZaloMessage = async (style: ZaloMessageStyle = 'work') => {
    if (!activeNote) return;
    setShowZaloMenu(false);
    const title = localTitle.trim() || activeNote.title || (editorMode === 'checklist' ? 'Danh sách công việc' : 'Ghi chú');
    const rawContent = editorMode === 'checklist' ? localChecklist : localContent;
    const cleanText = formatNoteForZaloMessage(title, rawContent, editorMode === 'checklist', {
      style,
      taskReminders: activeNote.taskReminders,
    });
    if (!cleanText.trim()) {
      toast.error('Ghi chú chưa có nội dung để sao chép.');
      return;
    }
    try {
      await navigator.clipboard.writeText(cleanText);
      setCopiedZalo(true);
      toast.success(
        style === 'work'
          ? 'Đã chép tin nhắn chuẩn Zalo công việc!'
          : 'Đã chép bản tin nhắn gọn nhanh!',
        { id: 'note-copied-zalo' }
      );
      setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép nội dung.', { id: 'note-copied-zalo' });
    }
  };

  // Render cohesive Apple HIG SF Symbol squircle for template row
  const renderTemplateIcon = (icon: QuickNoteTemplateIcon, _color: QuickNoteTemplate['color']) => {
    const IconEl =
      icon === 'calendar' ? (
        <SFCalendar size={14} />
      ) : icon === 'transfer' ? (
        <SFArrowLeftArrowRight size={14} />
      ) : icon === 'cart' ? (
        <SFCart size={14} />
      ) : icon === 'tag' ? (
        <SFTag size={14} />
      ) : icon === 'sparkles' ? (
        <SFSparkles size={14} />
      ) : icon === 'meeting' ? (
        <SFPerson2 size={14} />
      ) : icon === 'sunrise' ? (
        <SFSunrise size={14} />
      ) : icon === 'checklist' ? (
        <SFCheckmarkSquare size={14} />
      ) : icon === 'flag' ? (
        <SFFlag size={14} />
      ) : (
        <SFDocument size={14} />
      );
    return (
      <span className="w-[30px] h-[30px] rounded-[9px] flex items-center justify-center shrink-0 bg-black/[0.045] dark:bg-white/[0.08] text-[#0071e3] dark:text-[#4da6ff] group-hover/tpl:bg-[#0071e3]/14 dark:group-hover/tpl:bg-[#2997ff]/22 transition-colors">
        {IconEl}
      </span>
    );
  };

  // Data-safe template application:
  // - NEVER mutates activeNote.noteType or deletes taskReminders
  // - In 'smart' mode: fills in place ONLY if current same-type page is empty & has no reminders;
  //   otherwise creates a brand-new Note/To-do so existing content & reminders are 100% preserved.
  // - In 'append' mode: safely appends template blocks to the bottom of the current same-type page.
  const handleApplyTemplate = async (
    template: QuickNoteTemplate,
    strategy: 'smart' | 'append' = 'smart'
  ) => {
    setShowTemplatesMenu(false);
    const tplType: 'note' | 'checklist' = template.noteType === 'checklist' ? 'checklist' : 'note';
    const activeType: 'note' | 'checklist' =
      activeNote?.noteType === 'checklist' || editorMode === 'checklist' ? 'checklist' : 'note';

    const hasReminders = Boolean(activeNote?.taskReminders && activeNote.taskReminders.length > 0);
    const hasExistingChecklist =
      localChecklist
        .split('\n')
        .map((l) => l.replace(/^(?:-\s*)?\[[ xX]?\]\s*/, '').trim())
        .filter(Boolean).length > 0;
    const hasExistingNoteText = extractPlainText(localContent).trim().length > 0;
    const hasExistingContent =
      activeType === 'checklist' ? hasExistingChecklist || hasReminders : hasExistingNoteText;

    // Append mode (only allowed when activeNote matches template type)
    if (strategy === 'append' && activeNote && activeType === tplType) {
      if (tplType === 'checklist') {
        const tplChecklist = (template.checklistContent || '').trim();
        const existing = localChecklist.trim();
        const nextChecklist = existing ? `${existing}\n${tplChecklist}` : tplChecklist;
        setLocalChecklist(nextChecklist);
        localChecklistRef.current = nextChecklist;
        updateNote(activeNote.id, { checklistContent: nextChecklist });
        return;
      }

      const safeTemplateHtml = sanitizeNoteHTML(template.contentHtml);
      const nextHtml = hasExistingNoteText
        ? `${localContent}<p><br></p>${safeTemplateHtml}`
        : safeTemplateHtml;
      setLocalContent(nextHtml);
      localContentRef.current = nextHtml;
      if (editorRef.current) {
        editorRef.current.innerHTML = sanitizeNoteHTML(nextHtml);
      }
      updateNote(activeNote.id, { content: nextHtml });
      return;
    }

    // Smart mode: if no activeNote, or type mismatch, or activeNote already has content/reminders -> create a NEW page
    if (!activeNote || activeType !== tplType || hasExistingContent) {
      const initialPayload =
        tplType === 'checklist'
          ? template.checklistContent || '- [ ] '
          : sanitizeNoteHTML(template.contentHtml);
      const created = await createNote(tplType, initialPayload, template.title);
      const state = useNoteStore.getState();
      if (state.isOpen && state.activeNoteId === created.id) {
        setEditorMode(tplType === 'checklist' ? 'checklist' : 'text');
        setTypeFilter(tplType);
      }
      toast.success(
        `Đã tạo ${tplType === 'checklist' ? 'To-do' : 'ghi chú'} mới từ mẫu "${template.name}" (dữ liệu cũ vẫn nguyên vẹn)`,
        { id: 'note-template' }
      );
      return;
    }

    // Active page is same type & completely empty (no content, no reminders): fill cleanly in place
    const currentTitle = localTitle.trim();
    const shouldReplaceTitle =
      !currentTitle ||
      currentTitle === 'Ghi chú mới' ||
      currentTitle === 'Danh sách việc mới';
    const nextTitle = shouldReplaceTitle ? template.title : localTitle;

    if (tplType === 'checklist') {
      const tplChecklist = template.checklistContent || '- [ ] ';
      setLocalTitle(nextTitle);
      localTitleRef.current = nextTitle;
      setLocalChecklist(tplChecklist);
      localChecklistRef.current = tplChecklist;
      updateNote(activeNote.id, {
        title: nextTitle,
        checklistContent: tplChecklist,
      });
      return;
    }

    const safeTemplateHtml = sanitizeNoteHTML(template.contentHtml);
    setLocalTitle(nextTitle);
    localTitleRef.current = nextTitle;
    setLocalContent(safeTemplateHtml);
    localContentRef.current = safeTemplateHtml;
    if (editorRef.current) {
      editorRef.current.innerHTML = sanitizeNoteHTML(safeTemplateHtml);
    }
    updateNote(activeNote.id, {
      title: nextTitle,
      content: safeTemplateHtml,
    });
  };

  // Custom Template CRUD handlers
  const handleOpenSaveCurrentAsTemplate = () => {
    setShowTemplatesMenu(false);
    const currentType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
    const currentTitle = localTitle.trim() || (currentType === 'checklist' ? 'Mẫu To-do của tôi' : 'Mẫu ghi chú của tôi');
    const bodyText =
      currentType === 'checklist'
        ? localChecklist
            .split('\n')
            .map((l) => l.replace(/^(?:-\s*)?\[[ xX]?\]\s*/, '').trim())
            .filter(Boolean)
            .join('\n')
        : extractPlainText(localContent).trim();
    setTemplateDraft({
      name: currentTitle,
      subtitle: currentType === 'checklist' ? 'Mẫu danh sách việc tự tạo' : 'Mẫu ghi chú tự tạo',
      noteType: currentType,
      title: currentTitle,
      bodyText,
    });
    setShowCustomTemplateModal(true);
  };

  const handleOpenNewCustomTemplate = () => {
    setShowTemplatesMenu(false);
    const currentType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
    setTemplateDraft({
      name: '',
      subtitle: '',
      noteType: currentType,
      title: '',
      bodyText: '',
    });
    setShowCustomTemplateModal(true);
  };

  const handleSaveTemplateDraft = () => {
    const cleanName = templateDraft.name.trim();
    const cleanBody = templateDraft.bodyText.trim();
    if (!cleanName) {
      toast.error('Vui lòng nhập tên mẫu.');
      return;
    }
    if (!cleanBody) {
      toast.error('Vui lòng nhập nội dung mẫu.');
      return;
    }
    const cleanTitle = templateDraft.title.trim() || cleanName;
    const cleanSubtitle =
      templateDraft.subtitle.trim() ||
      (templateDraft.noteType === 'checklist' ? 'Mẫu To-do tùy chỉnh' : 'Mẫu ghi chú tùy chỉnh');

    const checklistContent =
      templateDraft.noteType === 'checklist'
        ? cleanBody
            .split('\n')
            .map((l) => l.replace(/^(?:-\s*)?\[[ xX]?\]\s*/, '').trim())
            .filter(Boolean)
            .map((l) => `- [ ] ${l}`)
            .join('\n')
        : undefined;

    const contentHtml =
      templateDraft.noteType === 'note'
        ? sanitizeNoteHTML(cleanBody.split('\n').map((line) => line.trim() ? `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` : '<p><br></p>').join(''))
        : '';

    const updated = saveCustomNoteTemplate({
      id: templateDraft.id,
      name: cleanName,
      subtitle: cleanSubtitle,
      icon: templateDraft.noteType === 'checklist' ? 'checklist' : 'custom',
      color: templateDraft.noteType === 'checklist' ? 'emerald' : 'blue',
      noteType: templateDraft.noteType,
      title: cleanTitle,
      contentHtml,
      checklistContent,
    });
    setCustomTemplates(updated);
    setShowCustomTemplateModal(false);
    toast.success(`Đã lưu mẫu "${cleanName}"!`, { id: 'custom-template-saved' });
  };

  const handleDeleteCustomTemplate = (tpl: QuickNoteTemplate, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = deleteCustomNoteTemplate(tpl.id);
    setCustomTemplates(updated);
    toast.success(`Đã xóa mẫu "${tpl.name}"`, { id: 'custom-template-deleted' });
  };

  // Insert OCR extracted text (full or selected snippet) into active Note or To-do
  const handleInsertOcrIntoActiveNote = (overrideText?: string | React.SyntheticEvent) => {
    if (!activeNote) return;
    const textToInsert = (typeof overrideText === 'string' ? overrideText : (ocrDraftDirtyRef.current ? ocrDraftText : (ocrDraftText || liveTextStatus.fullText || ''))).trim();
    if (!textToInsert) {
      toast.error('Chưa có nội dung chữ để chèn.');
      return;
    }
    if (editorMode === 'checklist' || activeNote.noteType === 'checklist') {
      const newLines = textToInsert
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `- [ ] ${l}`)
        .join('\n');
      const existing = localChecklist.trim();
      const nextChecklist = existing ? `${existing}\n${newLines}` : newLines;
      setLocalChecklist(nextChecklist);
      localChecklistRef.current = nextChecklist;
      updateNote(activeNote.id, { checklistContent: nextChecklist });
      toast.success('Đã chèn nội dung vào danh sách To-do!', { id: 'ocr-insert-note' });
    } else {
      const blocksHtml = sanitizeNoteHTML(textToInsert.split('\n').map((line) => line.trim() ? `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` : '<p><br></p>').join(''));
      const hasExisting = extractPlainText(localContent).trim().length > 0;
      const nextHtml = hasExisting ? `${localContent}<p><br></p>${blocksHtml}` : blocksHtml;
      setLocalContent(nextHtml);
      localContentRef.current = nextHtml;
      if (editorRef.current) {
        editorRef.current.innerHTML = sanitizeNoteHTML(nextHtml);
      }
      updateNote(activeNote.id, { content: nextHtml });
      toast.success('Đã chèn nội dung trích xuất vào ghi chú!', { id: 'ocr-insert-note' });
    }
    setShowOcrPanel(false);
    setLightboxImage(null);
    handleResetLightboxZoom();
  };

  // ──────── Individual Task Reminder Handlers ────────
  const handleSaveIndividualTaskReminder = async (
    _lineIndex: number,
    taskId: string,
    taskText: string,
    datetimeStr: string | null,
    optEmail?: string,
    optNotifyEmail?: boolean
  ) => {
    if (!activeNote) return;

    if (reminderDesktop) {
      await reminderService.requestNotificationPermission();
    }

    const currentReminders = [...(activeNote.taskReminders || [])];
    const filtered = currentReminders.filter((tr) => tr.id !== taskId && tr.taskText !== taskText);

    if (datetimeStr) {
      const iso = new Date(datetimeStr).toISOString();
      filtered.push({
        id: taskId,
        taskText: taskText.trim() || 'Việc cần làm',
        reminderAt: iso,
        reminderCompleted: false,
      });

      toast.success(
        `⏰ Đã đặt giờ nhắc: "${(taskText.trim() || 'Mục này').slice(0, 24)}" lúc ${new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
        { id: 'task-reminder' }
      );
    } else {
      toast.success('Đã hủy lịch nhắc việc này', { id: 'task-reminder-cancel' });
    }

    const updates: Partial<QuickNoteItem> = { taskReminders: filtered };
    if (optNotifyEmail !== undefined) updates.reminderNotifyEmail = optNotifyEmail;
    if (optEmail !== undefined) {
      updates.reminderEmail = optEmail.trim() || null;
      if (optEmail.trim()) reminderService.setPreferredEmail(optEmail.trim());
    }

    updateActiveNote(updates);
  };

  // ──────── Main Note Reminder Handlers ────────
  const handleOpenReminderModal = () => {
    setShowFloatingAiMenu(false);
    setShowLockConfigModal(false);
    if (activeNote?.reminderAt) {
      try {
        setReminderDate(toDatetimeLocal(new Date(activeNote.reminderAt)));
      } catch {
        setReminderDate(toDatetimeLocal(new Date(Date.now() + 30 * 60 * 1000)));
      }
    } else {
      setReminderDate(toDatetimeLocal(new Date(Date.now() + 30 * 60 * 1000)));
    }
    setReminderDesktop(activeNote?.reminderNotifyDesktop ?? true);
    setReminderNotifyEmail(activeNote?.reminderNotifyEmail ?? true);
    const existingEmail = activeNote?.reminderEmail || reminderService.getPreferredEmail() || '';
    setReminderEmail(existingEmail);
    reminderService.getSmtpStatus().then((st) => {
      setSmtpStatus(st);
      if (st.fullUser && !existingEmail) {
        setReminderEmail(st.fullUser);
      }
    }).catch(() => {});
    setShowReminderModal(true);
  };

  const handleSendTestEmail = async () => {
    const dest = reminderEmail.trim() || reminderService.getPreferredEmail();
    if (!dest || !dest.includes('@')) {
      toast.error('Vui lòng nhập địa chỉ email nhận hợp lệ!');
      return;
    }
    setIsSendingTestEmail(true);
    toast.loading('Đang gửi thử email nhắc việc...', { id: 'test-email' });
    try {
      const res = await reminderService.sendAutomatedEmail({
        to: dest,
        subject: `[Buyo] Thử nghiệm nhắc việc: ${localTitle.trim() || activeNote?.title || 'Ghi chú công việc'}`,
        content: `Xin chào,\n\nĐây là email kiểm tra tính năng nhắc nhở tự động từ Buyo • Trợ lý Thu mua.\n\nThời gian gửi: ${new Date().toLocaleString('vi-VN')}`,
        noteTitle: localTitle.trim() || activeNote?.title || 'Ghi chú công việc',
        taskText: 'Kiểm tra nhận thông báo công việc qua email thành công',
      });
      toast.dismiss('test-email');
      if (res.success) {
        toast.success(`Đã gửi thành công email thử nghiệm tới ${dest}!`);
        reminderService.setPreferredEmail(dest);
      } else {
        toast.error(res.message || 'Không thể gửi email. Kiểm tra lại cấu hình SMTP.', { duration: 6000 });
        if (res.configured === false) {
          setShowSmtpConfig(true);
        }
      }
    } catch (err: any) {
      toast.dismiss('test-email');
      toast.error(err.message || 'Lỗi khi gửi email', { duration: 5000 });
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  const handleSaveSmtpConfig = async () => {
    if (!smtpEmailInput.trim() || !smtpPassInput.trim()) {
      toast.error('Vui lòng nhập email gửi và mật khẩu ứng dụng Gmail (App Password)');
      return;
    }
    setIsConfiguringSmtp(true);
    toast.loading('Đang kiểm tra kết nối với máy chủ gửi thư...', { id: 'smtp-cfg' });
    try {
      const res = await reminderService.configureSmtp({
        user: smtpEmailInput.trim(),
        pass: smtpPassInput.trim(),
        senderName: 'Buyo • Trợ lý Thu mua',
      });
      toast.dismiss('smtp-cfg');
      if (res.success) {
        toast.success('Đã kết nối máy chủ gửi email thành công!');
        setSmtpStatus({
          configured: true,
          smtpUser: smtpEmailInput.trim(),
          senderName: 'Buyo • Trợ lý Thu mua',
        });
        setShowSmtpConfig(false);
      } else {
        toast.error(res.message || 'Lỗi kết nối máy chủ SMTP', { duration: 6000 });
      }
    } catch (err: any) {
      toast.dismiss('smtp-cfg');
      toast.error(err.message || 'Không thể kết nối máy chủ SMTP', { duration: 5000 });
    } finally {
      setIsConfiguringSmtp(false);
    }
  };

  const handleApplyPreset = (minutesAhead: number) => {
    const target = new Date(Date.now() + minutesAhead * 60 * 1000);
    setReminderDate(toDatetimeLocal(target));
  };

  const handleApplyPresetTime = (hours: number, minutes: number, tomorrow = false) => {
    const target = new Date();
    if (tomorrow) target.setDate(target.getDate() + 1);
    target.setHours(hours, minutes, 0, 0);
    if (!tomorrow && target.getTime() <= Date.now()) {
      target.setDate(target.getDate() + 1);
    }
    setReminderDate(toDatetimeLocal(target));
  };

  const handleApplyNextMonday = () => {
    const target = new Date();
    const day = target.getDay();
    const diff = target.getDate() + ((7 - day + 1) % 7 || 7);
    target.setDate(diff);
    target.setHours(8, 30, 0, 0);
    setReminderDate(toDatetimeLocal(target));
  };

  const handleSaveReminder = async () => {
    if (!activeNote) return;

    if (!reminderDate) {
      toast.error('Vui lòng chọn thời gian nhắc nhở');
      return;
    }
    const cleanEmail = reminderEmail.trim() || reminderService.getPreferredEmail();
    if (reminderNotifyEmail && (!cleanEmail || !cleanEmail.includes('@'))) {
      toast.error('Vui lòng nhập địa chỉ email người nhận hợp lệ!');
      return;
    }
    const reminderIso = new Date(reminderDate).toISOString();

    if (reminderDesktop) {
      const granted = await reminderService.requestNotificationPermission();
      if (!granted) {
        toast('Hãy cấp quyền thông báo trên trình duyệt để nhận chuông nhắc');
      }
    }

    if (reminderNotifyEmail && cleanEmail) {
      reminderService.setPreferredEmail(cleanEmail);
    }

    updateActiveNote({
      reminderAt: reminderIso,
      reminderNotifyDesktop: reminderDesktop,
      reminderNotifyEmail: reminderNotifyEmail,
      reminderEmail: cleanEmail || null,
      reminderCompleted: false,
    });

    setShowReminderModal(false);
    toast.success(
      `⏰ Đã đặt lịch nhắc: ${new Date(reminderIso).toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
      })}${reminderNotifyEmail && reminderEmail.trim() ? ` (Kèm email gửi tới ${reminderEmail.trim()})` : ''}`,
      { id: 'reminder-saved' }
    );
  };

  const handleRemoveNoteReminder = () => {
    if (!activeNote) return;
    updateActiveNote({
      reminderAt: null,
      reminderCompleted: false,
    });
    setShowReminderModal(false);
    toast.success('Đã hủy lịch nhắc nhở toàn bộ ghi chú', { id: 'reminder-removed' });
  };

  if (!windowPresence.shouldRender) return null;
  const isExiting = isWindowClosing || !isOpen;

  const currentW = isCompactWindow
    ? compactSize.width
    : windowSize.width;
  const currentH = isCompactWindow
    ? compactSize.height
    : windowSize.height;

  const rightPx = isCompactWindow && compactPos
    ? Math.max(0, window.innerWidth - compactPos.x - currentW)
    : 0;
  const bottomPx = isCompactWindow && compactPos
    ? Math.max(0, window.innerHeight - compactPos.y - currentH)
    : 0;

  return createPortal(
    <>
      {/* Mobile Dimmed Backdrop Overlay */}
      {isMobileScreen && (
        <div
          className={cn(
            "fixed inset-0 bg-black/40 z-quick-note-backdrop",
            isExiting
              ? "liquid-backdrop-exit"
              : windowPresence.isEntered
                ? "liquid-backdrop-enter"
                : "apple-enter-prepare"
          )}
          onClick={handleCloseNote}
          aria-hidden="true"
        />
      )}
      {/* ─────────────────── Apple Liquid Glass Floating Window (Single Unified Window) ─────────────────── */}
      <div
        ref={windowRef}
        role="region"
        aria-label="Cửa sổ ghi chú nhanh"
        style={
          isMobileScreen
            ? {
                top: mobileViewport ? `${mobileViewport.top}px` : 0,
                left: 0,
                right: 0,
                width: '100vw',
                height: mobileViewport ? `${mobileViewport.height}px` : '100dvh',
                transformOrigin: 'bottom center',
              }
            : {
                right: `${rightPx}px`,
                bottom: `${bottomPx}px`,
                width: `${currentW}px`,
                height: `${currentH}px`,
                transformOrigin: isCompactWindow ? 'center' : 'bottom right',
              }
        }
        className={cn(
          "fixed z-quick-note bg-white dark:bg-[#1c1c1e] flex flex-col overflow-hidden overscroll-y-contain font-sans select-none",
          isMobileScreen
            ? cn(
                "rounded-none border-0 max-w-none max-h-[100dvh] shadow-none pt-[env(safe-area-inset-top,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]",
                mobileViewport?.isKeyboardOpen ? "pb-0" : "pb-[env(safe-area-inset-bottom,0px)]"
              )
            : cn(
                "max-w-[calc(100vw-32px)] max-h-[calc(100dvh-32px)]",
                isCompactWindow
                  ? "rounded-[26px]"
                  : "rounded-tl-[26px] rounded-tr-none rounded-br-none rounded-bl-none border-t border-l border-r-0 border-b-0 border-black/[0.08] dark:border-white/[0.14]",
                (isDraggingCompact || isResizing || isExiting || !windowPresence.isEntered)
                  ? "shadow-[0_18px_48px_-10px_rgba(0,0,0,0.14),0_4px_14px_-2px_rgba(0,0,0,0.06)] dark:shadow-[0_22px_56px_-10px_rgba(0,0,0,0.62)] transition-none select-none pointer-events-auto"
                  : isCompactWindow
                    ? "shadow-[0_12px_36px_-8px_rgba(0,0,0,0.09),0_2px_10px_-2px_rgba(0,0,0,0.04),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_16px_44px_-8px_rgba(0,0,0,0.52),0_4px_12px_-2px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.12)]"
                    : "shadow-[-4px_-4px_24px_rgba(0,0,0,0.05),-1px_-1px_6px_rgba(0,0,0,0.03),inset_1px_1px_0_rgba(255,255,255,0.9)] dark:shadow-[-6px_-6px_32px_rgba(0,0,0,0.36),-1px_-1px_10px_rgba(0,0,0,0.22),inset_1px_1px_0_rgba(255,255,255,0.12)]"
              ),
          isExiting
            ? (isMobileScreen ? (mobileViewport?.isKeyboardOpen ? "liquid-backdrop-exit pointer-events-none" : "apple-bottom-sheet-exit pointer-events-none") : "liquid-droplet-exit pointer-events-none")
            : windowPresence.isEntered
              ? (isMobileScreen ? (keyboardInterruptedEntrance ? "pointer-events-auto" : "apple-bottom-sheet-enter") : "liquid-droplet-enter")
              : "apple-enter-prepare"
        )}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return;
          if (isNoteLocked || textModeOpening || noteTransitionPending || useNoteStore.getState().resolvingOpen) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; return; }
          e.preventDefault();
          e.dataTransfer.dropEffect = editorMode === 'checklist' ? 'none' : 'copy';
          if (!isDraggingFile) setIsDraggingFile(true);
        }}
        onDragLeave={(e) => {
          if (!isDraggingFile) return;
          e.preventDefault();
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsDraggingFile(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          if (!activeNote || isNoteLocked || textModeOpening || noteTransitionPending || useNoteStore.getState().resolvingOpen) return;
          const targetNoteId = activeNote.id;
          const epoch = mediaContextRef.current.epoch;

          if (editorMode === 'checklist') {
            toast('Chế độ To-do chỉ quản lý danh sách việc cần làm. Vui lòng chuyển sang Ghi chú để đính kèm tệp tin.', {
              icon: 'ℹ️',
              id: 'note-drop-checklist-hint',
            });
            return;
          }

          const files = Array.from(e.dataTransfer.files);
          if (files.length === 0) return;

          try {
            const newAttachments: NoteImageAttachment[] = [];
            const originals: StoredAttachment[] = [];
            const fileOccurrences: string[] = [];
            let combinedHtml = '';

            const originalOnlyNames: string[] = [];
            for (const file of files) {
              if (isImageFile(file)) {
                const prepared = await prepareNoteImage(file, `Anh_${newAttachments.length + 1}.jpg`);
                if (prepared.image) newAttachments.push(prepared.image);
                if (prepared.original) originals.push(prepared.original);
                if (prepared.fileOccurrenceId) fileOccurrences.push(prepared.fileOccurrenceId);
                if (prepared.originalOnly) originalOnlyNames.push(file.name);
                combinedHtml += prepared.html;
              } else {
                const prepared = await prepareNoteDocument(file);
                originals.push(prepared.record);
                fileOccurrences.push(prepared.occurrenceId);
                combinedHtml += prepared.html;
              }
            }

            if (combinedHtml && isMediaTarget(targetNoteId, epoch)) {
              const beforeHtml = editorRef.current?.innerHTML ?? localContentRef.current ?? '';
              const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
              const currentImages = useNoteStore.getState().notes.find((note) => note.id === targetNoteId)?.images || [];
              const nextImages = [...currentImages, ...newAttachments];
              try {
                await updateNote(targetNoteId, { content: updatedHtml, images: nextImages }, undefined, originals);
              } catch (err) {
                rollbackImageInsertion(targetNoteId, beforeHtml, updatedHtml, newAttachments, fileOccurrences);
                throw err;
              }
              if (newAttachments.length > 0) {
                triggerPrefetchImagesLiveText(
                  newAttachments.map((a) => ({ id: a.id, url: a.url })),
                  { immediate: true }
                );
              }
              if (originalOnlyNames.length) toast(`Đã lưu tệp gốc (không hiển thị nội tuyến): ${originalOnlyNames.join(', ')}`, { id: 'note-image-original-only', duration: 5000 });
              playAppleChime();
            }
          } catch (err: any) {
            toast.error(err.message || 'Lỗi khi xử lý tệp', { id: 'note-drop-process' });
          }
        }}
      >
        {/* Mobile Sheet Drag Indicator Handle */}
        {isMobileScreen && (
          <div className="w-full flex items-center justify-center pt-2.5 pb-1 shrink-0 bg-transparent">
            <div className="w-10 h-1.5 rounded-full bg-black/20 dark:bg-white/20" />
          </div>
        )}

        {/* Invisible Resize Hitboxes (All 4 Edges: n, s, w, e & All 4 Corners: nw, ne, sw, se) - Desktop only */}
        {!isMobileScreen && (
          <>
            {/* 4 Edges */}
            <div
              onMouseDown={(e) => handleResizeStart(e, 'n')}
              className="absolute top-0 inset-x-6 h-2.5 cursor-ns-resize z-50 select-none bg-transparent touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 's')}
              className="absolute bottom-0 inset-x-6 h-2.5 cursor-ns-resize z-50 select-none bg-transparent touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'w')}
              className="absolute left-0 inset-y-6 w-2.5 cursor-ew-resize z-50 select-none bg-transparent touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'e')}
              className="absolute right-0 inset-y-6 w-2.5 cursor-ew-resize z-50 select-none bg-transparent touch-none"
            />

            {/* 4 Corners */}
            <div
              onMouseDown={(e) => handleResizeStart(e, 'nw')}
              className="absolute top-0 left-0 w-6 h-6 cursor-nwse-resize z-50 select-none bg-transparent rounded-tl-[28px] touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'ne')}
              className="absolute top-0 right-0 w-6 h-6 cursor-nesw-resize z-50 select-none bg-transparent rounded-tr-[28px] touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'sw')}
              className="absolute bottom-0 left-0 w-6 h-6 cursor-nesw-resize z-50 select-none bg-transparent rounded-bl-[28px] touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'se')}
              className="absolute bottom-0 right-0 w-6 h-6 cursor-nwse-resize z-50 select-none bg-transparent rounded-br-[28px] touch-none"
            />
          </>
        )}

        {/* Apple HIG Drag & Drop Overlay (Continuous Perimeter Ring + Elevated Surface Card) */}
        {dropOverlayPresence.shouldRender && (
          <div
            className={cn(
              "absolute inset-0 z-50 rounded-[inherit] bg-[#f5f5f7]/92 dark:bg-[#141418]/92 flex items-center justify-center p-5 pointer-events-none select-none",
              dropOverlayPresence.isExiting ? "apple-dropzone-scrim-exit" : "apple-dropzone-scrim-enter"
            )}
          >
            {/* Continuous perimeter focus ring hugging exact window geometry */}
            <div
              className={cn(
                "absolute inset-0 rounded-[inherit] border-2 transition-colors duration-popover",
                editorMode === 'checklist'
                  ? "border-amber-500/70 dark:border-amber-400/75"
                  : "border-[#0071e3]/75 dark:border-[#0a84ff]/80"
              )}
            />

            {/* Elevated Apple Drop Card - isolates copy cleanly from background note content */}
            <div
              className={cn(
                "relative z-10 w-full max-w-[324px] px-7 py-6 rounded-[24px] bg-white dark:bg-[#2c2c2e] flex flex-col items-center text-center",
                "shadow-[0_20px_50px_-12px_rgba(0,0,0,0.14),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.1)]",
                dropOverlayPresence.isExiting ? "apple-dropzone-card-exit" : "apple-dropzone-card-enter"
              )}
            >
              <div
                className={cn(
                  "w-[52px] h-[52px] rounded-[16px] text-white flex items-center justify-center mb-3.5",
                  editorMode === 'checklist'
                    ? "bg-[#ff9500]"
                    : "bg-[#0071e3] dark:bg-[#0a84ff]"
                )}
              >
                {editorMode === 'checklist' ? <SFCheckmarkSquare size={25} /> : <SFArrowDownToLine size={25} />}
              </div>

              <p className="text-[15px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                {editorMode === 'checklist' ? 'Chuyển sang Ghi chú để đính kèm' : 'Thả tệp hoặc ảnh vào đây'}
              </p>
              <p className="text-[12.5px] leading-[1.45] text-[#6e6e73] dark:text-[#a1a1a6] mt-1 text-balance">
                {editorMode === 'checklist'
                  ? 'Tab To-do chỉ quản lý danh sách việc cần làm'
                  : 'Tự động tối ưu và đính kèm vào ghi chú'}
              </p>

              {editorMode !== 'checklist' && (
                <div className="flex items-center justify-center gap-1.5 mt-3.5">
                  {['Ảnh', 'PDF', 'Word', 'Excel'].map((fmt) => (
                    <span
                      key={fmt}
                      className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-black/[0.045] dark:bg-white/[0.09] text-[#6e6e73] dark:text-[#d1d1d6]"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}


        <QuickNoteListDisclosureButton
          ref={noteListDisclosureRef}
          isOpen={showSidebar}
          isCompactWindow={isCompactWindow}
          isMobileScreen={isMobileScreen}
          panelRendered={sidebarPresence.shouldRender}
          editorMode={editorMode}
          onOpen={openNoteList}
          onClose={closeNoteList}
        />

        {/* ───────── Collapsible Notes List Sidebar (Absolute Overlay - không thu nhỏ editor) ───────── */}
        {!isCompactWindow && sidebarPresence.shouldRender && (
          <QuickNoteSidebar
            isExiting={sidebarPresence.isExiting}
            isMobileScreen={isMobileScreen}
            editorMode={editorMode}
            filteredNotes={filteredNotes}
            activeNoteId={activeNote?.id}
            unlockedNoteIds={unlockedNoteIds}
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            onClose={closeNoteList}
            onCreateNewNote={handleCreateNewNote}
            onSelectNote={handleSelectNote}
            onToggleLockNote={(noteId, isCurrentlyUnlocked) => {
              if (isCurrentlyUnlocked) {
                forgetUnlockedNote(noteId);
              } else {
                handleSelectNote(noteId);
                setTimeout(() => {
                  const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                  input?.focus();
                }, 50);
              }
            }}
            onTogglePinNote={togglePinNote}
            onRequestDeleteNote={setNoteToDelete}
          />
        )}

        {/* ───────── Main Editor Column ───────── */}
        <div data-sidebar-motion-key="note-editor" className={cn("flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative",
          showSidebar && !isCompactWindow && !isMobileScreen && "ml-[288px]")}
          inert={showSidebar && !isCompactWindow && isMobileScreen}>
          {/* Apple Window Title Bar */}
          <div
            onMouseDown={handleCompactHeaderMouseDown}
            data-note-header
            data-mobile={isMobileScreen ? 'true' : 'false'}
            data-many-actions={activeNote?.isLocked && unlockedNoteIds.includes(activeNote.id) ? 'true' : 'false'}
            className={cn(
              "h-12 px-3 sm:px-4 border-b border-black/[0.06] dark:border-white/10 flex items-center gap-2 sm:gap-2.5 shrink-0 bg-white/50 dark:bg-white/[0.02] select-none",
              isCompactWindow ? (isDraggingCompact ? "cursor-apple-grabbing" : "cursor-apple-grab") : "cursor-default"
            )}
            title={isCompactWindow ? "Kéo thả thanh này để di chuyển ghi chú tự do" : "Tab ghi chú chính cố định ở góc dưới phải"}
          >
            {/* Left Controls: Sidebar toggle + Brand + Compose Capsule */}
            <div data-note-header-leading className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              {!isCompactWindow && !showSidebar && <NoteListDisclosureSlot />}

              <div data-note-header-brand className="flex items-center gap-2 font-sans">
                <AppleNotesBadge size={22} />
                <span className="text-[13px] font-bold text-[#1d1d1f] dark:text-white hidden sm:inline">
                  Notes
                </span>
              </div>
            </div>

              {/* Apple macOS Fluid Mode Switcher Capsule - synced with project-wide useAppleTabSpring */}
              <QuickNoteModeSwitcher
                editorMode={editorMode}
                isCompactWindow={isCompactWindow}
                onSwitchMode={handleSwitchNoteMode}
                className="note-header-mode"
              />

              {/* Dedicated + Button to create a new note */}
              <button
                type="button"
                onClick={() => handleCreateNewNote(editorMode === 'checklist' ? 'checklist' : 'note')}
                data-note-header-create
                disabled={noteTransitionPending}
                className="w-9 h-9 sm:w-7 sm:h-7 shrink-0 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-[#0071e3]/15 hover:text-[#0071e3] dark:hover:text-[#2997ff] text-[#76767b] flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-micro ease-spring touch-manipulation cursor-pointer active:scale-90 ml-0.5 shadow-2xs"
                title="Tạo ghi chú / to-do mới (+)"
              >
                <SFPlus size={14} />
              </button>

            {/* Right Window Controls: Thứ tự chuẩn Apple: Khóa -> Phóng to thu nhỏ -> Đóng ngoài cùng (Hình 5) */}
            <div data-note-header-actions className="flex items-center gap-1.5 shrink-0 pl-2 ml-auto">
              {/* 1. Lock / Password Protection Button */}
              {activeNote && !noteTransitionPending && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!activeNote.isLocked) {
                        handleOpenLockConfig();
                      } else if (unlockedNoteIds.includes(activeNote.id)) {
                        handleLockActiveNoteImmediately();
                      } else {
                        // Ghi chú đang khóa: Chỉ focus vào ô nhập PIN và rung nhắc người dùng, tuyệt đối không mở modal
                        const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                        input?.focus();
                        setUnlockShake(true);
                        setTimeout(() => setUnlockShake(false), 500);
                        toast('Vui lòng nhập mã PIN 6 số để mở khóa ghi chú', { id: 'lock-pin-hint' });
                      }
                    }}
                    className={`w-9 h-9 sm:w-7 sm:h-7 rounded-full flex items-center justify-center hover:scale-105 active:scale-90 transition-[transform,opacity,background-color,color] duration-micro ease-spring touch-manipulation cursor-pointer ${
                      activeNote.isLocked
                        ? unlockedNoteIds.includes(activeNote.id)
                          ? 'bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                          : 'bg-[#0071e3]/14 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64d2ff]'
                        : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                    title={
                      activeNote.isLocked
                        ? unlockedNoteIds.includes(activeNote.id)
                          ? 'Ghi chú đang mở khóa - Nhấp để khóa lại ngay'
                          : 'Ghi chú đang bị khóa mật khẩu (Nhập mã PIN để xem)'
                        : 'Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)'
                    }
                  >
                    {activeNote.isLocked ? (
                      unlockedNoteIds.includes(activeNote.id) ? (
                        <SFLockOpen size={14} />
                      ) : (
                        <SFLock size={14} />
                      )
                    ) : (
                      <SFLock size={14} />
                    )}
                  </button>

                  {/* Khi ghi chú đã được mở khóa hợp lệ: Hiển thị thêm icon cài đặt để đổi hoặc gỡ mật khẩu */}
                  {activeNote.isLocked && unlockedNoteIds.includes(activeNote.id) && (
                    <button
                      type="button"
                      onClick={handleOpenLockConfig}
                      className="w-9 h-9 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 hover:scale-105 active:scale-90 transition-[transform,background-color,color] duration-micro ease-spring touch-manipulation cursor-pointer"
                      title="Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)"
                    >
                      <SFGearshape size={13} />
                    </button>
                  )}
                </div>
              )}

              {/* 2. Apple Window Mode Toggle: Đổi kích thước cửa sổ nằm kế bên nút đóng (Chỉ trên Desktop) */}
              {!isMobileScreen && <button
                type="button"
                onClick={handleToggleCompactMode}
                className="hidden sm:flex w-7 h-7 rounded-full items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring cursor-pointer active:scale-90"
                title={isCompactWindow ? 'Mở rộng kích thước cửa sổ ghi chú' : 'Thu gọn kích thước cửa sổ ghi chú'}
                aria-label={isCompactWindow ? 'Mở rộng kích thước cửa sổ' : 'Thu gọn kích thước cửa sổ'}
              >
                {isCompactWindow ? <SFArrowUpLeftAndArrowDownRight size={13.5} /> : <SFArrowDownRightAndArrowUpLeft size={13.5} />}
              </button>}

              {/* 3. Close window - nút đóng ngoài cùng bên phải */}
              <CloseButton
                onClick={handleCloseNote}
                size="sm"
                title="Đóng (Esc / Alt + N)"
              />
            </div>
          </div>

          {/* No old title/body or file controls remain editable during a
              pending durable selection. A later event sees only the new owner. */}
          {noteTransitionPending ? (
            <div data-note-transition-pending role="status" aria-busy="true" className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2 text-[13px] text-fm-textSecondary">
              <SFArrowClockwise size={18} className="apple-continuous-spin text-[#0071e3]" />
              <span>{activeNote ? 'Đang mở ghi chú…' : 'Đang tải ghi chú…'}</span>
            </div>
          ) : activeNote ? (
            isNoteLocked ? (
              <React.Suspense fallback={null}>
                <QuickNoteLockScreen
                  unlockPasscode={unlockPasscode}
                  unlockError={unlockError}
                  unlockShake={unlockShake}
                  onPasscodeChange={handleUnlockPasscodeChange}
                />
              </React.Suspense>
            ) : textModeOpening ? (
              <div aria-busy="true" role="status" className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2 text-[13px] text-fm-textSecondary">
                <SFArrowClockwise size={18} className="apple-continuous-spin text-[#0071e3]" />
                <span>Đang mở ghi chú…</span>
              </div>
            ) : (
            <div
              ref={editorMode === 'checklist' ? checklistCanvasRef : undefined}
              data-note-text-canvas={editorMode === 'text' && !isCompactWindow ? '' : undefined}
              role={editorMode === 'checklist' && checklistScrollWholeCanvas ? 'region' : undefined}
              aria-label={editorMode === 'checklist' && checklistScrollWholeCanvas ? 'Danh sách việc cần làm' : undefined}
              tabIndex={editorMode === 'checklist' && checklistScrollWholeCanvas ? 0 : undefined}
              onKeyDown={editorMode === 'checklist' ? handleChecklistOwnerKeyDown : undefined}
              onFocusCapture={editorMode === 'checklist' ? (e) => {
                if (e.target instanceof HTMLElement && checklistScrollOwnerRef.current && checklistViewportRef.current?.contains(e.target)) revealChecklistControl(checklistScrollOwnerRef.current, e.target);
              } : undefined}
              style={getNoteAccentCssVars(activeNote.color) as React.CSSProperties}
              className={cn(
                "flex-1 flex flex-col min-h-0 apple-note-canvas font-sans transition-colors duration-popover",
                editorMode === 'checklist' && checklistScrollWholeCanvas ? 'apple-checklist-scroll apple-thin-scrollbar fm-scroll-stable' : 'overflow-hidden',
                COLOR_MAP[activeNote.color || 'amber']?.canvasBg || 'bg-white dark:bg-[#1c1c1e]',
                getNoteBackgroundClassName(activeNote.backgroundStyle),
                isCompactWindow ? "apple-note-canvas-compact pt-3.5 pb-2.5 px-4" : "p-5 sm:p-6 [@media(pointer:coarse)]:p-[20px]"
              )}
            >
              {/* Title input - Apple macOS 27 Title 1 Typography */}
              <div className="mb-1 shrink-0">
                <input
                  type="text"
                  data-note-title-input
                  value={localTitle}
                  onChange={handleTitleChange}
                  aria-label={editorMode === 'checklist' ? 'Tiêu đề danh sách To-do' : 'Tiêu đề ghi chú'}
                  placeholder={editorMode === 'checklist' ? 'Tiêu đề danh sách to-do...' : 'Tiêu đề ghi chú...'}
                  style={{ border: 'none', outline: 'none', boxShadow: 'none' }}
                  className="w-full macos-title-1 font-bold text-[#1d1d1f] dark:text-[#f5f5f7] bg-transparent !border-0 !border-none !outline-none !shadow-none !ring-0 focus:!ring-0 focus:!outline-none focus:!border-none placeholder:text-[#6e6e73] dark:placeholder:text-[#a1a1a6] tracking-tight p-0 selection:bg-amber-500/20 selection:text-amber-800 dark:selection:text-amber-200"
                />
              </div>

              {/* Note Metadata Row: Timestamp, Auto-save status, Per-Note Reminder Button, Color Tags - ẨN trong compact mode */}
              {!isCompactWindow && (
              <div className="flex items-center justify-between gap-3 text-[11px] text-[#636366] dark:text-[#a1a1a6] pb-2.5 pt-1 border-b border-black/[0.07] dark:border-white/[0.09] mb-3 shrink-0">
                <div className="flex items-center gap-2 whitespace-nowrap min-w-0">
                  {editorMode === 'checklist' ? (
                    <span className="font-medium text-[#636366] dark:text-[#a1a1a6] truncate">
                      {checklistTotal > 0
                        ? `${checklistCompleted}/${checklistTotal} việc hoàn thành (${checklistPercent}%)`
                        : 'Chưa có việc nào'}
                    </span>
                  ) : (
                    <span className="font-medium text-[#636366] dark:text-[#a1a1a6] truncate">
                      {new Date(activeNote.updatedAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • <span ref={charCountSpanRef}>{localCharCount}</span> ký tự
                    </span>
                  )}
                  <span role="status" className={cn("inline-flex items-center gap-1 font-medium shrink-0",
                    saveStatus === 'error' ? 'text-red-600 dark:text-red-400' :
                    saveStatus === 'saved' ? 'text-[#248a3d] dark:text-[#30d158]' : 'text-fm-textSecondary')}>
                    {saveStatus === 'saved' ? <><SFCheckmark size={12} /> Đã lưu</> :
                      saveStatus === 'error' ? 'Chưa lưu được' : 'Đang lưu...'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Note-Level Reminder Action: Elevated Apple solid-surface pill */}
                  {activeNote.reminderAt && !activeNote.reminderCompleted ? (
                    <button
                      type="button"
                      onClick={handleOpenReminderModal}
                      className={cn(
                        'w-7 h-7 rounded-full flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color] cursor-pointer relative group active:scale-90',
                        NOTE_CANVAS_ELEVATED_SURFACE
                      )}
                      title={`Lịch nhắc: ${new Date(activeNote.reminderAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })} ${new Date(activeNote.reminderAt).toLocaleDateString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                      })}`}
                      aria-label="Lịch nhắc"
                    >
                      <SFClock size={13.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                      <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#0071e3] ring-2 ring-white dark:ring-[#1c1c24]" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenReminderModal}
                      className={cn(
                        'w-7 h-7 rounded-full flex items-center justify-center text-[#48484a] hover:text-[#1d1d1f] dark:text-[#d1d1d6] dark:hover:text-white transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-90',
                        NOTE_CANVAS_ELEVATED_SURFACE
                      )}
                      title="Cài đặt lịch nhắc cho ghi chú này"
                      aria-label="Hẹn giờ nhắc"
                    >
                      <SFBell size={13.5} />
                    </button>
                  )}

                  {/* Unified Note Appearance Picker (Color + Background Style) */}
                  <NoteBackgroundPicker
                    activeStyle={activeNote.backgroundStyle}
                    activeColor={activeNote.color || 'amber'}
                    onSelectColor={(c) => void changeColorNote(activeNote.id, c)}
                    onSelectStyle={(style) => void changeBackgroundStyleNote(activeNote.id, style)}
                    onResetDefault={() => void changeNoteAppearanceNote(activeNote.id, 'none', 'plain')}
                  />
                </div>
              </div>
              )} {/* end !isCompactWindow metadata row */}

              {/* In-place Quick Formatting & Tools Strip - ẨN trong compact mode HOẶC khi đang ở chế độ To-do */}
              {!isCompactWindow && editorMode !== 'checklist' && (
              <div className="flex items-center justify-between gap-1.5 pb-2 mb-2 border-b border-black/[0.07] dark:border-white/[0.09] shrink-0 select-none relative">
                {/* Collapsible Rich-Text Formatting Controls with GPU-composited edge-fade scroll affordance */}
                <div
                  ref={formatToolbarRef}
                  onScroll={updateFormatToolbarOverflow}
                  className={cn(
                    'flex items-center gap-0.5 min-w-0 flex-1 pr-3 overflow-x-auto scrollbar-none py-0.5 [&>button]:shrink-0 opacity-100 translate-x-0 transition-[transform,opacity] duration-spatial ease-spring',
                    formatToolbarOverflow.left && formatToolbarOverflow.right
                      ? '[mask-image:linear-gradient(to_right,transparent,black_18px,black_calc(100%-24px),transparent)]'
                      : formatToolbarOverflow.right
                      ? '[mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]'
                      : formatToolbarOverflow.left
                      ? '[mask-image:linear-gradient(to_right,transparent,black_18px)]'
                      : ''
                  )}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('bold', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.bold
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="In đậm (Bold) - (Ctrl+B)"
                    aria-label="In đậm"
                  >
                    <span className="font-bold text-[13.5px] leading-none select-none">B</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('italic', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.italic
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="In nghiêng (Italic) - (Ctrl+I)"
                    aria-label="In nghiêng"
                  >
                    <span className="font-serif font-normal italic text-[14.5px] leading-none select-none">I</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('underline', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.underline
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Gạch chân (Underline) - (Ctrl+U)"
                    aria-label="Gạch chân"
                  >
                    <span className="font-normal text-[13px] underline underline-offset-[2.5px] decoration-[1.25px] leading-none select-none">U</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('strike', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.strike
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Gạch ngang (Strikethrough)"
                    aria-label="Gạch ngang"
                  >
                    <span className="font-normal text-[13px] line-through decoration-[1.25px] leading-none select-none">S</span>
                  </button>
                  <button
                    ref={toolbarColorTriggerRef}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setShowTemplatesMenu(false);
                      setShowZaloMenu(false);
                      setShowToolbarColorMenu((prev) => !prev);
                    }}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex flex-col items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      showToolbarColorMenu
                        ? 'bg-white/95 dark:bg-white/[0.16] text-[#1d1d1f] dark:text-white shadow-2xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title={`Đổi màu chữ (${NOTE_TEXT_COLOR_MAP[activeFormats.textColor].label})`}
                    aria-label="Đổi màu chữ"
                    aria-expanded={showToolbarColorMenu}
                  >
                    <span className="font-semibold text-[12px] leading-none select-none">A</span>
                    <span
                      className="w-3.5 h-[2.5px] rounded-full mt-[1.5px] transition-colors duration-hover"
                      style={{
                        backgroundColor:
                          activeFormats.textColor === 'default'
                            ? 'currentColor'
                            : NOTE_TEXT_COLOR_MAP[activeFormats.textColor].swatchHex,
                      }}
                    />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h1', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 1
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Tiêu đề lớn H1 (phím tắt: # + Space)"
                  >
                    <span className="font-bold text-[12px] tracking-[-0.02em] leading-none select-none">H1</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h2', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 2
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Tiêu đề mục H2 (phím tắt: ## + Space)"
                  >
                    <span className="font-semibold text-[11.5px] tracking-[-0.02em] leading-none select-none">H2</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h3', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 3
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Tiêu đề phụ H3 (phím tắt: ### + Space)"
                  >
                    <span className="font-semibold text-[11px] tracking-[-0.01em] leading-none select-none">H3</span>
                  </button>

                  <div className="w-[1px] h-4 bg-black/10 dark:bg-white/10 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('bullet', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.bullet
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Danh sách gạch đầu dòng"
                  >
                    <SFListBullet size={13.5} />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('number', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.number
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white/85 dark:hover:bg-white/[0.14] hover:shadow-2xs'
                    }`}
                    title="Danh sách số"
                  >
                    <SFListNumber size={13.5} />
                  </button>
                </div>

                {/* Apple HIG Capsule Text Color Popover - Anchored on outer toolbar to avoid overflow-x clipping */}
                {toolbarColorPresence.shouldRender && (
                  <div
                    ref={toolbarColorMenuRef}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute left-2 top-full mt-1.5 rounded-full bg-white dark:bg-[#1c1c1e] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0.5px_rgba(255,255,255,0.9)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.7),inset_0_1px_0.5px_rgba(255,255,255,0.12)] px-2.5 py-2 z-50 select-none ${
                      toolbarColorPresence.isExiting ? 'apple-popover-close-tl' : 'apple-popover-tl'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {NOTE_TEXT_COLORS.map((color) => {
                        const isActive = activeFormats.textColor === color.id;
                        const isDefault = color.id === 'default';
                        return (
                          <button
                            key={color.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleApplyTextColor(color.id)}
                            className={`w-[22px] h-[22px] rounded-full flex items-center justify-center transition-transform duration-hover ease-spring hover:scale-115 active:scale-90 cursor-pointer ${
                              isDefault ? 'bg-[#1d1d1f] dark:bg-[#f5f5f7]' : 'shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]'
                            } ${
                              isActive
                                ? 'ring-[2px] ring-[#0071e3] dark:ring-[#4da6ff] ring-offset-[2px] ring-offset-white dark:ring-offset-[#1c1c1e]'
                                : ''
                            }`}
                            style={isDefault ? undefined : { backgroundColor: color.swatchHex }}
                            title={color.label}
                            aria-label={`Màu chữ: ${color.label}`}
                          >
                            {isActive && (
                              <SFCheckmark
                                size={9.5}
                                className={isDefault ? 'text-white dark:text-[#1d1d1f]' : 'text-white drop-shadow-2xs'}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

              </div>
              )} {/* end !isCompactWindow toolbar strip */}

              {/* ──────────────── CONTENT AREA: TEXT VS INTERACTIVE CHECKLIST ──────────────── */}
              {editorMode === 'checklist' ? (
                <div
                  ref={checklistViewportRef}
                  role={!checklistScrollWholeCanvas ? 'region' : undefined}
                  aria-label={!checklistScrollWholeCanvas ? 'Danh sách việc cần làm' : undefined}
                  tabIndex={!checklistScrollWholeCanvas ? 0 : undefined}
                  className={cn('min-h-0 min-w-0 px-0 py-0.5', checklistScrollWholeCanvas ? 'flex-none overflow-visible' : 'flex-1 apple-checklist-scroll apple-thin-scrollbar fm-scroll-stable')}
                >
                  {/* This card must stay at intrinsic content height. A shrinking
                      flex child with overflow:hidden clips tasks before the real
                      scroll owner can measure their full scrollHeight. */}
                  <div className="rounded-[20px] bg-white dark:bg-[#1c1c1e] shadow-[0_2px_10px_rgba(0,0,0,0.03),0_1px_2px_rgba(0,0,0,0.02)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.28)] overflow-hidden flex flex-col">
                    {/* Apple HIG Progress Header */}
                    {checklistTotal > 0 && (
                      <div className="px-3 sm:px-4 pt-3 pb-3 bg-[#f5f5f7]/65 dark:bg-white/[0.03] border-b border-black/[0.06] dark:border-white/[0.08] flex flex-col gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                          <div className="flex items-center gap-1.5 sm:gap-2 text-[12px] tracking-[-0.01em] min-w-0">
                            <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Tiến độ</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-[#34c759]/12 dark:bg-[#30d158]/18 text-[#1e8e3e] dark:text-[#30d158]">
                              {checklistCompleted}/{checklistTotal}
                            </span>
                            <span className="text-[11.5px] font-medium tabular-nums text-[#86868b] dark:text-[#98989f]">
                              {checklistPercent}%
                            </span>
                          </div>
                          {checklistCompleted < checklistTotal ? (
                            <button
                              type="button"
                              onClick={() => handleToggleAllChecklist(true)}
                              className="px-2.5 py-1 rounded-full text-[11.5px] font-semibold tracking-[-0.01em] text-[#0071e3] dark:text-[#409cff] hover:bg-[#0071e3]/[0.09] dark:hover:bg-[#0a84ff]/[0.16] active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer"
                            >
                              Xong tất cả
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleAllChecklist(false)}
                              className="px-2.5 py-1 rounded-full text-[11.5px] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer"
                            >
                              Bỏ chọn
                            </button>
                          )}
                        </div>
                        {/* Fluid Apple Progress Track */}
                        <div className="w-full h-[5px] bg-black/[0.06] dark:bg-white/[0.09] rounded-full overflow-hidden">
                          <div
                            className="h-full w-full origin-left bg-[#34c759] dark:bg-[#30d158] transition-[transform,background-color] duration-modal ease-spring rounded-full transform-gpu"
                            style={{ transform: `scaleX(${Math.max(0, Math.min(1, checklistPercent / 100))})` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Interactive Checklist Rows with Apple Inset Separators */}
                    <div className="flex flex-col">
                      {checklistRows.map((row, idx) => {
                        const isReminderOverdue =
                          Boolean(row.reminderAt) && !row.completed && new Date(row.reminderAt!).getTime() < Date.now();
                        return (
                          <div
                            key={`row-${row.lineIndex}`}
                            data-checklist-row={row.lineIndex}
                            className={`group flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 min-h-[44px] min-w-0 py-1.5 transition-colors duration-hover relative ${
                              mathAnimatedRowIndex === row.lineIndex
                                ? 'animate-math-flash bg-[#0071e3]/10'
                                : row.completed
                                ? 'bg-black/[0.01] dark:bg-white/[0.015]'
                                : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.035]'
                            }`}
                          >
                            {/* Apple Inset Hairline Separator aligned to text column */}
                            {idx > 0 && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0 left-[49px] right-4 h-px bg-black/[0.06] dark:bg-white/[0.07]"
                              />
                            )}

                            {/* Apple Reminders Circular Checkbox with Tactile Physics */}
                            <button
                              type="button"
                              onClick={() => handleToggleChecklistRow(row.lineIndex)}
                              disabled={!row.text.trim()}
                              className={`w-[21px] h-[21px] rounded-full flex items-center justify-center transition-[transform,opacity,background-color,border-color] duration-popover ease-spring cursor-pointer shrink-0 active:scale-85 my-auto ${
                                row.completed
                                  ? 'bg-[#34c759] dark:bg-[#30d158] text-white border-transparent shadow-[0_1px_2px_rgba(52,199,89,0.28)]'
                                  : 'border-[1.75px] border-[#c7c7cc] dark:border-[#545458] hover:border-[#0071e3] dark:hover:border-[#409cff] bg-transparent hover:bg-[#0071e3]/[0.05] dark:hover:bg-[#0a84ff]/[0.1]'
                              } ${!row.text.trim() ? 'cursor-not-allowed opacity-40 hover:border-[#c7c7cc] hover:bg-transparent dark:hover:border-[#545458] dark:hover:bg-transparent' : ''}`}
                              role="checkbox"
                              aria-checked={row.completed}
                              title={row.text.trim() ? (row.completed ? 'Đánh dấu chưa xong' : 'Đánh dấu đã hoàn thành') : 'Nhập tên công việc trước'}
                              aria-label={row.text.trim() ? (row.completed ? 'Đánh dấu chưa xong' : 'Đánh dấu đã hoàn thành') : 'Nhập tên công việc trước'}
                            >
                              <SFCheckmark
                                size={11.5}
                                className={`text-white transition-[transform,opacity] duration-popover ease-spring ${
                                  row.completed ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                                }`}
                              />
                            </button>

                            {/* Inline Editable Task Text Input with Smooth Strikethrough */}
                            <input
                              type="text"
                              data-checklist-line-index={row.lineIndex}
                              value={row.text}
                              onChange={(e) => handleUpdateChecklistRowText(row.lineIndex, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleInsertChecklistRowAfter(row.lineIndex);
                                } else if (e.key === 'Backspace' && row.text === '') {
                                  e.preventDefault();
                                  handleDeleteChecklistRow(row.lineIndex);
                                }
                              }}
                              placeholder="Nhập việc cần làm..."
                              className={`checklist-item-input flex-1 min-w-0 bg-transparent !border-0 !border-none !outline-none !shadow-none !ring-0 text-[16px] sm:text-[14px] tracking-[-0.01em] leading-snug py-1 transition-colors duration-popover ease-spring placeholder:text-[#8e8e93] dark:placeholder:text-[#636366] ${
                                row.completed
                                  ? 'line-through text-[#8e8e93] dark:text-[#636366]'
                                  : 'no-underline text-[#1d1d1f] dark:text-[#f5f5f7]'
                              }`}
                            />

                            {/* Apple Reminders Action Group */}
                            <div className="flex items-center gap-1 shrink-0 ml-auto select-none">
                              {row.reminderAt ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTodoReminderTarget({
                                      lineIndex: row.lineIndex,
                                      taskId: row.taskId,
                                      taskText: row.text,
                                      reminderAt: toDatetimeLocal(new Date(row.reminderAt!)),
                                    });
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium tracking-[-0.01em] tabular-nums active:scale-95 transition-[transform,opacity,background-color,color] duration-hover ease-spring cursor-pointer ${
                                    isReminderOverdue
                                      ? 'text-[#ff3b30] dark:text-[#ff453a] bg-[#ff3b30]/[0.1] dark:bg-[#ff453a]/[0.16] hover:bg-[#ff3b30]/[0.16] dark:hover:bg-[#ff453a]/[0.24]'
                                      : 'text-[#0071e3] dark:text-[#409cff] bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.16] hover:bg-[#0071e3]/[0.16] dark:hover:bg-[#0a84ff]/[0.24]'
                                  }`}
                                  title="Nhấp để đổi giờ hoặc xóa lịch nhắc cho việc này"
                                >
                                  <SFClock
                                    size={12.5}
                                    className={isReminderOverdue ? 'text-[#ff3b30] dark:text-[#ff453a] shrink-0' : 'text-[#0071e3] dark:text-[#409cff] shrink-0'}
                                  />
                                  <span className="leading-none">{formatReminderBadge(row.reminderAt)}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTodoReminderTarget({
                                      lineIndex: row.lineIndex,
                                      taskId: row.taskId,
                                      taskText: row.text,
                                      reminderAt: toDatetimeLocal(new Date(Date.now() + 30 * 60 * 1000)),
                                    });
                                  }}
                                  className="w-11 h-11 sm:w-7 sm:h-7 rounded-full flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 text-[#8e8e93] dark:text-[#8e8e93] hover:text-[#0071e3] dark:hover:text-[#409cff] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-90 transition-[transform,opacity,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                                  title="Hẹn giờ nhắc cho công việc này"
                                  aria-label="Hẹn giờ nhắc"
                                >
                                  <SFClock size={15.5} />
                                </button>
                              )}

                              {/* Delete row button (Apple Reminders Subtle Round Button) */}
                              <button
                                type="button"
                                onClick={() => handleDeleteChecklistRow(row.lineIndex)}
                                className="w-11 h-11 sm:w-7 sm:h-7 rounded-full flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 text-[#8e8e93] dark:text-[#8e8e93] hover:text-[#ff3b30] dark:hover:text-[#ff453a] hover:bg-[#ff3b30]/[0.1] active:scale-90 transition-[transform,opacity,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                                title="Xóa công việc này"
                                aria-label="Xóa công việc"
                              >
                                <SFXmark size={12} />
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {/* Add New Item Row inside grouped list - 1:1 aligned with checkbox column */}
                      <button
                        type="button"
                        onClick={() => handleInsertChecklistRowAfter()}
                        className="group/add relative w-full flex items-center gap-3 px-4 min-h-[44px] py-2 text-[13.5px] font-medium tracking-[-0.01em] text-[#8e8e93] dark:text-[#8e8e93] hover:text-[#0071e3] dark:hover:text-[#409cff] hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:scale-[0.995] transition-[transform,background-color,color] duration-hover ease-spring touch-manipulation cursor-pointer text-left"
                      >
                        {checklistRows.length > 0 && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute top-0 left-[49px] right-4 h-px bg-black/[0.06] dark:bg-white/[0.07]"
                          />
                        )}
                        <span className="w-[21px] h-[21px] rounded-full bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.16] group-hover/add:bg-[#0071e3] dark:group-hover/add:bg-[#0a84ff] text-[#0071e3] dark:text-[#409cff] group-hover/add:text-white flex items-center justify-center shrink-0 transition-colors duration-hover">
                          <SFPlus size={12} />
                        </span>
                        <span>Thêm mục mới...</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* Seamless Flowing Writing Canvas */
                <div ref={canvasRef} data-note-editor-surface className="flex-1 flex flex-col min-h-0 relative">
                  {/* Geometry anchor for viewport deletion snapshots, never part of contenteditable/backup. */}
                  <div ref={mediaVanishLayerRef} aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none select-none z-30" />
                  {/* Apple AI High-Precision Holographic Text Scanning Engine - Strictly Line-Bound */}
                  {/* Apple Intelligence Refined Scanner (Uniform Merged-Line Highlight & Synchronized GPU Shimmer) */}
                  {writingToolLoading && selectionBounds?.lineRects && selectionBounds.lineRects.length > 0 && (
                    <div className="absolute inset-0 pointer-events-none select-none z-20 overflow-hidden">
                      {selectionBounds.lineRects.map((rect, idx, arr) => {
                        const total = arr.length;
                        const borderRadius =
                          total === 1
                            ? '6px'
                            : idx === 0
                            ? '6px 6px 3px 3px'
                            : idx === total - 1
                            ? '3px 3px 6px 6px'
                            : '3px';
                        return (
                          <div
                            key={`scan-line-${idx}-${rect.top.toFixed(0)}`}
                            className="apple-ai-scan-pill"
                            style={{
                              top: `${rect.top}px`,
                              left: `${rect.left}px`,
                              width: `${rect.width}px`,
                              height: `${rect.height}px`,
                              borderRadius,
                            }}
                          >
                            {/* Synchronized GPU Shimmer Wave across all lines via shared canvas-relative track */}
                            <div
                              className="apple-ai-shimmer-track"
                              style={{
                                left: `${selectionBounds.left - rect.left}px`,
                                width: `${Math.max(selectionBounds.width, 160)}px`,
                              }}
                            >
                              <div className="apple-ai-shimmer-wave" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Placeholder overlay when empty (synced via ref for zero-re-render instant toggle) */}
                  <div
                    ref={placeholderRef}
                    style={{
                      display:
                        !localContent ||
                        localContent === '<p><br></p>' ||
                        localContent === '<br>' ||
                        localContent === '<div><br></div>' ||
                        localContent.trim() === ''
                          ? undefined
                          : 'none',
                    }}
                    aria-hidden="true"
                    className="absolute inset-x-0 top-0 max-h-full overflow-hidden text-[#6e6e73] dark:text-[#a1a1a6] text-[max(0.90625rem,16px)] pointer-events-none select-none"
                  >
                    Gõ ghi chú, kế hoạch thu mua, thông tin cần nhớ... (Phím tắt Alt + N)
                  </div>

                  {/* Main ContentEditable Editor */}
                  <div
                    ref={editorRef}
                    role="textbox" aria-multiline="true" aria-label="Nội dung ghi chú"
                    contentEditable
                    suppressContentEditableWarning
                    spellCheck={false}
                    onKeyDown={handleEditorKeyDown}
                    onInput={handleEditorInput}
                    onCompositionStart={() => {
                      if (placeholderRef.current) placeholderRef.current.style.display = 'none';
                    }}
                    onFocus={handleEditorSelect}
                    onSelect={handleEditorSelect}
                    onMouseDown={handleEditorMouseDown}
                    onMouseUp={handleEditorSelect}
                    onKeyUp={handleEditorSelect}
                    onScroll={() => {
                      if (activeEntityPopover) setActiveEntityPopover(null);
                    }}
                    onPaste={handleEditorPaste}
                    onBlur={syncSmartEntitiesInEditor}
                    onClick={handleEditorClick}
                    className="flex-1 w-full bg-transparent border-0 outline-none shadow-none ring-0 focus:ring-0 focus:outline-none focus:border-none font-sans text-[0.90625rem] leading-relaxed text-[#1d1d1f] dark:text-[#f5f5f7] p-0 pr-1 selection:bg-purple-500/25 selection:text-[#1d1d1f] dark:selection:text-white overflow-y-auto overscroll-y-contain touch-pan-y min-h-0 [&_h1]:text-[22px] sm:[&_h1]:text-[24px] [&_h1]:font-bold [&_h1_*]:font-bold [&_h1]:text-[#1d1d1f] dark:[&_h1]:text-white [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:leading-tight [&_h2]:text-[18px] sm:[&_h2]:text-[19px] [&_h2]:font-semibold [&_h2_*]:font-semibold [&_h2]:text-[#1d1d1f] dark:[&_h2]:text-white [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:leading-snug [&_h3]:text-[16px] [&_h3]:font-semibold [&_h3_*]:font-semibold [&_h3]:text-[#1d1d1f] dark:[&_h3]:text-white [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:leading-snug [&_p]:my-1.5 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:list-outside [&_ul]:pl-6 [&_ul]:my-2 [&_ul]:space-y-1 [&_ol]:list-decimal [&_ol]:list-outside [&_ol]:pl-6 [&_ol]:my-2 [&_ol]:space-y-1 [&_li]:pl-0.5 [&_li]:leading-relaxed [&_blockquote]:border-l-[3px] [&_blockquote]:border-[#0071e3]/50 dark:[&_blockquote]:border-[#2997ff]/50 [&_blockquote]:pl-3.5 [&_blockquote]:py-1 [&_blockquote]:my-2.5 [&_blockquote]:text-[#515154] dark:[&_blockquote]:text-[#aeaeb2] [&_blockquote]:italic [&_blockquote]:bg-black/[0.02] dark:[&_blockquote]:bg-white/[0.03] [&_blockquote]:rounded-r-lg [&_code]:font-mono [&_code]:text-[13px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-black/[0.06] dark:[&_code]:bg-white/[0.1] [&_code]:text-[#1d1d1f] dark:[&_code]:text-[#f5f5f7] [&_pre]:my-2.5 [&_pre]:p-3 [&_pre]:rounded-xl [&_pre]:bg-[#f2f2f7] dark:[&_pre]:bg-[#1c1c1e] [&_pre]:border [&_pre]:border-black/[0.06] dark:[&_pre]:border-white/[0.08] [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent dark:[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[12.5px] [&_pre_code]:leading-relaxed [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:my-2.5 [&_table]:text-[13.5px] [&_th]:border [&_th]:border-black/10 dark:[&_th]:border-white/15 [&_th]:bg-black/[0.04] dark:[&_th]:bg-white/[0.06] [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-semibold [&_th]:text-left [&_th]:whitespace-nowrap [&_td]:border [&_td]:border-black/10 dark:[&_td]:border-white/15 [&_td]:px-3 [&_td]:py-1.5 [&_td]:align-top [&_hr]:my-4 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-black/10 dark:[&_hr]:border-white/15 [&_a]:text-[#0071e3] dark:[&_a]:text-[#2997ff] [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:opacity-80 [&_b]:font-bold [&_strong]:font-bold [&_i]:italic [&_em]:italic [&_u]:underline [&_s]:line-through [&_del]:line-through [&_img]:!max-w-[320px] [&_img]:!max-h-[220px] [&_img]:!w-auto [&_img]:!h-auto [&_img]:object-contain [&_img]:rounded-xl [&_img]:cursor-zoom-in [&_.apple-img-wrapper]:my-1.5 [&_.apple-img-wrapper_img]:!m-0 [&_.apple-img-wrapper_img]:!p-0 [&_.apple-img-wrapper_img]:!border-0 [&_.apple-img-wrapper_img]:!shadow-none [&_.apple-img-wrapper_img]:!block cursor-text apple-thin-scrollbar"
                    style={{
                      border: 'none',
                      outline: 'none',
                      boxShadow: 'none',
                      paddingBottom: '24px',
                    }}
                  />

                  {/* Floating AI Progress & Cancel Pill - Anchored strictly at end of highlighted text */}
                  {writingToolLoading && (() => {
                    const canvasW = canvasRef.current?.clientWidth || 500;
                    const canvasH = canvasRef.current?.clientHeight || 400;
                    const pillWidth = 215;
                    const pillHeight = 32;

                    let pillTop = 10;
                    let pillLeft = Math.max(12, canvasW - pillWidth - 12);

                    if (selectionBounds?.lineRects && selectionBounds.lineRects.length > 0) {
                      const lastLine = selectionBounds.lineRects[selectionBounds.lineRects.length - 1];
                      const endX = lastLine.left + lastLine.width;
                      const lineTop = lastLine.top;
                      const lineH = lastLine.height;

                      // Check if there is enough room on the same line after the last character
                      const spaceOnSameLine = canvasW - (endX + 10);
                      if (spaceOnSameLine >= pillWidth + 10) {
                        // Sit immediately after the last character on the same line
                        pillLeft = endX + 10;
                        pillTop = Math.max(4, lineTop + (lineH - pillHeight) / 2);
                      } else {
                        // If end of line is too close to edge, place right below the end of text
                        pillLeft = Math.max(8, Math.min(canvasW - pillWidth - 12, endX - pillWidth + 30));
                        pillTop = Math.min(canvasH - pillHeight - 8, lineTop + lineH + 8);
                      }
                    } else if (selectionBounds) {
                      pillLeft = Math.max(8, Math.min(canvasW - pillWidth - 12, selectionBounds.right + 10));
                      pillTop = Math.max(4, selectionBounds.bottom + 8);
                    }

                    pillTop = Math.max(0, Math.min(Math.max(0, canvasH - pillHeight - 8), pillTop));
                    pillLeft = Math.max(0, Math.min(Math.max(0, canvasW - pillWidth - 8), pillLeft));

                    const statusLabel = (() => {
                      switch (currentWritingAction) {
                        case 'summarize': return 'Đang tóm tắt nội dung...';
                        case 'keypoints': return 'Đang rút ra các ý chính...';
                        case 'professional': return 'Đang viết chuyên nghiệp...';
                        case 'concise': return 'Đang cô đọng súc tích...';
                        case 'proofread': return 'Đang sửa chính tả & câu từ...';
                        case 'expand': return 'Đang mở rộng ý tưởng...';
                        case 'action_items': return 'Đang lập việc cần làm...';
                        case 'translate_en': return 'Đang dịch tiếng Anh...';
                        case 'translate_vi': return 'Đang dịch tiếng Việt...';
                        default: return 'AI đang quét văn bản...';
                      }
                    })();

                    return (
                      <div
                        role="status"
                        aria-live="polite"
                        className="absolute z-50 flex items-center gap-2 px-3 py-1.5 rounded-full bg-white dark:bg-[#1c1c1e] shadow-[0_8px_24px_rgba(0,0,0,0.14)] select-none animate-in fade-in zoom-in-95 duration-hover pointer-events-auto"
                        style={{
                          top: `${pillTop}px`,
                          left: `${pillLeft}px`,
                        }}
                      >
                        <div className="w-4 h-4 rounded-full bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#4da6ff] flex items-center justify-center shrink-0">
                          <SFArrowClockwise size={11} aria-hidden="true" className="apple-continuous-spin" />
                        </div>

                        <span className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] select-none whitespace-nowrap">
                          {statusLabel}
                        </span>

                        <button
                          type="button"
                          onClick={handleCancelWritingTool}
                          className="ml-0.5 px-2 py-0.5 rounded-full bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white dark:text-rose-400 dark:hover:text-white text-[11px] font-semibold transition-[transform,opacity,background-color,border-color,color] duration-hover cursor-pointer active:scale-95 flex items-center gap-1 shadow-2xs"
                          title="Dừng xử lý ngay lập tức"
                        >
                          <SFXmark size={10} />
                          <span>Hủy</span>
                        </button>
                      </div>
                    );
                  })()}

                  {/* Apple Liquid Glass Writing Tools Result & Loading Skeleton Card */}
                  {(aiDraft || (writingToolLoading && (!selectionBounds?.lineRects || selectionBounds.lineRects.length === 0))) && (
                    <React.Suspense fallback={null}>
                      <WritingToolDraftPanel
                        aiDraft={aiDraft}
                        writingToolLoading={writingToolLoading}

                        isDraftExpanded={isDraftExpanded}
                        aiDraftCopied={aiDraftCopied}
                        onToggleExpand={() => setIsDraftExpanded((prev) => !prev)}
                        onDiscard={handleDiscardAiDraft}
                        onCancelLoading={handleCancelWritingTool}
                        onCopy={handleCopyAiDraft}
                        onApply={handleApplyAiDraft}
                      />
                    </React.Suspense>
                  )}

                  {/* ──────────────── Apple Liquid Glass Floating Selection Toolbar (Portal Viewport-Fixed Above Selection) ──────────────── */}
                  {isOpen && !isWindowClosing && selectionState && toolbarCoords && !isNoteLocked && !isDraggingCompact && !isResizing && !selectionToolbarBlocked && !writingToolLoading && !aiDraft && typeof document !== 'undefined' && createPortal(
                    <div
                      ref={floatingSelectionToolbarRef}
                      role="toolbar"
                      aria-label="Định dạng vùng chọn ghi chú"
                      onMouseDown={(e) => e.preventDefault()}
                      style={{
                        top: `${toolbarCoords.top}px`,
                        left: `${toolbarCoords.left}px`,
                        width: `${toolbarCoords.width}px`,
                        height: `${toolbarCoords.height}px`,
                        transform: 'translateX(-50%)',
                      }}
                      className="fixed z-quick-note-selection flex flex-wrap justify-center content-center items-center gap-1 p-1 rounded-[20px] bg-white dark:bg-[#1c1c1e] shadow-[0_20px_50px_rgba(0,0,0,0.22),inset_0_1px_1.5px_rgba(255,255,255,0.95)] select-none apple-floating-toolbar-enter"
                    >
                      {/* Basic Typography Formatting Buttons */}
                      <div className="flex items-center gap-0.5 pr-1 border-r border-black/[0.08] dark:border-white/10">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('bold')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity] cursor-pointer ${
                            activeFormats.bold
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="In đậm (Bold) - Bôi đậm văn bản (Ctrl+B)"
                          aria-label="In đậm"
                        >
                          <span className="font-bold text-[13.5px] leading-none select-none">B</span>
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('italic')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer ${
                            activeFormats.italic
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="In nghiêng (Italic) - (Ctrl+I)"
                          aria-label="In nghiêng"
                        >
                          <span className="font-serif font-normal italic text-[14.5px] leading-none select-none">I</span>
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('underline')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer ${
                            activeFormats.underline
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Gạch chân (Underline) - (Ctrl+U)"
                          aria-label="Gạch chân"
                        >
                          <span className="font-normal text-[13px] underline underline-offset-[2.5px] decoration-[1.25px] leading-none select-none">U</span>
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('strike')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer ${
                            activeFormats.strike
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Gạch ngang (Strikethrough)"
                          aria-label="Gạch ngang"
                        >
                          <span className="font-normal text-[13px] line-through decoration-[1.25px] leading-none select-none">S</span>
                        </button>

                        {/* Floating Text Color Button & Popover */}
                        <div ref={floatingColorMenuRef}>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowFloatingAiMenu(false);
                              setShowFloatingColorMenu((prev) => !prev);
                            }}
                            className={`w-7 h-7 rounded-full active:scale-90 flex flex-col items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer ${
                              showFloatingColorMenu
                                ? 'bg-black/[0.08] dark:bg-white/[0.15] text-[#1d1d1f] dark:text-white'
                                : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                            }`}
                            title={`Đổi màu chữ (${NOTE_TEXT_COLOR_MAP[activeFormats.textColor].label})`}
                            aria-label="Đổi màu chữ"
                            aria-expanded={showFloatingColorMenu}
                            disabled={toolbarCoords.maxMenuHeight < 40}
                          >
                            <span className="font-semibold text-[12px] leading-none select-none">A</span>
                            <span
                              className="w-3.5 h-[2.5px] rounded-full mt-[1.5px]"
                              style={{
                                backgroundColor:
                                  activeFormats.textColor === 'default'
                                    ? 'currentColor'
                                    : NOTE_TEXT_COLOR_MAP[activeFormats.textColor].swatchHex,
                              }}
                            />
                          </button>

                          {floatingColorPresence.shouldRender && (
                            <div
                              onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                              }}
                              style={{ width: `${Math.min(240, toolbarCoords.width)}px`, maxHeight: `${toolbarCoords.maxMenuHeight}px` }}
                              className={`absolute inset-x-0 mx-auto overflow-y-auto rounded-[18px] bg-white dark:bg-[#1c1c1e] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.2),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0.5px_rgba(255,255,255,0.9)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.75)] px-2.5 py-2 z-50 select-none ${
                                toolbarCoords.openMenuUp ? 'bottom-full mb-2' : 'top-full mt-2'
                              } ${floatingColorPresence.isExiting ? 'apple-popover-close-tl' : 'apple-popover-tl'}`}
                            >
                              <div className="flex flex-wrap justify-center items-center gap-2">
                                {NOTE_TEXT_COLORS.map((color) => {
                                  const isActive = activeFormats.textColor === color.id;
                                  const isDefault = color.id === 'default';
                                  return (
                                    <button
                                      key={color.id}
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => handleApplyTextColor(color.id)}
                                      className={`w-[21px] h-[21px] rounded-full flex items-center justify-center transition-transform duration-hover ease-spring hover:scale-115 active:scale-90 cursor-pointer ${
                                        isDefault ? 'bg-[#1d1d1f] dark:bg-[#f5f5f7]' : 'shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]'
                                      } ${
                                        isActive
                                          ? 'ring-[2px] ring-[#0071e3] dark:ring-[#4da6ff] ring-offset-[2px] ring-offset-white dark:ring-offset-[#1c1c1e]'
                                          : ''
                                      }`}
                                      style={isDefault ? undefined : { backgroundColor: color.swatchHex }}
                                      title={color.label}
                                      aria-label={`Màu chữ: ${color.label}`}
                                    >
                                      {isActive && (
                                        <SFCheckmark
                                          size={9}
                                          className={isDefault ? 'text-white dark:text-[#1d1d1f]' : 'text-white drop-shadow-2xs'}
                                        />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Structure Formatting: Bullet, Number, Heading */}
                      <div className="flex items-center gap-0.5 px-1 border-r border-black/[0.08] dark:border-white/10">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('bullet')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity] cursor-pointer ${
                            activeFormats.bullet
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Danh sách dấu đầu dòng"
                          aria-label="Danh sách gạch đầu dòng"
                        >
                          <SFListBullet size={15} className="opacity-100" />
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('number')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity] cursor-pointer ${
                            activeFormats.number
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Danh sách đánh số"
                          aria-label="Danh sách số"
                        >
                          <SFListNumber size={15} className="opacity-100" />
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('h1')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer ${
                            activeFormats.headingLevel === 1
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Tiêu đề lớn H1 (# + Space)"
                          aria-label="Tiêu đề H1"
                        >
                          <span className="font-semibold text-[14px] tracking-[-0.03em] leading-none select-none">H1</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('h2')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer ${
                            activeFormats.headingLevel === 2
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Tiêu đề mục H2 (## + Space)"
                          aria-label="Tiêu đề H2"
                        >
                          <span className="font-medium text-[12px] tracking-[-0.02em] leading-none select-none">H2</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('h3')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer ${
                            activeFormats.headingLevel === 3
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Tiêu đề phụ H3 (### + Space)"
                          aria-label="Tiêu đề H3"
                        >
                          <span className="font-normal text-[10px] tracking-[-0.01em] leading-none select-none">H3</span>
                        </button>
                      </div>

                      {/* Apple Writing Tools Button & Contextual Popover */}
                      <div ref={floatingAiContainerRef} className="pl-0.5">
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (toolbarCoords.maxMenuHeight < 40) return;
                            if (writingToolLoading) {
                              toast('Đang có tác vụ AI đang xử lý. Vui lòng đợi hoặc bấm Hủy.', { icon: '⏳', id: 'writing-busy' });
                              return;
                            }
                            setShowFloatingAiMenu((prev) => !prev);
                          }}
                          className={`w-7 h-7 rounded-full flex items-center justify-center transition-[transform,opacity] duration-popover cursor-pointer active:scale-90 relative overflow-hidden group ${
                            showFloatingAiMenu
                              ? 'bg-[#0071e3] text-white shadow-xs scale-105'
                              : 'bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/15 text-[#1d1d1f] dark:text-white shadow-2xs hover:scale-105'
                          }`}
                          title={showFloatingAiMenu ? 'Đóng Writing Tools' : 'Công cụ soạn thảo AI'}
                          aria-label="Công cụ soạn thảo AI"
                          disabled={toolbarCoords.maxMenuHeight < 40}
                        >
                          <SFWandAndSparkles size={13.5} />
                        </button>

                        {/* Apple Writing Tools Contextual Menu - Tự động tính chiều cao để không bao giờ bị cắt xén ngoài đỉnh/đáy */}
                        {floatingAiPresence.shouldRender && (
                          <div
                            onMouseDown={(e) => {
                              if (!(e.target as HTMLElement).closest('button, input')) {
                                e.preventDefault();
                              }
                            }}
                            style={{
                              maxHeight: `${toolbarCoords.maxMenuHeight}px`,
                              width: `${Math.min(240, toolbarCoords.width)}px`,
                            }}
                            className={`absolute inset-x-0 mx-auto rounded-[20px] bg-white dark:bg-[#1c1c1e] shadow-[0_24px_60px_-8px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_1px_rgba(255,255,255,0.15)] p-1.5 z-50 space-y-0.5 text-left overflow-y-auto overscroll-y-contain touch-pan-y scrollbar-none select-none ${
                              toolbarCoords.openMenuUp
                                ? (floatingAiPresence.isExiting ? 'bottom-full mb-2 apple-popover-close-br' : 'bottom-full mb-2 apple-popover-br')
                                : (floatingAiPresence.isExiting ? 'top-full mt-2 apple-popover-close-tr' : 'top-full mt-2 apple-popover-tr')
                            }`}
                          >
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('summarize')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center shrink-0">
                                <SFDocument size={12.5} />
                              </div>
                              <span className="truncate">Tóm tắt nội dung</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('keypoints')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                                <SFListBullet size={12.5} />
                              </div>
                              <span className="truncate">Rút ra ý chính</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('professional')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                                <SFBriefcase size={12.5} />
                              </div>
                              <span className="truncate">Viết chuyên nghiệp</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('concise')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                                <SFTextQuote size={12.5} />
                              </div>
                              <span className="truncate">Viết ngắn gọn, súc tích</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('proofread')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                                <SFCheckmarkCircle size={12.5} />
                              </div>
                              <span className="truncate">Sửa chính tả & câu từ</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('expand')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                                <SFSquareAndPencil size={12.5} />
                              </div>
                              <span className="truncate">Mở rộng & phát triển ý</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('action_items')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                                <SFCheckmarkSquare size={12.5} />
                              </div>
                              <span className="truncate">Liệt kê việc cần làm</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('translate_en')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#0a84ff] flex items-center justify-center shrink-0">
                                <SFGlobe size={12.5} />
                              </div>
                              <span className="truncate">Dịch sang tiếng Anh</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('translate_vi')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                                <SFGlobe size={12.5} />
                              </div>
                              <span className="truncate">Dịch sang tiếng Việt</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>,
                    document.body
                  )}

                  {/* Inline Smart Entity Quick-Action Pill (Phone / Email / Link) - Icon-First Apple HIG */}
                  {entityPopoverPresence.shouldRender && lastEntityPopoverRef.current && (() => {
                    const pop = activeEntityPopover || lastEntityPopoverRef.current;
                    const isZaloEligible = pop.type === 'phone' && isZaloEligiblePhone(pop.value);
                    const copyKey = `pop-${pop.type}-${pop.value}`;
                    const isCopied = copiedNoteEntityKey === copyKey;
                    const motionClass = entityPopoverPresence.isExiting
                      ? pop.openUp
                        ? 'apple-entity-popover-exit-up pointer-events-none'
                        : 'apple-entity-popover-exit-down pointer-events-none'
                      : pop.openUp
                        ? 'apple-entity-popover-enter-up'
                        : 'apple-entity-popover-enter-down';
                    return (
                      <div
                        key={`${pop.type}-${pop.value}-${pop.top}-${pop.left}`}
                        ref={entityPopoverRef}
                        onMouseDown={(e) => e.preventDefault()}
                        style={{ top: `${pop.top}px`, left: `${pop.left}px` }}
                        className={cn(
                          'absolute z-40 inline-flex items-center gap-0.5 p-1 rounded-full bg-white dark:bg-[#1c1c1e] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.22),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_16px_38px_rgba(0,0,0,0.72)] select-none whitespace-nowrap',
                          motionClass
                        )}
                      >
                        {(() => {
                          if (pop.type !== 'url') return null;
                          const safeHref = toSafeHttpHref(pop.href || pop.value);
                          if (!safeHref) return null;
                          return (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => {
                                toast.success('Đang mở liên kết...', { duration: 1400 });
                                window.setTimeout(() => setActiveEntityPopover(null), 80);
                              }}
                              className="h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 text-[11.5px] font-semibold text-[#0066cc] dark:text-[#4da6ff] hover:bg-[#0071e3]/12 active:scale-95 transition-[transform,background-color] duration-micro ease-spring"
                              title={`Mở ${safeHref} (Ctrl/Cmd + Click)`}
                              aria-label={`Mở liên kết ${safeHref}`}
                            >
                              <SFArrowUpRight size={12} />
                              <span>Mở</span>
                            </a>
                          );
                        })()}
                        {pop.type === 'email' && (
                          <a
                            href={`mailto:${encodeURIComponent(pop.value.trim())}`}
                            onClick={() => {
                              window.setTimeout(() => setActiveEntityPopover(null), 80);
                            }}
                            className="h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 text-[11.5px] font-semibold text-[#5856d6] dark:text-[#8b89ff] hover:bg-[#5856d6]/12 active:scale-95 transition-[transform,background-color] duration-micro ease-spring"
                            title={`Gửi email tới ${pop.value} (Ctrl/Cmd + Click)`}
                            aria-label={`Gửi email tới ${pop.value}`}
                          >
                            <SFEnvelope size={12} />
                            <span>Gửi mail</span>
                          </a>
                        )}
                        {pop.type === 'phone' && (
                          <>
                            <a
                              href={`tel:${pop.value.replace(/[^\d+*#]/g, '')}`}
                              onClick={() => {
                                window.setTimeout(() => setActiveEntityPopover(null), 80);
                              }}
                              className="h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 text-[11.5px] font-semibold text-[#248a3d] dark:text-[#30d158] hover:bg-[#34c759]/14 active:scale-95 transition-[transform,background-color] duration-micro ease-spring"
                              title={`Gọi ${pop.label}`}
                              aria-label={`Gọi ${pop.label}`}
                            >
                              <SFPhone size={12} />
                              <span>Gọi</span>
                            </a>
                            {isZaloEligible && buildSafeZaloUrl(pop.value) && (
                              <a
                                href={buildSafeZaloUrl(pop.value)}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => {
                                  toast.success('Đang mở Zalo...', { duration: 1400 });
                                  window.setTimeout(() => setActiveEntityPopover(null), 80);
                                }}
                                className="h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 text-[11.5px] font-semibold text-[#0068FF] dark:text-[#4da6ff] hover:bg-[#0068FF]/12 active:scale-95 transition-[transform,background-color] duration-micro ease-spring"
                                title={`Mở Zalo ${pop.label} (Ctrl/Cmd + Click)`}
                                aria-label={`Mở Zalo ${pop.label}`}
                              >
                                <ZaloLogo size={14} className="rounded-[3.5px]" />
                                <span>Zalo</span>
                              </a>
                            )}
                          </>
                        )}
                        <div className="w-[1px] h-3.5 bg-black/10 dark:bg-white/12 mx-0.5" />
                        <button
                          type="button"
                          onClick={() => {
                            const msg =
                              pop.type === 'phone'
                                ? `Đã chép SĐT ${pop.label}!`
                                : pop.type === 'email'
                                ? `Đã chép email ${pop.value}!`
                                : `Đã chép link ${pop.label}!`;
                            void handleCopyNoteEntity(pop.value, copyKey, msg);
                          }}
                          className={cn(
                            'h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 text-[11.5px] font-semibold active:scale-95 transition-[transform,background-color,color] duration-micro ease-spring cursor-pointer',
                            isCopied
                              ? 'text-[#248a3d] dark:text-[#30d158] bg-[#34c759]/12'
                              : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.06] dark:hover:bg-white/10'
                          )}
                          title={isCopied ? 'Đã sao chép' : 'Sao chép'}
                          aria-label={isCopied ? 'Đã sao chép' : 'Sao chép'}
                        >
                          {isCopied ? (
                            <SFCheckmark size={12} className="text-[#248a3d] dark:text-[#30d158]" />
                          ) : (
                            <SFSquareOnSquare size={12} />
                          )}
                          <span>{isCopied ? 'Đã chép' : 'Chép'}</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Smart Entities Strip (Auto-detected Phone / Email / Link) */}
              {!isCompactWindow && detectedNoteEntities.length > 0 && (
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className="relative pt-2 pb-1 shrink-0 select-none flex items-center"
                >
                  {entitiesStripOverflow.left && (
                    <button
                      type="button"
                      onClick={() => {
                        entitiesStripRef.current?.scrollBy({ left: -180, behavior: getMotionScrollBehavior() });
                      }}
                      className="absolute left-0 z-10 w-6 h-6 rounded-full bg-white dark:bg-[#2c2c2e] shadow-sm inline-flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3c] active:scale-90 transition-[transform,background-color] duration-hover cursor-pointer"
                      title="Cuộn sang trái"
                      aria-label="Cuộn danh sách liên kết sang trái"
                    >
                      <SFChevronLeft size={11} />
                    </button>
                  )}
                  <div
                    ref={entitiesStripRef}
                    onScroll={updateEntitiesStripOverflow}
                    onWheel={(e) => {
                      const el = entitiesStripRef.current;
                      if (!el || el.scrollWidth <= el.clientWidth) return;
                      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                        e.preventDefault();
                        el.scrollLeft += e.deltaY;
                      }
                    }}
                    className={cn(
                      'flex-1 flex items-center gap-1.5 px-0.5 overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
                      entitiesStripOverflow.left && entitiesStripOverflow.right
                        ? 'px-9 apple-chip-rail-fade-both'
                        : entitiesStripOverflow.right
                        ? 'pr-9 apple-chip-rail-fade-right'
                        : entitiesStripOverflow.left
                        ? 'pl-9 apple-chip-rail-fade-left'
                        : ''
                    )}
                    aria-label="Liên kết, email và số điện thoại được nhận diện"
                  >
                  {detectedNoteEntities.map((chip) => {
                    const copyKey = `note-chip-${chip.type}-${chip.value}`;
                    const isCopied = copiedNoteEntityKey === copyKey;
                    if (chip.type === 'phone') {
                      const zaloUrl = buildSafeZaloUrl(chip.value);
                      const showZaloChip = Boolean(zaloUrl) && isZaloEligiblePhone(chip.value) && !hiddenZaloPhones.has(normalizePhoneKey(chip.value));
                      return (
                        <div
                          key={copyKey}
                          className={cn(
                            'inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full shrink-0 whitespace-nowrap transition-[border-color,background-color] duration-hover',
                            NOTE_CANVAS_ELEVATED_CHIP
                          )}
                        >
                          <a
                            href={`tel:${chip.value.replace(/[^\d+*#]/g, '')}`}
                            className="h-full px-2.5 rounded-full inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap text-[12px] font-medium tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.12] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color] duration-hover"
                            title={`Gọi ${chip.label}`}
                          >
                            <SFPhone size={11.5} className="text-[#248a3d] dark:text-[#30d158] shrink-0" />
                            <span className="whitespace-nowrap shrink-0">{chip.label}</span>
                          </a>
                          <span aria-hidden="true" className="w-px h-3.5 bg-black/[0.1] dark:bg-white/[0.14] shrink-0" />
                          {showZaloChip && (
                            <a
                              href={zaloUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-[26px] h-[26px] rounded-full inline-flex items-center justify-center hover:bg-black/[0.04] dark:hover:bg-white/[0.12] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0068FF]/40 transition-[transform,background-color] duration-hover shrink-0"
                              title={`Mở Zalo ${chip.label}`}
                              aria-label={`Mở Zalo ${chip.label}`}
                            >
                              <ZaloLogo size={15} className="rounded-[4px]" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyNoteEntity(chip.value, copyKey, `Đã chép SĐT ${chip.label}!`)}
                            className={cn(
                              "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color,color] duration-hover cursor-pointer shrink-0",
                              isCopied
                                ? "bg-[#248a3d]/12 dark:bg-[#30d158]/20 text-[#248a3d] dark:text-[#30d158]"
                                : "text-[#48484a] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.12]"
                            )}
                            title="Sao chép SĐT"
                            aria-label={`Sao chép SĐT ${chip.label}`}
                          >
                            {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                          </button>
                        </div>
                      );
                    }
                    if (chip.type === 'email') {
                      return (
                        <div
                          key={copyKey}
                          className={cn(
                            'inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full shrink-0 transition-[border-color,background-color] duration-hover',
                            NOTE_CANVAS_ELEVATED_CHIP
                          )}
                        >
                          <a
                            href={`mailto:${encodeURIComponent(chip.value.trim())}`}
                            className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.12] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color] duration-hover"
                            title={`Gửi email tới ${chip.value}`}
                          >
                            <SFEnvelope size={11.5} className="text-[#5856d6] dark:text-[#7d7aff] shrink-0" />
                            <span className="max-w-[168px] truncate">{chip.label}</span>
                          </a>
                          <span aria-hidden="true" className="w-px h-3.5 bg-black/[0.1] dark:bg-white/[0.14] shrink-0" />
                          <button
                            type="button"
                            onClick={() => void handleCopyNoteEntity(chip.value, copyKey, `Đã chép email ${chip.value}!`)}
                            className={cn(
                              "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color,color] duration-hover cursor-pointer shrink-0",
                              isCopied
                                ? "bg-[#248a3d]/12 dark:bg-[#30d158]/20 text-[#248a3d] dark:text-[#30d158]"
                                : "text-[#48484a] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.12]"
                            )}
                            title="Sao chép email"
                            aria-label={`Sao chép email ${chip.value}`}
                          >
                            {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                          </button>
                        </div>
                      );
                    }
                    const safeChipUrl = toSafeHttpHref(chip.value);
                    if (!safeChipUrl) return null;
                    return (
                      <div
                        key={copyKey}
                        className={cn(
                          'inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full shrink-0 transition-[border-color,background-color] duration-hover',
                          NOTE_CANVAS_ELEVATED_CHIP
                        )}
                      >
                        <a
                          href={safeChipUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group/link h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.12] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color] duration-hover"
                          title={`Mở ${chip.value}`}
                        >
                          <SFLink size={11.5} className="text-[#0071e3] dark:text-[#4da6ff] shrink-0" />
                          <span className="max-w-[168px] truncate">{chip.label}</span>
                          <SFArrowUpRight size={10} className="text-[#48484a] dark:text-[#d1d1d6] group-hover/link:text-[#0071e3] dark:group-hover/link:text-[#4da6ff] group-hover/link:translate-x-[1px] group-hover/link:-translate-y-[1px] transition-[transform,color] duration-hover shrink-0" />
                        </a>
                        <span aria-hidden="true" className="w-px h-3.5 bg-black/[0.1] dark:bg-white/[0.14] shrink-0" />
                        <button
                          type="button"
                          onClick={() => void handleCopyNoteEntity(chip.value, copyKey, `Đã chép link ${chip.label}!`)}
                          className={cn(
                            "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color,color] duration-hover cursor-pointer shrink-0",
                            isCopied
                              ? "bg-[#248a3d]/12 dark:bg-[#30d158]/20 text-[#248a3d] dark:text-[#30d158]"
                              : "text-[#48484a] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.12]"
                          )}
                          title="Sao chép liên kết"
                          aria-label={`Sao chép liên kết ${chip.label}`}
                        >
                          {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                        </button>
                      </div>
                    );
                  })}
                  </div>
                  {entitiesStripOverflow.right && (
                    <button
                      type="button"
                      onClick={() => {
                        entitiesStripRef.current?.scrollBy({ left: 180, behavior: getMotionScrollBehavior() });
                      }}
                      className="absolute right-0 z-10 w-6 h-6 rounded-full bg-white dark:bg-[#2c2c2e] shadow-sm inline-flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3c] active:scale-90 transition-[transform,background-color] duration-hover cursor-pointer"
                      title="Cuộn sang phải"
                      aria-label="Cuộn danh sách liên kết sang phải"
                    >
                      <SFChevronRight size={11} />
                    </button>
                  )}
                </div>
              )}

              {/* Live Voice Dictation HUD (Animated Enter/Exit above bottom toolbar) */}
              {!isCompactWindow && (
                <ErrorBoundary compact fallbackTitle="Thanh nhập giọng nói gặp sự cố">
                  <QuickNoteVoiceBar
                    isOpen={showVoiceHud}
                    isStarting={voiceDictation.isStarting}
                    isStopping={voiceDictation.isStopping}
                    errorMessage={voiceDictation.errorMessage}
                    hasRetryAudio={voiceDictation.hasRetryAudio}
                    onRetryAudio={handleVoiceRetry}
                    onDiscardRetryAudio={voiceDictation.discardRetryAudio}
                    onStart={handleVoiceStart}
                    onCancel={handleVoiceCancel}
                    isListening={voiceDictation.isListening}
                    isTranscribingAi={voiceDictation.isTranscribingAi}
                    interimText={voiceDictation.interimText}
                    audioLevel={voiceDictation.audioLevel}
                    elapsedSeconds={voiceDictation.elapsedSeconds}
                    lang={voiceDictation.lang}
                    engine={voiceDictation.engine}
                    isSpeechApiSupported={voiceDictation.isSpeechApiSupported}
                    onChangeLang={voiceDictation.setLang}
                    onChangeEngine={voiceDictation.setEngine}
                    onStop={voiceDictation.stop}
                  />
                </ErrorBoundary>
              )}

              {/* Bottom Quick Tools Bar - Apple Liquid Glass Dock - ẨN trong compact mode */}
              {!isCompactWindow && (
              <div data-note-dock className="pt-3 border-t border-black/[0.07] dark:border-white/[0.09] flex items-center justify-between gap-2 shrink-0">
                {/* Left: Content Insertion & Voice Dictation */}
                {editorMode === 'checklist' ? (
                  <div className="flex items-center gap-2 text-[12px] text-[#636366] dark:text-[#a1a1a6] font-medium select-none pl-1">
                    <button
                      type="button"
                      onClick={handleVoiceToggle}
                      disabled={voiceDictation.isTranscribingAi || voiceDictation.isStopping || voiceDictation.hasRetryAudio}
                      className={cn(
                        'w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer active:scale-90',
                        voiceDictation.isListening
                          ? 'bg-rose-500 text-white shadow-sm'
                          : cn(NOTE_CANVAS_ELEVATED_SURFACE, 'hover:scale-105 text-[#0071e3] dark:text-[#2997ff]')
                      )}
                      title={voiceDictation.isListening ? 'Dừng nhập giọng nói' : 'Nhập việc cần làm bằng giọng nói (Tiếng Việt & đa ngôn ngữ)'}
                      data-note-dock-action aria-label={voiceDictation.isListening ? 'Dừng nhập giọng nói' : 'Nhập giọng nói'}
                      aria-pressed={voiceDictation.isListening}
                    >
                      {voiceDictation.isListening ? <SFMicrophoneFill size={15} /> : <SFMicrophone size={15} />}
                    </button>
                    <SFCheckmarkSquare size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
                    <span className="hidden sm:inline">To-do • Danh sách việc cần làm</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handlePickImages}
                      accept={IMAGE_FILE_ACCEPT}
                      multiple
                      className="hidden"
                    />
                    <input
                      type="file"
                      ref={cameraInputRef}
                      onChange={handleNativeCameraCaptured}
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                    />
                    <input
                      type="file"
                      ref={attachmentInputRef}
                      onChange={handlePickFiles}
                      accept={DOCUMENT_FILE_ACCEPT}
                      multiple
                      className="hidden"
                    />
                    <input
                      type="file"
                      ref={reattachInputRef}
                      onChange={(e) => {
                        const picked = e.target.files?.[0];
                        const targetInfo = pendingReattachTargetRef.current;
                        if (reattachInputRef.current) reattachInputRef.current.value = '';
                        pendingReattachTargetRef.current = null;
                        if (!picked || !targetInfo ||
                            !isCurrentFileCard(editorRef.current, activeNoteIdRef.current, targetInfo)) return;
                        const epoch = mediaContextRef.current.epoch;
                        void (async () => {
                          try {
                            const nextExt = picked.name.includes('.') ? picked.name.split('.').pop()?.toLowerCase() || '' : targetInfo.ext;
                            const prepared = await prepareNoteDocument(picked, picked.name, nextExt);
                            const editor = editorRef.current;
                            if (!editor || !isMediaTarget(targetInfo.noteId, epoch) ||
                              !isCurrentFileCard(editor, activeNoteIdRef.current, targetInfo)) return;
                            const before = editor.innerHTML;
                            const temp = document.createElement('div');
                            temp.innerHTML = sanitizeNoteHTML(prepared.html);
                            const freshCard = temp.querySelector('.apple-file-attachment');
                            if (!freshCard) throw new Error('Không thể tạo thẻ tệp.');
                            targetInfo.badge.replaceWith(freshCard);
                            const updated = editor.innerHTML;
                            setLocalContent(updated);
                            localContentRef.current = updated;
                            try {
                              await updateNote(targetInfo.noteId, { content: updated }, undefined, [prepared.record]);
                            } catch (error) {
                              if (isMediaTarget(targetInfo.noteId, epoch)) {
                                if (localContentRef.current === updated) {
                                  rollbackImageInsertion(targetInfo.noteId, before, updated, [], [prepared.occurrenceId]);
                                } else if (editor.contains(freshCard)) {
                                  freshCard.replaceWith(targetInfo.badge);
                                  const restored = editor.innerHTML;
                                  setLocalContent(restored);
                                  localContentRef.current = restored;
                                }
                              }
                              throw error;
                            }
                            toast.success(`Đã đính kèm lại "${picked.name}"`, { id: 'quicknote-attachment-missing' });
                          } catch {
                            toast.error('Không thể đính kèm lại tệp. Vui lòng thử lại.', { id: 'quicknote-attachment-missing' });
                          }
                        })();
                      }}
                      accept={DOCUMENT_FILE_ACCEPT}
                      className="hidden"
                    />

                    {/* 1. Nút Chèn ảnh riêng biệt với Popover 2 lựa chọn: Thiết bị / Chụp hình */}
                    <div className="relative" ref={imagePickerMenuRef}>
                      <button
                        type="button"
                        onClick={() => setShowImagePickerMenu((prev) => !prev)}
                        className={cn(
                          'w-8 h-8 rounded-full flex items-center justify-center hover:scale-105 text-[#0071e3] dark:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer active:scale-90',
                          showImagePickerMenu ? 'bg-[#0071e3]/15 dark:bg-[#2997ff]/20' : NOTE_CANVAS_ELEVATED_SURFACE
                        )}
                        title="Chèn ảnh (chọn từ thiết bị hoặc chụp hình)"
                        data-note-dock-action aria-label="Chèn ảnh"
                        aria-expanded={showImagePickerMenu}
                      >
                        <SFPhotoBadgePlus size={18} />
                      </button>

                      {imagePickerPresence.shouldRender && (
                        <div
                          className={cn(
                            'absolute left-0 bottom-full mb-2 w-[212px] rounded-[18px] bg-white dark:bg-[#1c1c1e] p-1.5 shadow-[0_18px_44px_-10px_rgba(0,0,0,0.22),0_4px_14px_rgba(0,0,0,0.08)] dark:shadow-[0_20px_48px_-10px_rgba(0,0,0,0.65)] z-modal-nested',
                            imagePickerPresence.isExiting ? 'apple-popover-close-bl pointer-events-none' : 'apple-popover-bl'
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setShowImagePickerMenu(false);
                              fileInputRef.current?.click();
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[12px] text-[12.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors duration-hover cursor-pointer text-left"
                          >
                            <SFPhoto size={15} className="text-[#0071e3] dark:text-[#409cff] shrink-0" />
                            <span>Chọn ảnh từ thiết bị</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleTriggerCamera}
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[12px] text-[12.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors duration-hover cursor-pointer text-left"
                          >
                            <SFCameraFill size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>Chụp hình</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* 2. Nút Nhập giọng nói (Talk-to-Text tiếng Việt & đa ngôn ngữ) */}
                    <button
                      type="button"
                      disabled={voiceDictation.isTranscribingAi || voiceDictation.isStopping || voiceDictation.hasRetryAudio}
                      onClick={handleVoiceToggle}
                      className={cn(
                        'w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer active:scale-90',
                        voiceDictation.isListening
                          ? 'bg-rose-500 text-white shadow-sm'
                          : cn(NOTE_CANVAS_ELEVATED_SURFACE, 'hover:scale-105 text-[#0071e3] dark:text-[#2997ff]')
                      )}
                      title={voiceDictation.isListening ? 'Dừng nhập giọng nói' : 'Nhập giọng nói (Tiếng Việt & đa ngôn ngữ)'}
                      data-note-dock-action aria-label={voiceDictation.isListening ? 'Dừng nhập giọng nói' : 'Nhập giọng nói'}
                      aria-pressed={voiceDictation.isListening}
                    >
                      {voiceDictation.isListening ? <SFMicrophoneFill size={15.5} /> : <SFMicrophone size={15.5} />}
                    </button>

                    {/* 3. Nút Đính kèm file tài liệu (chỉ nhận PDF, Word, Excel, ZIP, Text...) */}
                    <button
                      type="button"
                      onClick={() => attachmentInputRef.current?.click()}
                      className={cn(
                        'w-8 h-8 rounded-full flex items-center justify-center hover:scale-105 text-emerald-600 dark:text-emerald-400 transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer active:scale-90',
                        NOTE_CANVAS_ELEVATED_SURFACE
                      )}
                      title="Đính kèm file tài liệu (PDF, Word, Excel, ZIP, Text...)"
                      data-note-dock-action aria-label="Đính kèm file"
                    >
                      <SFPaperclip size={15.5} />
                    </button>
                  </div>
                )}

                {/* Right: Templates, Copy Zalo, Copy Raw & Delete */}
                <div
                  className={cn(
                    'inline-flex items-center gap-1 p-0.5 rounded-full shrink-0 relative',
                    NOTE_CANVAS_ELEVATED_DOCK
                  )}
                  ref={templatesMenuRef}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowZaloMenu(false);
                      setShowToolbarColorMenu(false);
                      setShowTemplatesMenu((prev) => !prev);
                    }}
                    className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-semibold transition-[transform,opacity,background-color,color] duration-hover ease-spring touch-manipulation cursor-pointer active:scale-95 ${
                      showTemplatesMenu
                        ? 'bg-[#0071e3]/15 text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#48484a] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.12]'
                    }`}
                    title={editorMode === 'checklist' ? 'Chọn mẫu To-do công việc hoặc tự tạo mẫu' : 'Chọn mẫu ghi chú công việc hoặc tự tạo mẫu'}
                    data-note-dock-action aria-label="Mẫu ghi chú và To-do"
                    aria-expanded={showTemplatesMenu}
                  >
                    <SFListBulletClipboard size={13.5} className="text-[#0066cc] dark:text-[#2997ff]" />
                    <span data-note-dock-label className="hidden sm:inline">Mẫu</span>
                  </button>

                  {templatesPresence.shouldRender && (() => {
                    const currentModeType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
                    const modeTemplates = getTemplatesForMode(currentModeType, customTemplates);
                    return (
                      <div
                        data-testid="templates-popover"
                        className={`absolute right-0 bottom-full mb-2 w-[328px] max-w-[calc(100vw-2rem)] rounded-[22px] bg-white dark:bg-[#1c1c1e] p-2 shadow-[0_24px_56px_-10px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[0_24px_56px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] z-modal-nested ${templatesPresence.isExiting ? 'apple-popover-close-br pointer-events-none' : 'apple-popover-br'}`}
                      >
                        <div className="max-h-[364px] overflow-y-auto space-y-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                          {modeTemplates.map((tpl) => (
                            <div
                              key={tpl.id}
                              className="group/tpl flex items-center gap-1 rounded-[13px] hover:bg-[#0071e3]/[0.075] dark:hover:bg-[#2997ff]/14 transition-colors duration-hover pr-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => void handleApplyTemplate(tpl, 'smart')}
                                className="flex-1 min-w-0 flex items-center gap-2.5 text-left px-2 py-2 cursor-pointer"
                                title={`Tạo ${currentModeType === 'checklist' ? 'To-do' : 'ghi chú'} mới từ mẫu "${tpl.name}" (không làm mất dữ liệu hiện tại)`}
                              >
                                {renderTemplateIcon(tpl.icon, tpl.color)}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[13px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] group-hover/tpl:text-[#0066cc] dark:group-hover/tpl:text-[#5ac8fa] truncate transition-colors">
                                      {tpl.name}
                                    </span>
                                    {tpl.isCustom && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#0071e3]/10 text-[#0066cc] dark:text-[#64d2ff] font-medium shrink-0">
                                        Của tôi
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11.5px] leading-snug text-[#86868b] dark:text-[#98989f] truncate mt-0.5">
                                    {tpl.subtitle}
                                  </p>
                                </div>
                              </button>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleApplyTemplate(tpl, 'append');
                                  }}
                                  className="h-6 px-2 rounded-full inline-flex items-center gap-1 text-[10.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#0066cc] dark:hover:text-[#4da6ff] bg-black/[0.04] dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/14 opacity-0 group-hover/tpl:opacity-100 focus-visible:opacity-100 transition-[opacity,background-color,color,transform] duration-hover active:scale-95 cursor-pointer"
                                  title="Chèn nối tiếp vào cuối trang hiện tại (giữ nguyên dữ liệu cũ)"
                                  aria-label={`Chèn nối tiếp mẫu ${tpl.name}`}
                                >
                                  <SFPlus size={9.5} />
                                  <span>Nối</span>
                                </button>
                                {tpl.isCustom && (
                                  <button
                                    type="button"
                                    onClick={(e) => handleDeleteCustomTemplate(tpl, e)}
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-rose-500 hover:bg-rose-500/10 opacity-70 group-hover/tpl:opacity-100 transition-[opacity,color,background-color] duration-popover ease-spring cursor-pointer"
                                    title="Xóa mẫu tùy chỉnh này"
                                    aria-label={`Xóa mẫu ${tpl.name}`}
                                  >
                                    <SFTrash size={11} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="mt-2 pt-2 border-t border-black/[0.06] dark:border-white/10 grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={handleOpenSaveCurrentAsTemplate}
                            className="h-8.5 px-3 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] active:scale-[0.98] transition-[transform,background-color] duration-hover cursor-pointer"
                          >
                            <SFDocumentOnDocument size={12.5} className="text-[#0071e3] dark:text-[#4da6ff]" />
                            <span>Lưu làm mẫu</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleOpenNewCustomTemplate}
                            className="h-8.5 px-3 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold tracking-[-0.01em] text-[#0066cc] dark:text-[#4da6ff] bg-[#0071e3]/[0.1] hover:bg-[#0071e3]/[0.16] active:scale-[0.98] transition-[transform,background-color] duration-hover cursor-pointer"
                          >
                            <SFPlus size={12} />
                            <span>Tạo mẫu mới</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => {
                      setShowTemplatesMenu(false);
                      setShowToolbarColorMenu(false);
                      setShowZaloMenu((prev) => !prev);
                    }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] duration-hover ease-spring touch-manipulation cursor-pointer hover:scale-105 active:scale-90 ${
                      copiedZalo
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-xs scale-105'
                        : showZaloMenu
                        ? 'bg-[#0071e3]/15 text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#0066cc] dark:text-[#2997ff] hover:bg-black/[0.05] dark:hover:bg-white/[0.12]'
                    }`}
                    title={copiedZalo ? 'Đã sao chép tin nhắn chuẩn Zalo!' : 'Sao chép tin nhắn chuẩn Zalo công việc'}
                    data-note-dock-action aria-label="Sao chép tin nhắn chuẩn Zalo"
                    aria-expanded={showZaloMenu}
                  >
                    {copiedZalo ? (
                      <SFCheckmark size={14.5} className="text-[#34c759]" />
                    ) : (
                      <SFMessage size={14.5} />
                    )}
                  </button>

                  {zaloMenuPresence.shouldRender && (
                    <div
                      data-testid="zalo-copy-popover"
                      className={`absolute right-0 bottom-full mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-[18px] bg-white dark:bg-[#1c1c1e] p-1.5 shadow-[0_20px_48px_-8px_rgba(0,0,0,0.24),0_4px_12px_rgba(0,0,0,0.08)] z-modal-nested ${zaloMenuPresence.isExiting ? 'apple-popover-close-br pointer-events-none' : 'apple-popover-br'}`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleCopyZaloMessage('work')}
                        className="w-full text-left px-2.5 py-2 rounded-[12px] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/15 transition-colors cursor-pointer group/zalo"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white group-hover/zalo:text-[#0066cc] dark:group-hover/zalo:text-[#4da6ff]">
                            Tin nhắn Zalo công việc
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#0071e3]/12 text-[#0066cc] dark:text-[#4da6ff]">
                            Chuẩn
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                          Có tiêu đề ngày, tiến độ, giờ hẹn &amp; lời kết lịch sự
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyZaloMessage('compact')}
                        className="w-full text-left px-2.5 py-2 rounded-[12px] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                      >
                        <div className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white">
                          Bản gọn nhanh
                        </div>
                        <p className="text-[11px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                          Chỉ tiêu đề &amp; nội dung sạch, dán gửi ngay
                        </p>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyNote}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] duration-hover ease-spring touch-manipulation cursor-pointer hover:scale-105 active:scale-90 ${
                      copied
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-xs scale-105'
                        : 'text-[#48484a] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.12]'
                    }`}
                    title={copied ? 'Đã sao chép nội dung!' : 'Sao chép toàn bộ nội dung ghi chú'}
                    data-note-dock-action aria-label="Sao chép nội dung"
                  >
                    {copied ? (
                      <SFCheckmark size={15} className="text-[#34c759] animate-in zoom-in-75 duration-hover" />
                    ) : (
                      <SFSquareOnSquare size={15} />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (activeNote) {
                        setNoteToDelete({ id: activeNote.id, title: activeNote.title?.trim() || 'Ghi chú hiện tại' });
                      }
                    }}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#48484a] dark:text-[#d1d1d6] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/15 hover:scale-105 transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring touch-manipulation cursor-pointer active:scale-90"
                    title="Xóa ghi chú này"
                    data-note-dock-action aria-label="Xóa ghi chú"
                  >
                    <SFTrash size={15} />
                  </button>
                </div>
              </div>
              )} {/* end !isCompactWindow bottom dock */}
            </div>
            )
          ) : noteOpening ? (
            <div role="status" aria-busy="true" className="flex-1 flex items-center justify-center gap-2 text-sm text-fm-textSecondary">
              <SFArrowClockwise size={16} className="apple-continuous-spin" />
              Đang tải ghi chú…
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-[#76767b]">
              <SFDocument size={40} className="opacity-30 mb-2" />
              <p className="text-sm font-medium">Chưa có ghi chú nào</p>
              <button
                type="button"
                onClick={() => handleCreateNewNote(typeFilter === 'checklist' ? 'checklist' : 'note')}
                className={`mt-3 px-4 py-1.5 rounded-full text-white text-xs font-semibold shadow-xs transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-95 ${
                  typeFilter === 'checklist'
                    ? 'bg-[#0071e3] hover:bg-[#0077ed]'
                    : 'bg-amber-500 hover:bg-amber-600'
                }`}
              >
                {typeFilter === 'checklist' ? 'Tạo To-do ngay' : 'Tạo ghi chú ngay'}
              </button>
            </div>
          )}

                  </div>
      </div>

      {/* ─────────────────── Apple macOS 27 / iOS 26 HIG Reminder Sheets ─────────────────── */}
      {(showReminderModal || Boolean(todoReminderTarget) || hasOpenedReminderModals) && (
        <ErrorBoundary compact resetKey={showReminderModal || todoReminderTarget ? 1 : 0} fallbackTitle="Cửa sổ nhắc nhở gặp sự cố">
          <React.Suspense fallback={null}>
            <QuickNoteReminderModals
              showReminderModal={showReminderModal}
              setShowReminderModal={setShowReminderModal}
              activeNote={activeNote}
              reminderDate={reminderDate}
              setReminderDate={setReminderDate}
              reminderDesktop={reminderDesktop}
              setReminderDesktop={setReminderDesktop}
              reminderNotifyEmail={reminderNotifyEmail}
              setReminderNotifyEmail={setReminderNotifyEmail}
              reminderEmail={reminderEmail}
              setReminderEmail={setReminderEmail}
              isSendingTestEmail={isSendingTestEmail}
              handleSendTestEmail={handleSendTestEmail}
              smtpStatus={smtpStatus}
              showSmtpConfig={showSmtpConfig}
              setShowSmtpConfig={setShowSmtpConfig}
              smtpEmailInput={smtpEmailInput}
              setSmtpEmailInput={setSmtpEmailInput}
              smtpPassInput={smtpPassInput}
              setSmtpPassInput={setSmtpPassInput}
              isConfiguringSmtp={isConfiguringSmtp}
              handleSaveSmtpConfig={handleSaveSmtpConfig}
              handleApplyPreset={handleApplyPreset}
              handleApplyPresetTime={handleApplyPresetTime}
              handleApplyNextMonday={handleApplyNextMonday}
              handleRemoveNoteReminder={handleRemoveNoteReminder}
              handleSaveReminder={handleSaveReminder}
              todoReminderTarget={todoReminderTarget}
              setTodoReminderTarget={setTodoReminderTarget}
              handleSaveIndividualTaskReminder={handleSaveIndividualTaskReminder}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* ─────────────────── Apple HIG Custom Template Editor Modal ─────────────────── */}
      {(showCustomTemplateModal || hasOpenedTemplateModal) && (
        <ErrorBoundary compact resetKey={showCustomTemplateModal ? 1 : 0} fallbackTitle="Trình tạo mẫu ghi chú gặp sự cố">
          <React.Suspense fallback={null}>
            <NoteTemplatesModal
              isOpen={showCustomTemplateModal}
              onClose={() => setShowCustomTemplateModal(false)}
              draft={templateDraft}
              onChangeDraft={setTemplateDraft}
              onSave={handleSaveTemplateDraft}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {(showLockConfigModal || showLockRemoveModal || hasOpenedPinModals) && (
        <ErrorBoundary compact resetKey={showLockConfigModal || showLockRemoveModal ? 1 : 0} fallbackTitle="Cửa sổ khóa PIN gặp sự cố">
          <React.Suspense fallback={null}>
            <QuickNotePinModals
              activeNote={activeNote}
              unlockedNoteIds={unlockedNoteIds}
              showLockConfigModal={showLockConfigModal}
              showLockRemoveModal={showLockRemoveModal}
              onCloseLockConfig={() => setShowLockConfigModal(false)}
              onOpenLockRemove={() => setShowLockRemoveModal(true)}
              onCloseLockRemove={() => setShowLockRemoveModal(false)}
              onVerifyPin={verifyNotePassword}
              onSaveLockPassword={handleSaveLockPassword}
              onRemoveLockSuccess={handleRemoveNoteLock}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}


      {/* ─────────────────── Responsive Camera Capture Modal (Kept mounted after first open for exit animation) ─────────────────── */}
      {(showCameraModal || hasOpenedCameraModal) && (
        <ErrorBoundary compact resetKey={showCameraModal ? 1 : 0} fallbackTitle="Cửa sổ chụp hình gặp sự cố">
          <React.Suspense fallback={null}>
            <QuickNoteCameraModal
              isOpen={showCameraModal}
              onClose={() => { cameraTargetNoteRef.current = null; setShowCameraModal(false); }}
              onUseNativeCamera={handleNativeCamera}
              onCapture={async (file) => {
                if (!cameraTargetNoteRef.current || cameraTargetNoteRef.current !== activeNoteIdRef.current || isNoteLocked || editorMode !== 'text') return false;
                return handleInsertImageFiles([file]);
              }}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* ─────────────────── Full-Size Image Lightbox Portal (Lazy-Loaded) ─────────────────── */}
      {lightboxPresence.shouldRender &&
        (() => {
          const activeImg = lightboxImage || lastLightboxImageRef.current;
          if (!activeImg) return null;
          return (
            <ErrorBoundary compact resetKey={activeImg.id} fallbackTitle="Trình xem ảnh gặp sự cố">
              <React.Suspense fallback={null}>
                <QuickNoteImageLightbox
                  isExiting={lightboxPresence.isExiting}
                  activeImg={activeImg}
                  noteImages={noteImages}
                  currentImageIndex={currentImageIndex}
                  hasActiveNote={Boolean(activeNote)}
                  isEditingImage={isEditingImage}
                  lightboxZoom={lightboxZoom}
                  lightboxPan={lightboxPan}
                  isLightboxPanning={isLightboxPanning}
                  lightboxImgRef={lightboxImgRef}
                  onStartPan={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsLightboxPanning(true);
                    lightboxPanStartRef.current = {
                      startX: e.clientX,
                      startY: e.clientY,
                      originX: lightboxPan.x,
                      originY: lightboxPan.y,
                    };
                  }}
                  onZoomWheel={(delta) => {
                    setLightboxZoom((z) => {
                      const next = Math.min(4, Math.max(0.5, +(z + delta).toFixed(2)));
                      if (next <= 1) {
                        setLightboxPan({ x: 0, y: 0 });
                      }
                      return next;
                    });
                  }}
                  onZoomIn={handleZoomInLightbox}
                  onZoomOut={handleZoomOutLightbox}
                  onResetZoom={handleResetLightboxZoom}
                  onToggleDoubleZoom={handleToggleDoubleZoom}
                  onPrevImage={handlePrevImage}
                  onNextImage={handleNextImage}
                  onClose={() => {
                    setShowOcrPanel(false);
                    setLightboxImage(null);
                    handleResetLightboxZoom();
                  }}
                  onOpenEditor={() => {
                    setShowOcrPanel(false);
                    setIsEditingImage(true);
                  }}
                  onPreloadEditor={() => {
                    void preloadImageEditorModal();
                  }}
                  onCopyImage={handleCopyImage}
                  onDeleteImage={(imageId, imageUrl) => {
                    if (lightboxOwnerNoteIdRef.current !== activeNoteIdRef.current || currentLightboxImageIdRef.current !== imageId) return;
                    void handleDeleteImage(imageId, imageUrl);
                  }}
                  liveTextEnabled={liveTextEnabled}
                  liveTextHighlightAll={liveTextHighlightAll}
                  liveTextRetryToken={liveTextRetryToken}
                  liveTextStatus={liveTextStatus}
                  liveTextCopied={liveTextCopied}
                  onSetLiveTextEnabled={setLiveTextEnabled}
                  onToggleLiveTextHighlightAll={() => setLiveTextHighlightAll((prev) => !prev)}
                  onRetryLiveText={() => setLiveTextRetryToken((t) => t + 1)}
                  onLiveTextStatusChange={handleOcrStatusChange}
                  onCopyAllText={async (overrideText) => {
                    const content = (overrideText ?? ocrDraftText ?? liveTextStatus.fullText ?? '').trim();
                    if (!content) return;
                    try {
                      await navigator.clipboard.writeText(content);
                      setLiveTextCopied(true);
                      toast.success('Đã sao chép toàn bộ chữ!', { id: 'live-text-copy' });
                      if (liveTextCopiedTimerRef.current) clearTimeout(liveTextCopiedTimerRef.current);
                      liveTextCopiedTimerRef.current = setTimeout(() => setLiveTextCopied(false), 1600);
                    } catch {
                      toast.error('Không thể sao chép vào Clipboard.');
                    }
                  }}
                  onCopyTabularText={async () => {
                    const tabular = (
                      liveTextStatus.tabularText ||
                      ocrDraftText ||
                      liveTextStatus.fullText ||
                      ''
                    ).trim();
                    if (!tabular) return;
                    try {
                      await navigator.clipboard.writeText(tabular);
                      toast.success('Đã chép dạng bảng (dán thẳng vào Excel / Sheets)!', {
                        id: 'live-text-table-copy',
                      });
                    } catch {
                      toast.error('Không thể sao chép vào Clipboard.');
                    }
                  }}
                  onInsertOcrIntoActiveNote={handleInsertOcrIntoActiveNote}
                  showOcrPanel={showOcrPanel}
                  ocrPanelShouldRender={ocrPanelPresence.shouldRender}
                  ocrPanelIsExiting={ocrPanelPresence.isExiting}
                  onSetShowOcrPanel={setShowOcrPanel}
                  ocrInspectorTab={ocrInspectorTab}
                  onChangeOcrInspectorTab={(tab) => { ocrInitialTabSetRef.current = true; setOcrInspectorTab(tab); }}
                  ocrSearchQuery={ocrSearchQuery}
                  onChangeOcrSearchQuery={setOcrSearchQuery}
                  ocrTextViewMode={ocrTextViewMode}
                  onToggleOcrTextViewMode={() =>
                    setOcrTextViewMode((m) => (m === 'lines' ? 'edit' : 'lines'))
                  }
                  ocrDraftText={ocrDraftText}
                  onChangeOcrDraftText={(text) => { ocrDraftDirtyRef.current = true; setOcrDraftText(text); }}
                  copiedOcrKey={copiedOcrKey}
                  onCopyOcrSnippet={handleCopyOcrSnippet}
                  hiddenZaloPhones={hiddenZaloPhones}
                />
              </React.Suspense>
            </ErrorBoundary>
          );
        })()}

      {/* ─────────────────── Apple QuickLook File Preview Modal ─────────────────── */}
      {(Boolean(filePreviewModal) || hasOpenedFilePreview) && (
        <ErrorBoundary compact resetKey={currentFilePreview?.url ?? null} fallbackTitle="Trình xem tệp đính kèm gặp sự cố">
          <React.Suspense fallback={null}>
            <FilePreviewLightbox
              isOpen={Boolean(filePreviewModal)}
              currentFilePreview={currentFilePreview}
              isPreviewFullscreen={isPreviewFullscreen}
              isPreviewLoading={isPreviewLoading || (Boolean(filePreviewModal) && loadedPreviewSession !== filePreviewModal)}
              isSwitchingExcelSheet={isSwitchingExcelSheet}
              previewBlobUrl={previewBlobUrl}
              previewTextContent={previewTextContent}
              officePreview={officePreview}
              onClose={() => {
                filePreviewTargetRef.current = null;
                setFilePreviewModal(null);
                setIsPreviewFullscreen(false);
              }}
              onToggleFullscreen={() => setIsPreviewFullscreen((prev) => !prev)}
              onSelectExcelSheet={(idx) => {
                if (!officePreview || officePreview.kind !== 'excel') return;
                excelSheetAbortRef.current?.abort();
                excelSheetAbortRef.current = null;
                if (officePreview.loadedSheets[idx]) {
                  setIsSwitchingExcelSheet(false);
                  setOfficePreview((prev) =>
                    prev && prev.kind === 'excel' ? { ...prev, activeSheetIndex: idx } : prev
                  );
                  return;
                }
                const controller = new AbortController();
                excelSheetAbortRef.current = controller;
                setIsSwitchingExcelSheet(true);
                void import('@/services/officePreview/officePreviewEngine')
                  .then(({ loadExcelSheetOnDemand }) =>
                    loadExcelSheetOnDemand(
                      officePreview,
                      idx,
                      currentFilePreview?.name || 'workbook.xlsx',
                      controller.signal
                    )
                  )
                  .then((updated) => {
                    if (controller.signal.aborted) return;
                    setOfficePreview((prev) => {
                      if (!prev || prev.kind !== 'excel' || prev.sourceBuffer !== updated.sourceBuffer) return prev;
                      return updated;
                    });
                  })
                  .catch((err: unknown) => {
                    if (err instanceof DOMException && err.name === 'AbortError') return;
                    console.error('Lỗi khi chuyển trang tính Excel:', err);
                    if (!controller.signal.aborted) toast.error('Không thể nạp trang tính. Hãy thử lại hoặc tải tệp gốc.', { id: 'excel-sheet-preview-error' });
                  })
                  .finally(() => {
                    if (excelSheetAbortRef.current === controller) {
                      excelSheetAbortRef.current = null;
                      setIsSwitchingExcelSheet(false);
                    }
                  });
              }}
              onEditImage={(image) => {
                // A file card and an inline image occurrence are different objects.
                // Keep the original attachment and create an independent editable image.
                const owner = activeNoteIdRef.current;
                const previewTarget = filePreviewTargetRef.current;
                if (!owner || isNoteLocked || editorMode !== 'text' || !previewTarget) return;
                void (async () => {
                  try {
                    if (!image.url.startsWith('blob:') && !image.url.startsWith('data:')) throw new Error('Chỉ có thể chỉnh sửa ảnh cục bộ.');
                    const blob = await dataUrlToBlob(image.url);
                    const file = new File([blob], image.name || 'Anh_dinh_kem', { type: blob.type });
                    const prepared = await prepareNoteImage(file, image.name || 'Anh_dinh_kem');
                    if (!prepared.image) throw new Error('Định dạng ảnh này không hỗ trợ chỉnh sửa nội tuyến.');
                    if (activeNoteIdRef.current !== owner || filePreviewTargetRef.current !== previewTarget || mediaContextRef.current.locked || !mediaContextRef.current.isOpen || mediaContextRef.current.mode !== 'text' ||
                        !editorRef.current?.contains(previewTarget.badge)) return;
                    const beforeHtml = editorRef.current?.innerHTML ?? localContentRef.current ?? '';
                    const nextHtml = insertHtmlIntoEditor(prepared.html, { skipSave: true });
                    const currentImages = useNoteStore.getState().notes.find((n) => n.id === owner)?.images || [];
                    try {
                      await updateNote(owner, { content: nextHtml, images: [...currentImages, prepared.image] }, undefined, prepared.original ? [prepared.original] : []);
                    } catch (err) {
                      rollbackImageInsertion(owner, beforeHtml, nextHtml, [prepared.image]);
                      throw err;
                    }
                    if (activeNoteIdRef.current !== owner) return;
                    setFilePreviewModal(null);
                    setIsPreviewFullscreen(false);
                    lightboxOwnerNoteIdRef.current = owner;
                    setLightboxImage(prepared.image);
                    setIsEditingImage(true);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Không thể tạo bản sao ảnh để chỉnh sửa.');
                  }
                })();
              }}
              onDeleteFile={handleDeleteFileFromPreview}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* ────────────────── Apple Markup Image Editor Modal (Lazy-loaded, kept mounted for exit animation) ────────────────── */}
      {(lightboxImage || lastLightboxImageRef.current) && hasOpenedImageEditor && (
        <ErrorBoundary compact resetKey={(lightboxImage || lastLightboxImageRef.current)?.id ?? null} fallbackTitle="Trình chỉnh sửa ảnh gặp sự cố hiển thị">
          <React.Suspense fallback={null}>
            <ImageEditorModal
              isOpen={isEditingImage}
              onClose={() => setIsEditingImage(false)}
              image={(lightboxImage || lastLightboxImageRef.current)!}
              onSave={handleSaveEditedImage}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* Unified Apple Confirm Delete Dialog for Notes */}
      <ConfirmDeleteDialog
        isOpen={Boolean(noteToDelete)}
        title="Xóa ghi chú này?"
        message="Ghi chú và tất cả hình ảnh, tệp đính kèm liên quan sẽ bị xóa vĩnh viễn khỏi hệ thống. Hành động này không thể hoàn tác."
        itemLabel={noteToDelete?.title}
        confirmText="Xóa ghi chú"
        cancelText="Hủy"
        onConfirm={() => {
          if (noteToDelete) {
            void deleteNote(noteToDelete.id);
            setNoteToDelete(null);
          }
        }}
        onCancel={() => setNoteToDelete(null)}
      />
    </>,
    document.body
  );
};
