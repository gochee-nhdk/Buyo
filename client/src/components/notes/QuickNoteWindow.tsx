import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, startTransition, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { toSafeMediaUrl } from '@/lib/htmlText';
import { buildSafeZaloUrl, cn } from '@/lib/utils';
import { toSafeHttpHref } from '@/lib/sanitizeHtml';
import { motionTokens, useAppleTabSpring } from '@/lib/motion';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import {
  SFDocument,
  SFPlus,
  SFPin,
  SFMinus,
  SFXmark,
  SFTrash,
  SFSquareOnSquare,
  SFCheckmark,
  SFSidebarLeft,
  SFMagnifyingglass,
  SFCheckmarkSquare,
  SFPencil,
  SFSquareAndPencil,
  SFClock,
  SFBell,
  SFBellBadge,
  SFPhoto,
  SFPhotoBadgePlus,
  SFArrowDownToLine,
  SFChevronLeft,
  SFChevronRight,
  SFChevronDown,
  SFWandAndSparkles,
  SFSparkles,
  SFListBullet,
  SFListNumber,
  SFTextQuote,
  SFCheckmarkCircle,
  SFBriefcase,
  SFDocumentOnDocument,
  SFGlobe,
  SFLock,
  SFLockOpen,
  SFPaperclip,
  SFArrowClockwise,
  SFEnvelope,
  SFPaperplaneFill,
  SFGearshape,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowDownRightAndArrowUpLeft,
  SFScissors,
  AppleNotesBadge,
  ZaloLogo,
  SFTextBelowPhoto,
} from '@/components/ui/AppleIcon';
import { useNoteStore } from '@/stores/note-store';
import { useDesktopPinnedNote, useDesktopPinnedNoteStore } from '@/hooks/useDesktopPinnedNote';
import { QuickNoteItem, NoteImageAttachment } from '@/types/workspace';
import { reminderService, playAppleChime } from '@/services/reminderService';
import {
  compressImageFile,
  captureScreenSnapshot,
  downloadImage,
  copyImageToClipboard,
  formatFileSize,
} from '@/services/noteImageService';
import { SnippingToolOverlay } from '@/components/notes/SnippingToolOverlay';
import { LiveTextOverlay, type LiveTextStatus } from '@/components/notes/LiveTextOverlay';
import {
  SFListBulletClipboard,
  SFMessage,
  SFCalendar,
  SFFlag,
  SFMoon,
  SFPerson2,
  SFSunMax,
  SFSunrise,
  SFTag,
  SFCart,
  SFArrowLeftArrowRight,
  SFLink,
  SFPhone,
  SFBuilding2,
  SFArrowUpRight,
} from 'sf-symbols-lib';
import { WritingToolDraftPanel } from './quick-note/WritingToolDraftPanel';
import { FilePreviewLightbox } from './quick-note/FilePreviewLightbox';
import { NoteTemplatesModal, type NoteTemplateDraft } from './quick-note/NoteTemplatesModal';
import { OcrSideInspector } from './quick-note/OcrSideInspector';
import { NoteBackgroundPicker } from './quick-note/NoteBackgroundPicker';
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
import {
  getCachedLiveTextSync,
  hasActiveGeminiVisionKey,
  hydrateLiveTextMemoryCache,
  prefetchImagesLiveText,
  warmupLiveTextWorker,
} from '@/services/liveTextService';
import { tryCalculateInlineMath } from '@/services/mathNotesService';
import {
  runWritingTool,
  WritingToolAction,
} from '@/services/writingToolsService';
import type { LocalLlmLoadProgress } from '@/services/localLlmService';
import { attachmentService } from '@/services/attachmentService';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleDateTimePicker } from '@/components/ui/AppleDateTimePicker';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { sanitizeNoteHTML } from '@/services/backupService';
import toast from 'react-hot-toast';

import {
  COLOR_MAP,
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
  type ChecklistRow,
  toDatetimeLocal,
  formatReminderBadge,
  playPopSound,
  cleanChecklistText,
  normalizeChecklistDraft,
  formatWritingToolResultHtml,
  formatWritingToolPlainText,
  convertTextToNoteBlocks,
  getStrictSelectionLineRects,
  generateInlineImageHtml,
  generateFileCardHtml,
  ensureHtml,
  extractPlainText,
  formatNotePreview,
  removeAttachmentFromHtml,
} from './quick-note/noteHelpers';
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
import {
  isOfficePreviewableExtension,
  loadExcelSheetOnDemand,
  loadOfficePreviewFromBuffer,
} from '@/services/officePreview/officePreviewEngine';
import type { OfficePreviewResult } from '@/services/officePreview/types';

const QuickNoteModeSwitcher: React.FC<{
  editorMode: 'text' | 'checklist';
  isCompactWindow: boolean;
  onSwitchMode: (mode: 'note' | 'checklist') => void;
}> = React.memo(({ editorMode, isCompactWindow, onSwitchMode }) => {
  const isChecklistActive = editorMode === 'checklist';
  const activeId = isChecklistActive ? 'checklist' : 'note';
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(trackRef, pillRef, activeId, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  return (
    <div
      className={cn(
        'relative p-[3px] rounded-full border-0 bg-[rgba(15,23,42,0.08)] dark:bg-white/[0.09] shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none ml-1 shrink-0 select-none',
        isCompactWindow ? 'w-[64px]' : 'w-[176px]'
      )}
    >
      {/* Inner 2-column grid for 100% symmetric tabs */}
      <div
        ref={trackRef}
        role="tablist"
        aria-label="Chế độ ghi chú"
        className="relative grid grid-cols-2 w-full h-[26px] items-center rounded-full"
      >
        {/* Fluid Sliding Pill Indicator driven by project-wide useAppleTabSpring */}
        <div
          ref={pillRef}
          aria-hidden="true"
          className="absolute inset-y-0 left-0 rounded-full bg-[#0071e3] dark:bg-[#0a84ff] shadow-[0_1.5px_5px_rgba(0,113,227,0.28),0_0.5px_1.5px_rgba(0,113,227,0.16)] dark:shadow-[0_2px_6px_rgba(10,132,255,0.34)] pointer-events-none z-0 opacity-0 transition-opacity duration-150"
        />

        {/* Nút 1: Ghi chú */}
        <button
          type="button"
          role="tab"
          aria-selected={!isChecklistActive}
          data-tab-id="note"
          onClick={() => onSwitchMode('note')}
          className={cn(
            'group relative z-10 w-full h-full flex items-center justify-center gap-1.5 rounded-full text-[12px] transition-[transform,opacity,background-color,color] duration-200 cursor-pointer active:scale-95 shrink-0 whitespace-nowrap px-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
            !isChecklistActive
              ? 'text-white font-bold'
              : 'font-semibold text-[#5c5c63] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
          )}
          title="Chế độ Ghi chú văn bản"
        >
          <SFSquareAndPencil
            size={13}
            className={cn(
              'shrink-0 transition-[color,transform] duration-200',
              !isChecklistActive
                ? 'text-white scale-105'
                : 'text-[#5c5c63] dark:text-[#a1a1a6] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
            )}
          />
          {!isCompactWindow && <span className="leading-none text-center">Ghi chú</span>}
        </button>

        {/* Nút 2: To-do */}
        <button
          type="button"
          role="tab"
          aria-selected={isChecklistActive}
          data-tab-id="checklist"
          onClick={() => onSwitchMode('checklist')}
          className={cn(
            'group relative z-10 w-full h-full flex items-center justify-center gap-1.5 rounded-full text-[12px] transition-[transform,opacity,background-color,color] duration-200 cursor-pointer active:scale-95 shrink-0 whitespace-nowrap px-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
            isChecklistActive
              ? 'text-white font-bold'
              : 'font-semibold text-[#5c5c63] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
          )}
          title="Chế độ To-do việc cần làm"
        >
          <SFCheckmarkSquare
            size={13}
            className={cn(
              'shrink-0 transition-[color,transform] duration-200',
              isChecklistActive
                ? 'text-white scale-105'
                : 'text-[#5c5c63] dark:text-[#a1a1a6] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
            )}
          />
          {!isCompactWindow && <span className="leading-none text-center">To-do</span>}
        </button>
      </div>
    </div>
  );
});

export const QuickNoteWindow: React.FC = () => {
  const isOpen = useNoteStore((s) => s.isOpen);
  const windowPresence = useAnimatedPresence(isOpen, 200);
  const activeNoteId = useNoteStore((s) => s.activeNoteId);
  const activeTextNoteId = useNoteStore((s) => s.activeTextNoteId);
  const activeChecklistId = useNoteStore((s) => s.activeChecklistId);
  const requestedMode = useNoteStore((s) => s.requestedMode);
  const clearRequestedMode = useNoteStore((s) => s.clearRequestedMode);
  const notes = useNoteStore((s) => s.notes);
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const closeNote = useNoteStore((s) => s.closeNote);
  const createNote = useNoteStore((s) => s.createNote);
  const selectNote = useNoteStore((s) => s.selectNote);
  const updateNote = useNoteStore((s) => s.updateNote);
  const updateActiveNote = useNoteStore((s) => s.updateActiveNote);
  const deleteNote = useNoteStore((s) => s.deleteNote);
  const togglePinNote = useNoteStore((s) => s.togglePinNote);
  const changeColorNote = useNoteStore((s) => s.changeColorNote);
  const changeBackgroundStyleNote = useNoteStore((s) => s.changeBackgroundStyleNote);
  const changeNoteAppearanceNote = useNoteStore((s) => s.changeNoteAppearanceNote);

  const [noteToDelete, setNoteToDelete] = useState<{ id: string; title: string } | null>(null);

  const [showSidebar, setShowSidebar] = useState(false);
  const sidebarPresence = useAnimatedPresence(showSidebar, motionTokens.duration.exit);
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

  // Compact AI dropdown menu & outside click ref
  const [showCompactAiMenu, setShowCompactAiMenu] = useState(false);
  const compactAiPresence = useAnimatedPresence(showCompactAiMenu, 180);
  const compactAiMenuRef = useRef<HTMLDivElement>(null);

  // Text color picker menus (Main toolbar + Floating selection toolbar)
  const [showToolbarColorMenu, setShowToolbarColorMenu] = useState(false);
  const toolbarColorPresence = useAnimatedPresence(showToolbarColorMenu, 180);
  const toolbarColorMenuRef = useRef<HTMLDivElement>(null);
  const toolbarColorTriggerRef = useRef<HTMLButtonElement>(null);
  const [showFloatingColorMenu, setShowFloatingColorMenu] = useState(false);
  const floatingColorPresence = useAnimatedPresence(showFloatingColorMenu, 180);
  const floatingColorMenuRef = useRef<HTMLDivElement>(null);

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
  const [unlockedNoteIds, setUnlockedNoteIds] = useState<string[]>([]);
  const { pinnedNoteId: desktopPinnedNoteId, pinNoteToDesktop, unpinDesktopNote } = useDesktopPinnedNote();

  // Mirror in-memory unlock state to the Desktop PiP host so locked notes stay shielded
  useEffect(() => {
    useDesktopPinnedNoteStore.getState().setUnlockedNoteIds(unlockedNoteIds);
  }, [unlockedNoteIds]);
  // 6-digit Passcode unlock state
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockShake, setUnlockShake] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  // 6-digit Passcode config modal state
  const [showLockConfigModal, setShowLockConfigModal] = useState(false);
  const [lockCurrentPassword, setLockCurrentPassword] = useState('');
  const [lockNewPassword, setLockNewPassword] = useState('');
  const [lockConfirmPassword, setLockConfirmPassword] = useState('');

  // 6-digit Passcode removal modal state (Strictly requires current PIN)
  const [showLockRemoveModal, setShowLockRemoveModal] = useState(false);
  const [lockRemoveInput, setLockRemoveInput] = useState('');
  const [lockRemoveMismatch, setLockRemoveMismatch] = useState(false);

  const editorRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const [isWindowClosing, setIsWindowClosing] = useState(false);
  const closeWindowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isCompactWindow, setIsCompactWindow] = useState(false);
  const [compactPos, setCompactPos] = useState<{ x: number; y: number } | null>(null);
  const [windowSize, setWindowSize] = useState<{ width: number; height: number }>({
    width: 740,
    height: 560,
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
  const windowRef = useRef<HTMLDivElement>(null);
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

  const [isMobileScreen, setIsMobileScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [mobileViewport, setMobileViewport] = useState<{ top: number; height: number; isKeyboardOpen: boolean } | null>(null);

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
  }, [isOpen, isWindowClosing, isCompactWindow, editorMode]);

  // Lock background page scroll on mobile while Quick Note sheet is open
  useEffect(() => {
    if (!isMobileScreen || !isOpen) return;
    return acquireBodyScrollLock();
  }, [isMobileScreen, isOpen]);


  // Track iOS/Android VisualViewport when soft keyboard opens so formatting toolbar never collides with iOS status bar
  useEffect(() => {
    if (!isMobileScreen || !isOpen || typeof window === 'undefined' || !window.visualViewport) {
      setMobileViewport(null);
      return;
    }
    const vv = window.visualViewport;
    let rafId: number | null = null;
    const syncViewport = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const top = Math.max(0, Math.round(vv.offsetTop));
        const height = Math.max(240, Math.round(vv.height));
        const isKeyboardOpen = window.innerHeight - vv.height > 120;
        setMobileViewport((prev) =>
          prev && prev.top === top && prev.height === height && prev.isKeyboardOpen === isKeyboardOpen
            ? prev
            : { top, height, isKeyboardOpen }
        );
      });
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport, { passive: true });
    vv.addEventListener('scroll', syncViewport, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [isMobileScreen, isOpen]);

  // Auto-close Writing Tools menu when clicking outside
  useEffect(() => {
    if (!showCompactAiMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (compactAiMenuRef.current && !compactAiMenuRef.current.contains(e.target as Node)) {
        setShowCompactAiMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showCompactAiMenu]);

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

  // Image & Screenshot states
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dropOverlayPresence = useAnimatedPresence(isDraggingFile, motionTokens.duration.exit);
  const [lightboxImage, setLightboxImage] = useState<NoteImageAttachment | null>(null);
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

  useEffect(() => {
    if (isEditingImage && !hasOpenedImageEditor) {
      setHasOpenedImageEditor(true);
    }
  }, [isEditingImage, hasOpenedImageEditor]);

  // Preload ImageEditorModal chunk & pre-warm Offline OCR worker as soon as Lightbox opens
  useEffect(() => {
    if (!lightboxImage) return;
    void preloadImageEditorModal();
    if (!hasActiveGeminiVisionKey()) {
      warmupLiveTextWorker();
    }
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
  const [ocrInspectorTab, setOcrInspectorTab] = useState<'entities' | 'text'>('entities');
  const [ocrTextViewMode, setOcrTextViewMode] = useState<'lines' | 'edit'>('lines');
  const [ocrSearchQuery, setOcrSearchQuery] = useState('');
  const [copiedOcrKey, setCopiedOcrKey] = useState<string | null>(null);
  const copiedOcrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setOcrDraftText(liveTextStatus.fullText || '');
    setOcrSearchQuery('');
    const hasEntities = Boolean(liveTextStatus.smartChips && liveTextStatus.smartChips.length > 0);
    setOcrInspectorTab(hasEntities ? 'entities' : 'text');
  }, [liveTextStatus.fullText, liveTextStatus.smartChips]);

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
  const [snippingSnapshot, setSnippingSnapshot] = useState<string | null>(null);
  const [filePreviewModal, setFilePreviewModal] = useState<{
    fileId?: string;
    url: string;
    name: string;
    ext: string;
    size: string;
  } | null>(null);
  const lastFilePreviewModalRef = useRef<typeof filePreviewModal>(null);
  if (filePreviewModal) {
    lastFilePreviewModalRef.current = filePreviewModal;
  }
  const currentFilePreview = filePreviewModal || lastFilePreviewModalRef.current;
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [previewTextContent, setPreviewTextContent] = useState<string | null>(null);
  const [officePreview, setOfficePreview] = useState<OfficePreviewResult | null>(null);
  const [isSwitchingExcelSheet, setIsSwitchingExcelSheet] = useState(false);
  const excelSheetAbortRef = useRef<AbortController | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [lockConfigMismatch, setLockConfigMismatch] = useState(false);

  // AI Writing Tools states (In-place draft directly in active note)
  const [showWritingToolsMenu, setShowWritingToolsMenu] = useState(false);
  const [writingToolLoading, setWritingToolLoading] = useState(false);
  const [writingToolStatus, setWritingToolStatus] = useState<string | null>(null);
  const [currentWritingAction, setCurrentWritingAction] = useState<WritingToolAction | null>(null);
  const [aiDraft, setAiDraft] = useState<{
    action: WritingToolAction;
    title: string;
    result: string;
    usedGemini: boolean;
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
  const [toolbarCoords, setToolbarCoords] = useState<{
    top: number;
    left: number;
    openMenuUp: boolean;
    maxMenuHeight?: number;
  } | null>(null);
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
  const isNoteLocked = Boolean(activeNote?.isLocked && !unlockedNoteIds.includes(activeNote?.id || ''));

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
    tempContainer.innerHTML = safeHtml;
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

    // Snapshot clean HTML BEFORE applying transient spring entrance classes
    const updated = targetEl.innerHTML;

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
      updateNote(activeNoteIdRef.current, { content: updated });
    }
    return updated;
  }, [updateNote]);

  // ──────── Image & Screenshot & File Handlers ────────
  const handlePickImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeNote) return;

    if (editorMode === 'checklist') {
      toast('Chế độ To-do chỉ quản lý việc cần làm, vui lòng chuyển sang Ghi chú để đính kèm hình ảnh.', { icon: 'ℹ️' });
      return;
    }

    try {
      const newAttachments: NoteImageAttachment[] = [];
      let combinedHtml = '';

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file.type.startsWith('image/')) continue;
        const { dataUrl, size } = await compressImageFile(file);
        const att: NoteImageAttachment = {
          id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
          url: dataUrl,
          name: file.name || `Anh_${(activeNote.images?.length || 0) + newAttachments.length + 1}.jpg`,
          size,
          createdAt: new Date().toISOString(),
        };
        newAttachments.push(att);
        combinedHtml += generateInlineImageHtml(dataUrl, att.name || 'Hình ảnh');
      }

      if (newAttachments.length > 0) {
        const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
        const currentImages = activeNote.images || [];
        const nextImages = [...currentImages, ...newAttachments];

        await updateActiveNote({
          content: updatedHtml,
          images: nextImages,
        });

        // Start zero-wait background OCR immediately on upload
        prefetchImagesLiveText(
          newAttachments.map((a) => ({ id: a.id, url: a.url })),
          { immediate: true }
        );

        playAppleChime();
      }
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi nạp ảnh', { id: 'note-img-process' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Đính kèm tệp tin đa dạng (PDF, Word, Excel, ZIP, Text, v.v.) và đẩy trực tiếp vào văn bản
  const handlePickFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeNote) return;

    if (editorMode === 'checklist') {
      toast('Chế độ To-do chỉ quản lý việc cần làm, vui lòng chuyển sang Ghi chú để đính kèm tệp tin.', { icon: 'ℹ️' });
      return;
    }

    try {
      const newAttachments: NoteImageAttachment[] = [];
      let combinedHtml = '';

      for (let i = 0; i < files.length; i++) {
        const file = files[i];

        if (file.type.startsWith('image/')) {
          const { dataUrl, size } = await compressImageFile(file);
          const newAttachment: NoteImageAttachment = {
            id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
            url: dataUrl,
            name: file.name,
            size,
            createdAt: new Date().toISOString(),
          };
          newAttachments.push(newAttachment);
          combinedHtml += generateInlineImageHtml(dataUrl, file.name);
        } else {
          // File tài liệu: lưu nhị phân trực tiếp vào IndexedDB (không nhúng base64 nặng vào HTML)
          const { id, sizeStr } = await attachmentService.saveAttachment(file, file.name);
          const ext = file.name.split('.').pop()?.toLowerCase() || '';
          combinedHtml += generateFileCardHtml(id, file.name, ext, sizeStr);
        }
      }

      if (combinedHtml) {
        const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
        const currentImages = activeNote.images || [];
        const nextImages = [...currentImages, ...newAttachments];

        await updateActiveNote({
          content: updatedHtml,
          images: nextImages,
        });

        if (newAttachments.length > 0) {
          prefetchImagesLiveText(
            newAttachments.map((a) => ({ id: a.id, url: a.url })),
            { immediate: true }
          );
        }

        playAppleChime();
      }
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi đính kèm tệp tin', { id: 'note-file-process' });
    } finally {
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
    }
  };

  // Launch Snipping Tool with interactive rectangle cropping
  const handleStartSnipping = async () => {
    if (!activeNote) return;
    setIsCapturingScreen(true);
    try {
      const snapshot = await captureScreenSnapshot();
      if (!snapshot) {
        setIsCapturingScreen(false);
        return;
      }
      setSnippingSnapshot(snapshot);
    } catch (err: any) {
      toast.error(err.message || 'Không thể mở công cụ chụp màn hình', { id: 'note-capture' });
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const handleSnippingCropComplete = async (croppedDataUrl: string, name?: string, size?: number) => {
    setSnippingSnapshot(null);
    if (!activeNote || !croppedDataUrl) return;

    try {
      const fileName = name || `Snip_${new Date().toLocaleTimeString('vi-VN').replace(/:/g, '-')}.jpg`;
      const newAttachment: NoteImageAttachment = {
        id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
        url: croppedDataUrl,
        name: fileName,
        size: size || Math.round((croppedDataUrl.length * 3) / 4),
        createdAt: new Date().toISOString(),
      };
      const currentImages = activeNote.images || [];
      const nextImages = [...currentImages, newAttachment];

      // Đẩy ảnh chụp màn hình trực tiếp vào khung soạn thảo văn bản
      const imgHtml = generateInlineImageHtml(croppedDataUrl, fileName);
      const updatedHtml = insertHtmlIntoEditor(imgHtml, { skipSave: true });

      // Note và To-do hoàn toàn tách biệt: không can thiệp checklistContent
      await updateActiveNote({
        content: updatedHtml,
        images: nextImages,
      });

      prefetchImagesLiveText(
        [{ id: newAttachment.id, url: newAttachment.url }],
        { immediate: true }
      );

      playAppleChime();
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu ảnh chụp', { id: 'note-crop-save' });
    }
  };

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

  const handleExecuteWritingTool = async (action: WritingToolAction) => {
    // Cancel any previous in-flight Writing Tools request cleanly
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
    }
    setAiDraft(null);
    setAiDraftCopied(false);
    setShowWritingToolsMenu(false);
    setShowCompactAiMenu(false);
    let isSelection = false;
    let targetText = '';
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current?.contains(sel.anchorNode)) {
      const selectedStr = sel.toString().trim();
      if (selectedStr) {
        targetText = selectedStr;
        isSelection = true;
        savedSelectionRangeRef.current = sel.getRangeAt(0).cloneRange();
        if (canvasRef.current) {
          const range = sel.getRangeAt(0);
          const selRect = range.getBoundingClientRect();
          const canvasRect = canvasRef.current.getBoundingClientRect();
          const lineRects = getStrictSelectionLineRects(range, canvasRect);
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
      }
    }

    if (!targetText) {
      savedSelectionRangeRef.current = null;
      if (editorMode === 'checklist') {
        targetText = localChecklist
          .split('\n')
          .map((l) => l.replace(/^(?:-\s*)?\[([ xX])\]\s*/, '').trim())
          .filter(Boolean)
          .join('\n');
      } else {
        targetText = extractPlainText(localContent);
      }

      // Auto-detect line rects for the whole note when no specific selection is active
      if (canvasRef.current && editorRef.current && targetText.trim()) {
        try {
          const fullRange = document.createRange();
          fullRange.selectNodeContents(editorRef.current);
          const canvasRect = canvasRef.current.getBoundingClientRect();
          const lineRects = getStrictSelectionLineRects(fullRange, canvasRect);
          if (lineRects.length > 0) {
            const minLeft = Math.min(...lineRects.map((r) => r.left));
            const maxRight = Math.max(...lineRects.map((r) => r.left + r.width));
            const minTop = Math.min(...lineRects.map((r) => r.top));
            const maxBottom = Math.max(...lineRects.map((r) => r.top + r.height));
            setSelectionBounds({
              top: minTop,
              bottom: maxBottom,
              left: minLeft,
              right: maxRight,
              width: Math.max(20, maxRight - minLeft),
              height: Math.max(16, maxBottom - minTop),
              lineRects,
            });
          } else {
            setSelectionBounds(null);
          }
        } catch {
          setSelectionBounds(null);
        }
      } else {
        setSelectionBounds(null);
      }
    }
    if (!targetText.trim()) {
      toast.error('Ghi chú chưa có nội dung để AI xử lý!');
      return;
    }

    const controller = new AbortController();
    writingToolAbortControllerRef.current = controller;

    setWritingToolLoading(true);
    setWritingToolStatus(null);
    setCurrentWritingAction(action);
    toast.loading('AI Writing Tool đang tạo bản nháp...', { id: 'ai-writing' });
    const handleLocalProgress = (progress: LocalLlmLoadProgress) => {
      const msg =
        progress.progress < 100
          ? `Đang nạp ${progress.modelName} cục bộ (${progress.progress}%)...`
          : `${progress.modelName} cục bộ đang soạn thảo...`;
      setWritingToolStatus(msg);
      toast.loading(msg, { id: 'ai-writing' });
    };
    try {
      const result = await runWritingTool(targetText, action, controller.signal, handleLocalProgress);
      toast.dismiss('ai-writing');
      playAppleChime();
      const title =
        action === 'summarize'
          ? 'Tóm tắt nội dung ghi chú'
          : action === 'keypoints'
          ? 'Rút ra các ý chính'
          : action === 'professional'
          ? 'Viết phong cách chuyên nghiệp'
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
        isSelectionOnly: isSelection,
        originalText: targetText,
      });
      if (result.usedFallbackKey) {
        toast(`Đã tự động chuyển sang khóa dự phòng (${result.usedKeyName || 'Khóa phụ'}) để tiếp tục!`, {
          icon: '🔄',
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
        setWritingToolStatus(null);
        setCurrentWritingAction(null);
      }
    }
  };

  const handleApplyAiDraft = (mode: 'replace' | 'append') => {
    if (!aiDraft) return;

    if (editorMode === 'checklist') {
      if (mode === 'replace') {
        const newChecklist = normalizeChecklistDraft(aiDraft.result);
        setLocalChecklist(newChecklist);
        localChecklistRef.current = newChecklist;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, {
            content: '<p><br></p>',
            checklistContent: newChecklist,
            images: [],
          });
        }
      } else {
        const draftChecklist = normalizeChecklistDraft(aiDraft.result);
        const baseChecklist = localChecklist.trim() && localChecklist.trim() !== '- [ ] '
          ? localChecklist.trim()
          : '';
        const newChecklist = [baseChecklist, draftChecklist]
          .filter(Boolean)
          .join('\n');
        setLocalChecklist(newChecklist);
        localChecklistRef.current = newChecklist;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, {
            content: '<p><br></p>',
            checklistContent: newChecklist,
            images: [],
          });
        }
      }
    } else {
      const editor = editorRef.current;
      if (editor) {
        editor.focus();
        const savedRange = savedSelectionRangeRef.current;

        if (mode === 'replace') {
          if (aiDraft.isSelectionOnly && savedRange && editor.contains(savedRange.commonAncestorContainer)) {
            let startBlock: Node | null = savedRange.startContainer;
            while (startBlock && startBlock.parentNode !== editor) {
              startBlock = startBlock.parentNode;
            }
            let endBlock: Node | null = savedRange.endContainer;
            while (endBlock && endBlock.parentNode !== editor) {
              endBlock = endBlock.parentNode;
            }

            const newBlocks = convertTextToNoteBlocks(aiDraft.result);
            const frag = document.createDocumentFragment();
            for (const b of newBlocks) {
              frag.appendChild(b);
            }

            const selectedText = savedRange.toString().trim();
            const isSingleBlock = Boolean(startBlock && endBlock && startBlock === endBlock);
            const isFullBlockSelected = isSingleBlock && (startBlock?.textContent || '').trim() === selectedText;
            const hasRichMarkdown = /(?:^|\n)\s*(?:[-*•]\s+|\d+[.)]\s+|#{1,3}\s+|(?:[-*•]\s*)?\[[ xX]\])|\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`/.test(aiDraft.result);

            if (isSingleBlock && !isFullBlockSelected && !aiDraft.result.includes('\n') && !hasRichMarkdown) {
              // Partial plain-text selection inside a single paragraph/line -> replace inline cleanly without wiping the whole paragraph
              savedRange.deleteContents();
              const textNode = document.createTextNode(aiDraft.result);
              savedRange.insertNode(textNode);
            } else if (startBlock && endBlock && startBlock.parentNode === editor && endBlock.parentNode === editor) {
              const blocksToRemove: Node[] = [];
              let curr: Node | null = startBlock;
              while (curr) {
                blocksToRemove.push(curr);
                if (curr === endBlock) break;
                curr = curr.nextSibling;
              }
              editor.insertBefore(frag, startBlock);
              for (const b of blocksToRemove) {
                b.parentNode?.removeChild(b);
              }
            } else {
              savedRange.deleteContents();
              savedRange.insertNode(frag);
            }
          } else {
            editor.innerHTML = formatWritingToolResultHtml(aiDraft.result, { forEditor: true }) || '<p><br></p>';
          }
        } else {
          // 'append' mode (Chèn dưới):
          // Preserve multi-line paragraph structure exactly without collapsing lines
          const newBlocks = convertTextToNoteBlocks(aiDraft.result);
          const frag = document.createDocumentFragment();

          // Spacing separator before inserted content if editor already has text
          if (editor.textContent?.trim().length) {
            const sep = document.createElement('p');
            sep.appendChild(document.createElement('br'));
            frag.appendChild(sep);
          }
          for (const b of newBlocks) {
            frag.appendChild(b);
          }

          let targetBlock: HTMLElement | null = null;
          if (savedRange && editor.contains(savedRange.endContainer)) {
            let curr: Node | null = savedRange.endContainer;
            while (curr && curr.parentNode !== editor) {
              curr = curr.parentNode;
            }
            if (curr && curr.parentNode === editor) {
              targetBlock = curr as HTMLElement;
            }
          }

          if (targetBlock && targetBlock.parentNode === editor) {
            targetBlock.after(frag);
          } else {
            editor.appendChild(frag);
          }
        }

        const updated = editor.innerHTML;
        setLocalContent(updated);
        localContentRef.current = updated;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, { content: updated });
        }
      }
    }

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
    savePendingDraft(activeNoteIdRef.current);

    // Drop the previous editor's live DOM immediately; the next mode is hydrated
    // only from its own store fields by the active-note synchronization effect.
    if (editorRef.current) editorRef.current.replaceChildren();
    lastHydratedKeyRef.current = '';
    localContentRef.current = '';

    if (isTargetChecklist) {
      const checklistNotes = notes.filter((n) => n.noteType === 'checklist');
      startTransition(() => {
        setLocalContent('');
        setEditorMode('checklist');
        setTypeFilter('checklist');
        setLocalChecklist('- [ ] ');
        localChecklistRef.current = '- [ ] ';
        if (checklistNotes.length > 0) {
          const targetId = (activeChecklistId && checklistNotes.some((n) => n.id === activeChecklistId))
            ? activeChecklistId
            : checklistNotes[0].id;
          activeNoteIdRef.current = null; // Bắt buộc re-sync toàn bộ state ngăn to-do
          selectNote(targetId);
        }
      });
      if (checklistNotes.length === 0) {
        activeNoteIdRef.current = null;
        await createNote('checklist');
      }
    } else {
      const textNotes = notes.filter((n) => n.noteType !== 'checklist');
      startTransition(() => {
        setLocalContent('');
        setEditorMode('text');
        setTypeFilter('note');
        setLocalChecklist('- [ ] ');
        localChecklistRef.current = '- [ ] ';
        if (textNotes.length > 0) {
          const targetId = (activeTextNoteId && textNotes.some((n) => n.id === activeTextNoteId))
            ? activeTextNoteId
            : textNotes[0].id;
          activeNoteIdRef.current = null; // Bắt buộc re-sync toàn bộ state ngăn ghi chú
          selectNote(targetId);
        }
      });
      if (textNotes.length === 0) {
        activeNoteIdRef.current = null;
        await createNote('note');
      }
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
      const { valid, needsUpgrade } = await verifyNotePassword(clean, activeNote.password);
      if (valid) {
        if (needsUpgrade) {
          const upgradedHash = await hashNotePasswordV2(clean);
          updateActiveNote({ password: upgradedHash });
        }
        // Pre-hydrate content synchronously before unlocking to prevent any blank renders
        const noteContent = activeNote.content || '';
        const html = ensureHtml(noteContent, activeNote.images);
        setLocalContent(html);
        localContentRef.current = html;

        setUnlockedNoteIds((prev) => [...prev, activeNote.id]);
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
    setUnlockedNoteIds((prev) => prev.filter((id) => id !== activeNote.id));
  };

  const handleOpenLockConfig = () => {
    setLockCurrentPassword('');
    setLockNewPassword('');
    setLockConfirmPassword('');
    setLockConfigMismatch(false);
    setShowReminderModal(false);
    setShowFloatingAiMenu(false);
    setShowLockConfigModal(true);
  };

  // Save new 6-digit lock passcode
  const handleSaveLockPassword = async (customPass?: string, customConfirm?: string) => {
    if (!activeNote) return;
    // Security check: cannot change password if note is currently locked without PIN
    if (activeNote.isLocked && !unlockedNoteIds.includes(activeNote.id)) {
      toast.error('Ghi chú đang bị khóa. Bạn phải mở khóa trước khi đổi mã PIN!');
      return;
    }
    const cleanPass = (customPass !== undefined ? customPass : lockNewPassword).replace(/\D/g, '');
    const cleanConfirm = (customConfirm !== undefined ? customConfirm : lockConfirmPassword).replace(/\D/g, '');
    if (cleanPass.length !== 6) {
      toast.error('Mã PIN phải gồm đúng 6 chữ số (0-9)', { id: 'note-lock-err' });
      return;
    }
    if (cleanPass !== cleanConfirm) {
      setLockConfigMismatch(true);
      toast.error('Mã PIN xác nhận không khớp', { id: 'note-lock-err' });
      setTimeout(() => {
        setLockConfirmPassword('');
        setLockConfigMismatch(false);
        const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
        input?.focus();
      }, 500);
      return;
    }
    const hashedPassword = await hashNotePasswordV2(cleanPass);
    updateActiveNote({ isLocked: true, password: hashedPassword });
    setUnlockedNoteIds((prev) => [...prev, activeNote.id]);
    setShowLockConfigModal(false);
    setLockNewPassword('');
    setLockConfirmPassword('');
    setLockConfigMismatch(false);
    playAppleChime();
    toast.success('Đã cài mật khẩu 6 số bảo vệ ghi chú thành công!', { id: 'note-lock-set' });
  };


  const handleEditorSelect = useCallback(() => {
    if (!editorRef.current || !canvasRef.current) return;
    const sel = window.getSelection();
    const isInsideEditor = Boolean(
      sel && sel.rangeCount > 0 && sel.anchorNode && editorRef.current.contains(sel.anchorNode)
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
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }
    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    if (!editorRef.current.contains(anchor) && !editorRef.current.contains(focus)) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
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
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }

    try {
      const range = sel.getRangeAt(0);
      const selRect = range.getBoundingClientRect();
      const canvasRect = canvasRef.current.getBoundingClientRect();

      if (selRect.width > 0 || selRect.height > 0) {
        const lineRects = getStrictSelectionLineRects(range, canvasRect);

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

        const toolbarHeight = 38;
        const toolbarWidth = 366;
        const toolbarHalfWidth = toolbarWidth / 2;
        const verticalGap = 10;
        const viewportPad = 12;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;

        // Compute viewport-fixed coordinates so line 1-2 selections always float ABOVE
        // the selection and never flip down to cover the next lines of text.
        const vpMinTop = canvasRect.top + minTop;
        const vpMaxBottom = canvasRect.top + maxBottom;
        const vpMinLeft = canvasRect.left + minLeft;
        const vpMaxRight = canvasRect.left + maxRight;

        // If the selection scrolled completely out of the visible viewport, hide toolbar
        if (vpMaxBottom < 0 || vpMinTop > viewportH) {
          setToolbarCoords(null);
          return;
        }

        const selectionCenterX = (vpMinLeft + vpMaxRight) / 2;
        const aboveTop = vpMinTop - toolbarHeight - verticalGap;
        const belowTop = vpMaxBottom + verticalGap;
        // Keep toolbar below static formatting bar when selecting the top line inside canvas
        const minTopClearance = Math.max(viewportPad, Math.round(canvasRect.top) + 4);
        const hasRoomAbove = aboveTop >= minTopClearance;
        const hasRoomBelow = belowTop + toolbarHeight <= viewportH - viewportPad;

        let top: number;
        let placedAbove = true;
        if (hasRoomAbove) {
          top = aboveTop;
          placedAbove = true;
        } else if (hasRoomBelow) {
          top = belowTop;
          placedAbove = false;
        } else {
          top = Math.max(viewportPad, Math.min(viewportH - toolbarHeight - viewportPad, aboveTop));
          placedAbove = true;
        }

        // Clamp horizontal position within Quick Note window (when wide enough) and viewport bounds
        const winRect = windowRef.current?.getBoundingClientRect();
        const effectiveHalf = Math.min(toolbarHalfWidth, Math.max(80, viewportW / 2 - viewportPad));
        const minLeftBound = winRect && winRect.width >= effectiveHalf * 2 + 16
          ? Math.max(viewportPad + effectiveHalf, winRect.left + effectiveHalf + 8)
          : viewportPad + effectiveHalf;
        const maxLeftBound = winRect && winRect.width >= effectiveHalf * 2 + 16
          ? Math.min(viewportW - viewportPad - effectiveHalf, winRect.right - effectiveHalf - 8)
          : viewportW - viewportPad - effectiveHalf;
        const left = Math.max(minLeftBound, Math.min(maxLeftBound, selectionCenterX));

        const spaceAbove = top;
        const spaceBelow = viewportH - (top + toolbarHeight);

        // Open color/AI popovers AWAY from the selected text whenever space allows
        const openMenuUp = placedAbove ? spaceAbove >= 60 : spaceAbove > spaceBelow && spaceAbove >= 140;
        const maxMenuHeight = openMenuUp
          ? Math.max(130, Math.min(260, Math.max(130, top - 8)))
          : Math.max(130, Math.min(260, Math.max(130, spaceBelow - 8)));

        setToolbarCoords({ top, left, openMenuUp, maxMenuHeight });
        setSelectionState({ text, start: 0, end: text.length });
        return;
      }
    } catch {}

    setSelectionState(null);
    setToolbarCoords(null);
    setShowFloatingAiMenu(false);
    setShowFloatingColorMenu(false);
    if (!writingToolLoadingRef.current && !aiDraftRef.current) {
      setSelectionBounds(null);
    }
  }, []);

  // Listen to document selectionchange + scroll/resize for real-time viewport tracking
  useEffect(() => {
    if (!isOpen || editorMode !== 'text') return;
    const handleReposition = () => {
      handleEditorSelect();
    };
    document.addEventListener('selectionchange', handleEditorSelect);
    window.addEventListener('scroll', handleReposition, { capture: true, passive: true });
    window.addEventListener('resize', handleReposition, { passive: true });
    return () => {
      document.removeEventListener('selectionchange', handleEditorSelect);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [isOpen, editorMode, handleEditorSelect]);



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
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      updateActiveNote({ content: updatedHtml });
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
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      updateActiveNote({ content: updatedHtml });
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
    const targetEl = editorRef.current;
    if (!targetEl) return;
    const mutated = linkifyEditorDomPreservingSelection(targetEl);
    if (!mutated) return;
    const updatedHtml = targetEl.innerHTML;
    localContentRef.current = updatedHtml;
    setLocalContent(updatedHtml);
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { content: updatedHtml });
      }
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

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current?.contains(sel.anchorNode) && canvasRef.current) {
      const range = sel.getRangeAt(0);
      savedSelectionRangeRef.current = range.cloneRange();
      const selRect = range.getBoundingClientRect();
      const canvasRect = canvasRef.current.getBoundingClientRect();
      const lineRects = getStrictSelectionLineRects(range, canvasRect);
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

    const controller = new AbortController();
    writingToolAbortControllerRef.current = controller;

    setWritingToolLoading(true);
    setWritingToolStatus(null);
    setCurrentWritingAction(action);
    setShowFloatingAiMenu(false);
    toast.loading('AI Writing Tool đang tạo bản nháp...', { id: 'ai-writing' });
    const handleLocalProgress = (progress: LocalLlmLoadProgress) => {
      const msg =
        progress.progress < 100
          ? `Đang nạp ${progress.modelName} cục bộ (${progress.progress}%)...`
          : `${progress.modelName} cục bộ đang soạn thảo...`;
      setWritingToolStatus(msg);
      toast.loading(msg, { id: 'ai-writing' });
    };
    try {
      const result = await runWritingTool(targetText, action, controller.signal, handleLocalProgress);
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
        isSelectionOnly: true,
        originalText: targetText,
      });
      toast.dismiss('ai-writing');
      if (result.usedFallbackKey) {
        toast(`Đã tự động chuyển sang khóa dự phòng (${result.usedKeyName || 'Khóa phụ'}) để tiếp tục!`, {
          icon: '🔄',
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
        setWritingToolStatus(null);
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

  const handleDeleteImage = async (imageId?: string, imageUrl?: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!activeNote) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // 1. Xóa phần tử hình ảnh trong editor DOM bằng selector an toàn
    if (editorRef.current) {
      const imgs = Array.from(editorRef.current.querySelectorAll('img'));
      imgs.forEach((img) => {
        const src = img.getAttribute('src') || '';
        const matches =
          (imageUrl &&
            (src === imageUrl ||
              src.includes(imageUrl.substring(0, 80)) ||
              imageUrl.includes(src.substring(0, 80)))) ||
          (imageId && (img.getAttribute('data-image-id') === imageId || img.id === imageId));
        if (matches) {
          const wrapper = img.closest('.apple-img-wrapper') || img;
          const parentP = wrapper.parentElement;
          wrapper.remove();
          if (parentP && parentP.tagName.toLowerCase() === 'p' && parentP.children.length === 0 && !parentP.textContent?.trim()) {
            parentP.remove();
          }
        }
      });
    }

    const baseContent = editorRef.current ? editorRef.current.innerHTML : (localContentRef.current || activeNote.content || '');
    const updatedHtml = imageUrl ? removeAttachmentFromHtml(baseContent, imageUrl) : baseContent;

    // 2. Lọc triệt để trong mảng activeNote.images
    const currentImages = activeNote.images || [];
    const updatedImages = currentImages.filter((img) => {
      if (imageId && (img.id === imageId || (img.id && imageId.includes(img.id)))) return false;
      if (imageUrl && (img.url === imageUrl || (img.url && (img.url.includes(imageUrl.substring(0, 80)) || imageUrl.includes(img.url.substring(0, 80)))))) return false;
      return true;
    });

    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    if (editorRef.current && editorRef.current.innerHTML !== updatedHtml) {
      editorRef.current.innerHTML = updatedHtml;
    }

    await updateNote(activeNote.id, { images: updatedImages, content: updatedHtml });

    // Đóng ngay lightbox nếu ảnh này đang được mở
    setLightboxImage(null);
    setLightboxZoom(1);

    playPopSound();
  };

  const handleDeleteFileFromPreview = async (fileUrl: string, fileName?: string, fileId?: string) => {
    if (fileId) {
      attachmentService.deleteAttachment(fileId).catch(console.error);
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const noteIdAtDelete = activeNoteIdRef.current;
    const imagesSnapshot = activeNote?.images || [];
    const matchedNodes: HTMLElement[] = [];

    // 1. Tìm đúng phần tử tệp/ảnh trong editor DOM để chạy hiệu ứng tan biến chuẩn Apple
    if (editorRef.current) {
      const elements = Array.from(editorRef.current.querySelectorAll('.apple-file-attachment, .apple-img-wrapper, img'));
      elements.forEach((el) => {
        const isFile = el.classList.contains('apple-file-attachment');
        if (isFile) {
          const fid = el.getAttribute('data-file-id');
          const u = el.getAttribute('data-file-url');
          const n = el.getAttribute('data-file-name');
          const a = el.querySelector('a');
          if (
            (fileId && fid === fileId) ||
            (fileUrl && (u === fileUrl || a?.getAttribute('href') === fileUrl)) ||
            (fileName && (n === fileName || a?.getAttribute('download') === fileName))
          ) {
            matchedNodes.push(el as HTMLElement);
          }
        } else {
          const img = el.tagName.toLowerCase() === 'img' ? (el as HTMLImageElement) : el.querySelector('img');
          const src = img?.getAttribute('src') || '';
          const alt = img?.getAttribute('alt') || '';
          if ((fileUrl && src === fileUrl) || (fileName && alt === fileName)) {
            const targetContainer = (el.closest('.apple-img-wrapper') || el) as HTMLElement;
            if (!matchedNodes.includes(targetContainer)) {
              matchedNodes.push(targetContainer);
            }
          }
        }
      });
    }

    const finalizeDelete = async () => {
      matchedNodes.forEach((node) => {
        if (!node.isConnected) return;
        const parent = node.parentElement;
        node.remove();
        if (parent && parent.tagName.toLowerCase() === 'p' && parent.children.length === 0 && !parent.textContent?.trim()) {
          parent.remove();
        }
      });

      // 2. Dọn dẹp an toàn qua DOMParser (tuyệt đối không dùng regex làm hỏng thẻ lân cận)
      const baseContent = editorRef.current ? editorRef.current.innerHTML : (localContentRef.current || activeNote?.content || '');
      const updatedHtml = removeAttachmentFromHtml(baseContent, fileUrl, fileName);

      // 3. Nếu là hình ảnh, gỡ bỏ khỏi activeNote.images
      const updatedImages = imagesSnapshot.filter(
        (img) => (fileUrl ? img.url !== fileUrl : true) && (fileName ? img.name !== fileName : true)
      );

      setLocalContent(updatedHtml);
      localContentRef.current = updatedHtml;
      if (editorRef.current && editorRef.current.innerHTML !== updatedHtml) {
        editorRef.current.innerHTML = updatedHtml;
      }

      if (noteIdAtDelete && activeNoteIdRef.current === noteIdAtDelete) {
        await updateNote(noteIdAtDelete, {
          content: updatedHtml,
          images: updatedImages,
        });
      }
    };

    setFilePreviewModal(null);
    setIsPreviewFullscreen(false);
    playPopSound();

    if (matchedNodes.length > 0) {
      matchedNodes.forEach((node) => {
        node.classList.add(
          node.classList.contains('apple-file-attachment') ? 'apple-file-vanishing' : 'apple-img-vanishing'
        );
      });
      window.setTimeout(() => {
        void finalizeDelete();
      }, 235);
    } else {
      await finalizeDelete();
    }
  };

  const handleCopyImage = async (img: NoteImageAttachment) => {
    const ok = await copyImageToClipboard(img.url);
    if (ok) {
      toast.success('Đã sao chép ảnh vào bộ nhớ tạm!', { id: 'note-img-copy' });
    } else {
      toast.error('Trình duyệt chưa hỗ trợ sao chép ảnh trực tiếp, bạn hãy tải ảnh về máy!', { id: 'note-img-copy' });
    }
  };

  const handleSaveEditedImage = async (editedDataUrl: string, name: string, size: number) => {
    if (!activeNote) return;
    const currentActiveImg = lightboxImage || lastLightboxImageRef.current;
    if (!currentActiveImg) return;

    const oldUrl = currentActiveImg.url;
    const oldId = currentActiveImg.id;

    // 1. Luôn dùng Base64 dataUrl làm URL chính để vĩnh viễn không bị vỡ ảnh khi F5 hoặc mở lại session mới
    const updatedUrl = editedDataUrl;

    // Lưu backup vào IndexedDB attachment store trong nền (không ghi đè URL bằng blob URL tạm thời)
    try {
      const res = await fetch(editedDataUrl);
      const blob = await res.blob();
      await attachmentService.saveAttachment(blob, name);
    } catch (err) {
      console.warn('Backup attachment save error:', err);
    }

    // 2. Update activeNote.images list
    const updatedImages = (activeNote.images || []).map((img) => {
      if (img.id === oldId || img.url === oldUrl) {
        return {
          ...img,
          url: updatedUrl,
          name,
          size,
        };
      }
      return img;
    });

    // 3. Update editor DOM / HTML content
    const currentHtml = editorRef.current ? editorRef.current.innerHTML : (localContentRef.current || activeNote.content || '');
    let updatedHtml = currentHtml;

    if (oldUrl && updatedHtml.includes(oldUrl)) {
      updatedHtml = updatedHtml.split(oldUrl).join(updatedUrl);
    } else {
      // DOM-based replacement if exact string split failed
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(currentHtml, 'text/html');
        const imgs = Array.from(doc.querySelectorAll('img'));
        let matched = false;
        for (const img of imgs) {
          const src = img.getAttribute('src') || '';
          if (src === oldUrl || src.startsWith('blob:') || !src) {
            img.setAttribute('src', updatedUrl);
            matched = true;
            break;
          }
        }
        if (matched) {
          updatedHtml = doc.body.innerHTML;
        }
      } catch {}
    }

    if (editorRef.current && editorRef.current.innerHTML !== updatedHtml) {
      editorRef.current.innerHTML = updatedHtml;
    }
    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;

    // 4. Update note in store
    await updateNote(activeNote.id, { images: updatedImages, content: updatedHtml });

    // 5. Update active lightbox image so user sees the newly edited image right away
    setLightboxImage({
      id: oldId,
      url: updatedUrl,
      name,
      size,
      createdAt: new Date().toISOString(),
    });

    playPopSound();
    toast.success('Đã lưu ảnh đã chỉnh sửa vào ghi chú!');
  };

  // ─── Live Text (Auto on-image selectable OCR in Lightbox) ─────────────────
  useEffect(() => {
    setLiveTextEnabled(true);
    setLiveTextHighlightAll(false);
    setLiveTextRetryToken(0);
    setLiveTextCopied(false);
    if (!lightboxImage) {
      setLiveTextStatus({ state: 'idle', fullText: '', lineCount: 0 });
      return;
    }
    const cached = getCachedLiveTextSync(lightboxImage.id, lightboxImage.url);
    if (cached) {
      setLiveTextStatus(
        cached.lines.length > 0
          ? { state: 'ready', fullText: cached.fullText, lineCount: cached.lines.length }
          : { state: 'empty', fullText: '', lineCount: 0 }
      );
    }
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
      if (!isOpen || !activeNote) return;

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
            icon: 'ℹ️',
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
        e.preventDefault();
        try {
          const newAttachments: NoteImageAttachment[] = [];
          let combinedHtml = '';
          for (const f of imageFiles) {
            const { dataUrl, size } = await compressImageFile(f);
            newAttachments.push({
              id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
              url: dataUrl,
              name: f.name || `Anh_dan_${new Date().toLocaleTimeString('vi-VN').replace(/:/g, '-')}.jpg`,
              size,
              createdAt: new Date().toISOString(),
            });
            combinedHtml += generateInlineImageHtml(dataUrl, f.name || 'Hình ảnh dán');
          }
          const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
          const currentImages = activeNote.images || [];
          const nextImages = [...currentImages, ...newAttachments];
          await updateActiveNote({
            content: updatedHtml,
            images: nextImages,
          });
          prefetchImagesLiveText(
            newAttachments.map((a) => ({ id: a.id, url: a.url })),
            { immediate: true }
          );
          playAppleChime();
        } catch (err: any) {
          toast.error(err.message || 'Lỗi khi dán hình ảnh', { id: 'note-img-paste' });
        }
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [isOpen, activeNote, editorMode, updateActiveNote, insertHtmlIntoEditor, localChecklist, updateNote]);

  // Load and parse in-app file preview when filePreviewModal changes
  useEffect(() => {
    excelSheetAbortRef.current?.abort();
    excelSheetAbortRef.current = null;
    if (!filePreviewModal) {
      setPreviewTextContent(null);
      setOfficePreview(null);
      setIsSwitchingExcelSheet(false);
      setIsPreviewLoading(false);
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
        setPreviewBlobUrl(null);
      }
      return;
    }

    const ext = filePreviewModal.ext.toLowerCase();
    setIsPreviewLoading(true);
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
          const buf = await blob.arrayBuffer();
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
        URL.revokeObjectURL(localBlobUrl);
      }
    };
  }, [filePreviewModal]);

  // Active note images computed strictly from actual note content
  const noteImages: NoteImageAttachment[] = useMemo(() => {
    if (!activeNote) return [];

    const html = localContentRef.current || activeNote.content || '';
    if (!html || !html.includes('<img')) return [];

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const imgEls = Array.from(doc.querySelectorAll('img'));

    if (imgEls.length === 0) return [];

    const storedImages = activeNote.images || [];

    return imgEls
      .map((img, index) => {
        const src = img.getAttribute('src') || '';
        const alt = img.getAttribute('alt') || `Hình ảnh ${index + 1}`;
        const matched = storedImages.find(
          (si) => si.url && (si.url === src || src.includes(si.url.substring(0, 80)) || si.url.includes(src.substring(0, 80)))
        );
        return {
          id: matched?.id || `img_${index}_${src.slice(-12)}`,
          url: src,
          name: matched?.name || alt,
          size: matched?.size,
          createdAt: matched?.createdAt || activeNote.updatedAt,
        };
      })
      .filter((img) => Boolean(img.url));
  }, [activeNote?.content, activeNote?.images, localContent]);

  // Hydrate IndexedDB Live Text cache immediately (<2ms), but defer heavy canvas OCR prefetch
  // until after the To-do <-> Ghi chú transition settles (650ms) so mode switching stays locked at 120 FPS.
  useEffect(() => {
    if (!isOpen || noteImages.length === 0) return;
    let cancelled = false;
    const imgList = noteImages.map((img) => ({ id: img.id, url: img.url }));
    let prefetchTimer: number | null = null;
    void hydrateLiveTextMemoryCache(imgList).then(() => {
      if (cancelled) return;
      prefetchTimer = window.setTimeout(() => {
        if (!cancelled) prefetchImagesLiveText(imgList);
      }, 650);
    });
    return () => {
      cancelled = true;
      if (prefetchTimer !== null) window.clearTimeout(prefetchTimer);
    };
  }, [isOpen, activeNote?.id, noteImages]);

  const currentImageIndex = lightboxImage
    ? noteImages.findIndex(
        (img) => (img.id && img.id === lightboxImage.id) || (img.url && img.url === lightboxImage.url)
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
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      // Only flush when an actual unsaved debounced edit exists.
      // Prevents stale localChecklistRef/localContentRef from overwriting external updates (e.g. TodayFocusStrip task completion) before reload.
      if (!hadPendingDebounce) return;
      if (noteId) {
        const current = notes.find((n) => n.id === noteId);
        if (!current) return;
        const newTitle = localTitleRef.current;

        if (current.noteType === 'checklist') {
          const newChecklist = localChecklistRef.current;
          if (current.title !== newTitle || (current as any).checklistContent !== newChecklist) {
            updateNote(noteId, {
              title: newTitle,
              checklistContent: newChecklist,
              content: '<p><br></p>',
              images: [],
            });
          }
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

          // Only trigger update if content or title actually changed
          if (current.title !== newTitle || current.content !== newContent) {
            updateNote(noteId, {
              title: newTitle,
              content: newContent,
              checklistContent: '',
            });
          }
        }
      }
    },
    [notes, updateNote]
  );
  const savePendingDraftRef = useRef(savePendingDraft);
  savePendingDraftRef.current = savePendingDraft;

  const handleCreateNewNote = async (type: 'note' | 'checklist' = 'note') => {
    savePendingDraft(activeNoteIdRef.current);
    // Auto-sync filter & editorMode so new note is immediately visible and opened
    if (type === 'note') {
      setTypeFilter('note');
      setEditorMode('text');
    } else if (type === 'checklist') {
      setTypeFilter('checklist');
      setEditorMode('checklist');
    }
    await createNote(type);
  };

  const handleSelectNote = (id: string) => {
    if (id === activeNote?.id) return;
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    savePendingDraft(activeNoteIdRef.current);
    setUnlockedNoteIds([]); // Relock tất cả khi chuyển sang note khác
    selectNote(id);
    if (isMobileScreen) {
      setShowSidebar(false);
    }
  };

  const handleCloseNote = useCallback(() => {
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
      setUnlockedNoteIds([]); // Relock tất cả ghi chú khi đóng cửa sổ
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
      setUnlockedNoteIds([]);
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

      // If any modal/popover/preview/editor/snipping is currently open, let their own handlers dismiss them first
      if (isEditingImage || snippingSnapshot) {
        return;
      }

      if (
        lightboxImage ||
        filePreviewModal ||
        showReminderModal ||
        todoReminderTarget ||
        showLockConfigModal ||
        showWritingToolsMenu ||
        showCompactAiMenu ||
        showFloatingAiMenu ||
        showSmtpConfig
      ) {
        if (showFloatingAiMenu) setShowFloatingAiMenu(false);
        if (showCompactAiMenu) setShowCompactAiMenu(false);
        if (showWritingToolsMenu) setShowWritingToolsMenu(false);
        if (showReminderModal) setShowReminderModal(false);
        if (todoReminderTarget) setTodoReminderTarget(null);
        if (showLockConfigModal) setShowLockConfigModal(false);
        if (showSmtpConfig) setShowSmtpConfig(false);
        return;
      }

      e.preventDefault();
      handleCloseNote();
    };

    window.addEventListener('keydown', handleWindowEscape);
    return () => window.removeEventListener('keydown', handleWindowEscape);
  }, [
    isOpen,
    isWindowClosing,
    isEditingImage,
    snippingSnapshot,
    lightboxImage,
    filePreviewModal,
    showReminderModal,
    todoReminderTarget,
    showLockConfigModal,
    showWritingToolsMenu,
    showCompactAiMenu,
    showFloatingAiMenu,
    showSmtpConfig,
    handleCloseNote,
  ]);

  // Sync local draft when active note switches or editorMode switches
  useEffect(() => {
    if (activeNote) {
      const modeMismatch = (activeNote.noteType === 'checklist' && editorMode !== 'checklist') ||
                           (activeNote.noteType !== 'checklist' && editorMode === 'checklist');

      if (activeNoteIdRef.current !== activeNote.id || modeMismatch) {
        if (activeNoteIdRef.current && activeNoteIdRef.current !== activeNote.id) {
          savePendingDraft(activeNoteIdRef.current);
        }
        activeNoteIdRef.current = activeNote.id;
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
          const rawChecklist = (activeNote as any).checklistContent || '';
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
          const html = ensureHtml(initialContent, activeNote.images);
          setLocalContent(html);
          localContentRef.current = html;
          setLocalChecklist('- [ ] ');
          localChecklistRef.current = '- [ ] ';
          if (editorRef.current) {
            const hydrationKey = `${activeNote.id}:${html.length}:${html.slice(0, 48)}:${html.slice(-48)}`;
            if (lastHydratedKeyRef.current !== hydrationKey || editorRef.current.childNodes.length === 0) {
              lastHydratedKeyRef.current = hydrationKey;
              editorRef.current.innerHTML = html;
            }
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
      } else if (activeNote.noteType === 'checklist' && editorMode === 'checklist') {
        // Never overwrite unsaved in-flight typing while a debounce save is pending.
        if (debounceTimerRef.current !== null) return;
        // Sync external updates (e.g. completing a task from TodayFocusStrip) immediately into QuickNoteWindow,
        // while never stripping trailing spaces on an actively focused checklist input.
        const externalChecklist = cleanChecklistText((activeNote as any).checklistContent || '');
        const currentChecklist = localChecklistRef.current;
        if (externalChecklist !== currentChecklist) {
          const isEditingChecklistInput =
            typeof document !== 'undefined' &&
            document.activeElement instanceof HTMLElement &&
            document.activeElement.classList.contains('checklist-item-input');
          const stripTrailingPerLine = (val: string) =>
            val
              .split('\n')
              .map((line) => line.replace(/[ \t]+$/, ''))
              .join('\n');
          if (isEditingChecklistInput && stripTrailingPerLine(externalChecklist) === stripTrailingPerLine(currentChecklist)) {
            return;
          }
          setLocalChecklist(externalChecklist);
          localChecklistRef.current = externalChecklist;
        }
      }
    }
  }, [activeNote, editorMode, savePendingDraft]);

  // Ensure editorRef.current has the content when mounted, switching to text mode, active note changes, OR when unlocked!
  // IMPORTANT: Never overwrite innerHTML while the editor is actively focused, otherwise the cursor jumps to start of note
  // when typing Space after a phone number or deleting digits that unlink a smart entity.
  const lastHydratedKeyRef = useRef<string>('');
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
    if (isOpen && editorMode === 'text' && !isNoteLocked && editorRef.current) {
      if (document.activeElement === editorRef.current) return;
      const source = localContentRef.current || activeNote?.content || '';
      const html = ensureHtml(source, activeNote?.images);
      const hydrationKey = `${activeNote?.id || ''}:${html.length}:${html.slice(0, 48)}:${html.slice(-48)}`;
      if (lastHydratedKeyRef.current !== hydrationKey || editorRef.current.childNodes.length === 0) {
        lastHydratedKeyRef.current = hydrationKey;
        editorRef.current.innerHTML = html;
      }
      syncPlaceholderVisibility(html);
    } else if (editorMode !== 'text' || isNoteLocked) {
      lastHydratedKeyRef.current = '';
    }
  }, [isOpen, editorMode, activeNote?.id, isNoteLocked, activeNote?.images]);

  // Self-Healing Image Error Interceptor: Nếu thẻ img phát sinh lỗi tải (ví dụ blob URL cũ bị revoke),
  // tự động tìm ảnh tương ứng trong activeNote.images (dạng Base64 dataUrl) để khôi phục ngay lập tức
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const handleImgError = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target && target.tagName === 'IMG') {
        const img = target as HTMLImageElement;
        const currentSrc = img.getAttribute('src') || '';
        if (currentSrc.startsWith('blob:') || !currentSrc || img.naturalWidth === 0) {
          const noteImages = activeNote?.images || [];
          const validImg = noteImages.find((item) => item.url && item.url.startsWith('data:image/'));
          if (validImg) {
            img.src = validImg.url;
            img.setAttribute('src', validImg.url);
            if (activeNote) {
              const healedHtml = editor.innerHTML;
              setLocalContent(healedHtml);
              localContentRef.current = healedHtml;
              updateNote(activeNote.id, { content: healedHtml });
            }
          }
        }
      }
    };

    editor.addEventListener('error', handleImgError, true);
    return () => editor.removeEventListener('error', handleImgError, true);
  }, [activeNote, updateNote]);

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

  // Filter notes by search, type filter & smart tags, with pinned notes always prioritized on top
  const filteredNotes = useMemo(() => {
    return notes
      .filter((n) => {
        const isChecklist = n.noteType === 'checklist';

        // 2 Ngăn độc lập: Ngăn Ghi chú chỉ hiển thị note văn bản, Ngăn To-do chỉ hiển thị việc cần làm
        if (editorMode === 'checklist' && !isChecklist) return false;
        if (editorMode === 'text' && isChecklist) return false;

        if (typeFilter === 'note' && isChecklist) return false;
        if (typeFilter === 'checklist' && !isChecklist) return false;

        if (!searchTerm.trim()) return true;
        const q = searchTerm.toLowerCase();
        return (
          (n.title || '').toLowerCase().includes(q) ||
          (n.content || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPinned = Boolean(a.pinned);
        const bPinned = Boolean(b.pinned);
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
  }, [notes, typeFilter, searchTerm]);

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setLocalTitle(val);
    localTitleRef.current = val;

    if (titleDebounceTimerRef.current) clearTimeout(titleDebounceTimerRef.current);
    titleDebounceTimerRef.current = setTimeout(() => {
      titleDebounceTimerRef.current = null;
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { title: val });
      }
    }, 250);
  };

  const handleEditorInput = (e: React.FormEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const html = target.innerHTML;

    // Safety guard: If target.innerHTML is suddenly empty, but localContentRef had existing content (>20 chars),
    // and this is not an intentional user deletion, do NOT wipe!
    if ((!html || html === '<p><br></p>' || html === '<br>') && localContentRef.current && localContentRef.current.length > 20) {
      const nativeEvent = e.nativeEvent as InputEvent;
      const isDeleting = nativeEvent?.inputType?.startsWith('delete');
      if (!isDeleting) {
        target.innerHTML = localContentRef.current;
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
    if (charCountSpanRef.current) {
      charCountSpanRef.current.textContent = String(plainText.length);
    }
    syncPlaceholderVisibility(nextHtml);

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setLocalContent(nextHtml);
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { content: nextHtml });
      }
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
            debounceTimerRef.current = setTimeout(() => {
              if (activeNoteIdRef.current) updateNote(activeNoteIdRef.current, { content: updated });
            }, 300);
          } catch {}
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
            template.innerHTML = formattedHtml;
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
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          setLocalContent(nextHtml);
          if (activeNoteIdRef.current) {
            updateNote(activeNoteIdRef.current, { content: nextHtml });
          }
        }, 300);

        if (/@|\.|:\/\/|\d{4,}/.test(text)) {
          window.setTimeout(() => syncSmartEntitiesInEditor(), 0);
        }

        toast(
          (t) => (
            <span className="flex items-center gap-2 text-[13px] font-medium">
              <span>Đã tự động định dạng Markdown</span>
              <button
                type="button"
                onClick={() => {
                  if (editorRef.current) {
                    editorRef.current.innerHTML = prePasteHtml;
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
                className="px-2 py-0.5 rounded-md bg-black/8 dark:bg-white/15 hover:bg-black/14 dark:hover:bg-white/25 text-[#0071e3] dark:text-[#2997ff] font-semibold transition-colors cursor-pointer"
              >
                Hoàn tác
              </button>
            </span>
          ),
          { id: 'note-md-autoformat', duration: 5000 }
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
        handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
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
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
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
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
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
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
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
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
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
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
        }
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        document.execCommand('italic', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
        }
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        document.execCommand('underline', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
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

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    // 1. Nhấp vào nút Xóa tệp đính kèm (✕) - hiệu ứng tan biến GPU-only chuẩn Apple
    const fileDeleteBtn = target.closest('.apple-file-delete-btn');
    if (fileDeleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const badge = fileDeleteBtn.closest('.apple-file-attachment') as HTMLElement | null;
      if (badge) {
        if (badge.classList.contains('apple-file-vanishing')) return;
        const fileId = badge.getAttribute('data-file-id');
        const noteIdAtClick = activeNoteIdRef.current;

        const finalizeFileDelete = () => {
          if (fileId) {
            attachmentService.deleteAttachment(fileId).catch(console.error);
          }
          if (badge.isConnected) {
            const parentP = badge.parentElement;
            badge.remove();
            if (parentP && parentP.tagName.toLowerCase() === 'p' && parentP.children.length === 0 && !parentP.textContent?.trim()) {
              parentP.remove();
            }
          }
          const updated = editorRef.current?.innerHTML || '';
          setLocalContent(updated);
          localContentRef.current = updated;
          if (noteIdAtClick && activeNoteIdRef.current === noteIdAtClick) {
            updateNote(noteIdAtClick, { content: updated });
          }
        };

        playPopSound();
        badge.classList.add('apple-file-vanishing');
        window.setTimeout(finalizeFileDelete, 235);
      }
      return;
    }

    // 1b. Nhấp vào nút Tải xuống tệp đính kèm
    const fileDownloadBtn = target.closest('.apple-file-download-btn');
    if (fileDownloadBtn) {
      const badge = fileDownloadBtn.closest('.apple-file-attachment') as HTMLElement | null;
      if (badge) {
        const fileId = badge.getAttribute('data-file-id');
        const fileName = badge.getAttribute('data-file-name') || 'tep_tin';
        if (fileId) {
          e.preventDefault();
          e.stopPropagation();
          attachmentService.downloadAttachment(fileId, fileName);
          return;
        }
      }
    }

    // 2. Nhấp vào nút Xóa nhanh hình ảnh trực tiếp - hiệu ứng tan biến GPU-only mượt mà
    const imgDeleteBtn = target.closest('.apple-img-delete-btn');
    if (imgDeleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const wrapper = imgDeleteBtn.closest('.apple-img-wrapper') || imgDeleteBtn.parentElement;
      if (wrapper?.classList.contains('apple-img-vanishing')) return;

      const imgEl = wrapper?.querySelector('img');
      const imgSrc = imgEl?.getAttribute('src') || '';
      const noteIdAtClick = activeNoteIdRef.current;
      const imagesSnapshot = activeNote?.images || [];

      const finalizeDelete = () => {
        if (wrapper && wrapper.isConnected) {
          const parentP = wrapper.parentElement;
          wrapper.remove();
          if (parentP && parentP.tagName.toLowerCase() === 'p' && parentP.children.length === 0 && !parentP.textContent?.trim()) {
            parentP.remove();
          }
        }
        const updatedHtml = editorRef.current?.innerHTML || '';
        setLocalContent(updatedHtml);
        localContentRef.current = updatedHtml;

        const updatedImages = imgSrc ? imagesSnapshot.filter((img) => img.url !== imgSrc) : imagesSnapshot;
        if (noteIdAtClick && activeNoteIdRef.current === noteIdAtClick) {
          updateNote(noteIdAtClick, { content: updatedHtml, images: updatedImages });
        }
      };

      playPopSound();
      if (wrapper) {
        wrapper.classList.add('apple-img-vanishing');
        window.setTimeout(finalizeDelete, 250);
      } else {
        finalizeDelete();
      }
      return;
    }

    // 3. Nhấp vào nút Phóng to ảnh (🔍) trên thanh tác vụ ảnh
    const imgZoomBtn = target.closest('.apple-img-zoom-btn');
    if (imgZoomBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrapper = imgZoomBtn.closest('.apple-img-wrapper') || imgZoomBtn.parentElement;
      const imgEl = wrapper?.querySelector('img');
      const src = imgEl?.getAttribute('src') || '';
      const alt = imgEl?.getAttribute('alt') || 'Ảnh chi tiết';
      if (src) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        const matched = activeNote?.images?.find((img) => img.url === src);
        setLightboxImage({
          id: matched?.id || ('img_zoom_' + Date.now()),
          url: src,
          name: matched?.name || alt,
          size: matched?.size,
          createdAt: matched?.createdAt || new Date().toISOString(),
        });
        handleResetLightboxZoom();
        playPopSound();
      }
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
        const fileId = targetBadge.getAttribute('data-file-id');
        const url = targetBadge.getAttribute('data-file-url') || targetBadge.querySelector('a')?.getAttribute('href') || '';
        const name = targetBadge.getAttribute('data-file-name') || targetBadge.querySelector('a')?.getAttribute('download') || 'Tệp đính kèm';
        const ext = targetBadge.getAttribute('data-file-ext') || name.split('.').pop()?.toLowerCase() || '';
        const size = targetBadge.getAttribute('data-file-size') || '';

        if (fileId) {
          attachmentService.getAttachment(fileId).then((att) => {
            if (att) {
              setFilePreviewModal({ fileId, url: att.url, name, ext, size: att.sizeStr || size });
              playPopSound();
            } else {
              toast.error('Không tìm thấy tệp đính kèm trong bộ nhớ');
            }
          });
          return;
        }

        if (url) {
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
      const src = imgEl.getAttribute('src') || '';
      const alt = imgEl.getAttribute('alt') || 'Ảnh chi tiết';
      if (src) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        const matched = activeNote?.images?.find((img) => img.url === src);
        setLightboxImage({
          id: matched?.id || ('img_zoom_' + Date.now()),
          url: src,
          name: matched?.name || alt,
          size: matched?.size,
          createdAt: matched?.createdAt || new Date().toISOString(),
        });
        handleResetLightboxZoom();
        playPopSound();
      }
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
  const deferredLocalContent = useDeferredValue(localContent);
  const detectedNoteEntities = useMemo(() => {
    const rawSource =
      editorMode === 'checklist'
        ? localChecklist || ''
        : extractPlainText(deferredLocalContent || '');
    return extractNoteActionEntities(rawSource);
  }, [editorMode, localChecklist, deferredLocalContent]);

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
      el.removeEventListener('wheel', handleStripWheel);
      ro?.disconnect();
    };
  }, [detectedNoteEntities.length, isCompactWindow, updateEntitiesStripOverflow]);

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
        } as any);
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
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        const targetNoteId = activeNote?.id || activeNoteIdRef.current;
        if (targetNoteId) {
          void updateNote(targetNoteId, { checklistContent: newContent, taskReminders: updatedReminders } as any);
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
      void updateNote(targetNoteId, { checklistContent: newContent, taskReminders: filteredReminders } as any);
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

    if (contentChanged) {
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { checklistContent: newContent } as any);
      }
    }

    // Reuse an existing empty row so Enter and the add button never create duplicate blanks.
    setTimeout(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>('.checklist-item-input');
      const targetInputIndex = lines
        .slice(0, focusLineIndex)
        .filter((line) => /^(?:-\s*)?\[([ xX])\]/.test(line)).length;
      inputs[targetInputIndex]?.focus();
    }, 50);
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
      updateNote(activeNoteIdRef.current, { checklistContent: newContent } as any);
    }
  };

  // 1-Click copy whole note
  const handleCopyNote = async () => {
    if (!activeNote) return;
    const title = localTitle.trim() || activeNote?.title || 'Ghi chú';
    const plain = extractPlainText(localContent);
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
        editorRef.current.innerHTML = nextHtml;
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
      const created = await createNote(tplType, initialPayload);
      setEditorMode(tplType === 'checklist' ? 'checklist' : 'text');
      setLocalTitle(template.title);
      localTitleRef.current = template.title;
      if (tplType === 'checklist') {
        setLocalChecklist(initialPayload);
        localChecklistRef.current = initialPayload;
        updateNote(created.id, {
          title: template.title,
          checklistContent: initialPayload,
        });
      } else {
        setLocalContent(initialPayload);
        localContentRef.current = initialPayload;
        if (editorRef.current) {
          editorRef.current.innerHTML = initialPayload;
        }
        updateNote(created.id, {
          title: template.title,
          content: initialPayload,
        });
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
      editorRef.current.innerHTML = safeTemplateHtml;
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

  // Insert OCR extracted text into active Note or To-do
  const handleInsertOcrIntoActiveNote = () => {
    if (!activeNote) return;
    const textToInsert = (ocrDraftText || liveTextStatus.fullText || '').trim();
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
        editorRef.current.innerHTML = nextHtml;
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
        toast.success(`🎉 Đã gửi thành công email thử nghiệm tới ${dest}!`);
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
        toast.success('✅ Đã kết nối máy chủ gửi email thành công!');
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
        toast('Hãy cấp quyền thông báo trên trình duyệt để nhận chuông nhắc', { icon: '🔔' });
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
    : Math.max(windowSize.height, 580);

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
            "fixed inset-0 bg-black/40 z-quick-note-backdrop will-change-[opacity] [transform:translateZ(0)]",
            isExiting ? "liquid-backdrop-exit" : "liquid-backdrop-enter"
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
          "fixed z-quick-note bg-white dark:bg-[#1c1c1e] flex flex-col overflow-hidden font-sans select-none [transform:translateZ(0)] will-change-[transform,opacity]",
          isMobileScreen
            ? cn(
                "rounded-none border-0 max-w-none max-h-[100dvh] shadow-none pt-[env(safe-area-inset-top,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]",
                mobileViewport?.isKeyboardOpen ? "pb-0" : "pb-[env(safe-area-inset-bottom,0px)]"
              )
            : cn(
                "max-w-[calc(100vw-32px)] max-h-[calc(100dvh-32px)]",
                isCompactWindow
                  ? "rounded-[26px] border border-black/[0.08] dark:border-white/[0.15]"
                  : "rounded-tl-[26px] rounded-tr-none rounded-br-none rounded-bl-none border-t border-l border-r-0 border-b-0 border-black/[0.08] dark:border-white/[0.14]",
                (isDraggingCompact || isResizing || isExiting)
                  ? "shadow-[0_18px_48px_-10px_rgba(0,0,0,0.14),0_4px_14px_-2px_rgba(0,0,0,0.06)] dark:shadow-[0_22px_56px_-10px_rgba(0,0,0,0.62)] transition-none select-none pointer-events-auto"
                  : isCompactWindow
                    ? "shadow-[0_12px_36px_-8px_rgba(0,0,0,0.09),0_2px_10px_-2px_rgba(0,0,0,0.04),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_16px_44px_-8px_rgba(0,0,0,0.52),0_4px_12px_-2px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.12)] transition-[right,bottom,width,height,border-radius] duration-200 ease-spring"
                    : "shadow-[-4px_-4px_24px_rgba(0,0,0,0.05),-1px_-1px_6px_rgba(0,0,0,0.03),inset_1px_1px_0_rgba(255,255,255,0.9)] dark:shadow-[-6px_-6px_32px_rgba(0,0,0,0.36),-1px_-1px_10px_rgba(0,0,0,0.22),inset_1px_1px_0_rgba(255,255,255,0.12)] transition-[right,bottom,width,height,border-radius] duration-200 ease-spring"
              ),
          isExiting
            ? (isMobileScreen ? "apple-bottom-sheet-exit pointer-events-none" : "liquid-droplet-exit pointer-events-none")
            : (isMobileScreen ? "apple-bottom-sheet-enter" : "liquid-droplet-enter")
        )}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return;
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
          if (!activeNote) return;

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
            let combinedHtml = '';

            for (const file of files) {
              if (file.type.startsWith('image/')) {
                const { dataUrl, size } = await compressImageFile(file);
                const newAttachment: NoteImageAttachment = {
                  id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
                  url: dataUrl,
                  name: file.name || `Anh_${(activeNote.images?.length || 0) + newAttachments.length + 1}.jpg`,
                  size,
                  createdAt: new Date().toISOString(),
                };
                newAttachments.push(newAttachment);
                combinedHtml += generateInlineImageHtml(dataUrl, newAttachment.name || 'Hình ảnh');
              } else {
                const { id, sizeStr } = await attachmentService.saveAttachment(file, file.name);
                const ext = file.name.split('.').pop()?.toLowerCase() || '';
                combinedHtml += generateFileCardHtml(id, file.name, ext, sizeStr);
              }
            }

            if (combinedHtml) {
              const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
              const currentImages = activeNote.images || [];
              const nextImages = [...currentImages, ...newAttachments];
              await updateActiveNote({
                content: updatedHtml,
                images: nextImages,
              });
              if (newAttachments.length > 0) {
                prefetchImagesLiveText(
                  newAttachments.map((a) => ({ id: a.id, url: a.url })),
                  { immediate: true }
                );
              }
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
                "absolute inset-0 rounded-[inherit] border-2 transition-colors duration-200",
                editorMode === 'checklist'
                  ? "border-amber-500/70 dark:border-amber-400/75"
                  : "border-[#0071e3]/75 dark:border-[#0a84ff]/80"
              )}
            />

            {/* Elevated Apple Drop Card - isolates copy cleanly from background note content */}
            <div
              className={cn(
                "relative z-10 w-full max-w-[324px] px-7 py-6 rounded-[24px] bg-white dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] flex flex-col items-center text-center",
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


        {/* ───────── Collapsible Notes List Sidebar (Absolute Overlay - không thu nhỏ editor) ───────── */}
        {!isCompactWindow && sidebarPresence.shouldRender && (
          <>
            {/* Subtle Solid-Surface Scrim Dismiss Layer so open sidebar cleanly separates from editor content */}
            <div
              onClick={() => setShowSidebar(false)}
              className={cn(
                "absolute inset-0 z-20 bg-black/[0.16] dark:bg-black/45 transition-opacity duration-200",
                sidebarPresence.isExiting ? "opacity-0 pointer-events-none" : "opacity-100 pointer-events-auto"
              )}
            />
            <div
              aria-hidden={sidebarPresence.isExiting}
              className={cn(
                "absolute top-0 left-0 bottom-0 w-full max-w-[288px] z-30 flex flex-col overflow-hidden bg-[#fbfbfd] dark:bg-[#1c1c1e] shrink-0 border-r border-black/[0.08] dark:border-white/[0.10] shadow-[8px_0_28px_rgba(0,0,0,0.08)] dark:shadow-[10px_0_32px_rgba(0,0,0,0.45)] will-change-[transform] [transform:translateZ(0)]",
                isMobileScreen && "pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)]",
                sidebarPresence.isExiting
                  ? "apple-drawer-exit pointer-events-none"
                  : "apple-drawer-enter pointer-events-auto"
              )}
            >
              {/* Sidebar Header: Authentic macOS Apple Notes translucent header */}
              <div className="px-3.5 pt-3 pb-2.5 border-b border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h4 className="text-[14.5px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-white truncate">
                      {editorMode === 'checklist' ? 'Việc cần làm' : 'Ghi chú'}
                    </h4>
                    <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#86868b] dark:text-[#98989f] tabular-nums shrink-0">
                      {filteredNotes.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCreateNewNote(editorMode === 'checklist' ? 'checklist' : 'note')}
                      className="w-9 h-9 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/10 dark:hover:bg-[#0A84FF]/15 transition-[transform,background-color] duration-150 ease-spring cursor-pointer active:scale-92"
                      title={editorMode === 'checklist' ? 'Tạo danh sách việc mới' : 'Tạo ghi chú mới'}
                      aria-label={editorMode === 'checklist' ? 'Tạo danh sách việc mới' : 'Tạo ghi chú mới'}
                    >
                      <SFSquareAndPencil size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowSidebar(false)}
                      className="w-9 h-9 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center text-[#6e6e73] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/10 active:scale-92 transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer"
                      title="Đóng danh sách"
                      aria-label="Đóng danh sách"
                    >
                      <SFSidebarLeft size={15} />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <SFMagnifyingglass size={13} className="text-[#86868b] dark:text-[#8e8e93] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder={editorMode === 'checklist' ? 'Tìm danh sách việc' : 'Tìm ghi chú'}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full h-9 sm:h-8 pl-8 pr-7 rounded-[9px] text-[16px] sm:text-[12.5px] bg-black/[0.045] dark:bg-white/[0.08] border border-transparent focus:bg-white dark:focus:bg-[#26262c] focus:border-[#0071e3]/50 dark:focus:border-[#2997ff]/50 focus:ring-2 focus:ring-[#0071e3]/15 focus:outline-none text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] transition-[background-color,border-color] duration-150"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      aria-label="Xóa từ khóa tìm kiếm"
                      className="w-4 h-4 rounded-full bg-black/[0.12] dark:bg-white/[0.16] hover:bg-black/[0.18] dark:hover:bg-white/[0.24] text-[#555558] dark:text-[#d1d1d6] flex items-center justify-center absolute right-2 inset-y-0 my-auto cursor-pointer active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring"
                    >
                      <SFXmark size={9} />
                    </button>
                  )}
                </div>
              </div>

            {/* Notes List - Authentic macOS Apple Notes borderless rows */}
            <div className="flex-1 overflow-y-auto overscroll-y-contain touch-pan-y px-2 py-2 space-y-0.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20" style={{ contain: 'layout' }}>
              {filteredNotes.length === 0 ? (
                <div className="py-10 px-4 text-center">
                  <p className="text-[13px] font-medium text-[#555558] dark:text-[#a1a1a6]">
                    {searchTerm.trim()
                      ? 'Không tìm thấy kết quả phù hợp'
                      : editorMode === 'checklist'
                      ? 'Chưa có danh sách việc nào'
                      : 'Chưa có ghi chú nào'}
                  </p>
                  {searchTerm.trim() && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="mt-2 px-3 py-1 rounded-full text-[12px] font-medium text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/10 hover:bg-[#0071e3]/18 transition-colors cursor-pointer"
                    >
                      Xóa bộ lọc
                    </button>
                  )}
                </div>
              ) : filteredNotes.map((note) => {
                const isSelected = note.id === activeNote?.id;
                const isChecklistNote = note.noteType === 'checklist';
                const isLockedAndHidden = note.isLocked && !unlockedNoteIds.includes(note.id);
                const hasNoteReminder = Boolean(note.reminderAt && !note.reminderCompleted);
                const hasTaskReminder = Boolean((note.taskReminders || []).some((tr) => !tr.reminderCompleted));

                // Quick parse checklist stats for snippet & progress bar
                let checklistSnippet = '';
                let checklistTotalCount = 0;
                let checklistDoneCount = 0;
                let checklistPercentVal = 0;
                if (isChecklistNote) {
                  const plain = (note.checklistContent || note.content || '').replace(/<[^>]+>/g, '\n');
                  const lines = plain.split('\n');
                  const checklistTasks = lines
                    .map((line) => line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/))
                    .filter((match): match is RegExpMatchArray => Boolean(match && match[2].trim()));
                  checklistTotalCount = checklistTasks.length;
                  checklistDoneCount = checklistTasks.filter((match) => match[1].toLowerCase() === 'x').length;
                  checklistPercentVal = checklistTotalCount > 0 ? Math.round((checklistDoneCount / checklistTotalCount) * 100) : 0;
                  checklistSnippet = checklistTotalCount > 0
                    ? `${checklistDoneCount}/${checklistTotalCount} việc hoàn thành`
                    : '';
                }

                  return (
                    <div
                      key={note.id}
                      role="button"
                      tabIndex={0}
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => handleSelectNote(note.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectNote(note.id);
                        }
                      }}
                      className={`list-row-perf group relative px-3 py-2.5 rounded-[10px] cursor-pointer transition-[background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA] ${
                        isSelected
                          ? 'bg-[#0071e3]/[0.11] dark:bg-[#0A84FF]/[0.20]'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {/* Content */}
                      <div className="min-w-0">
                        {/* Title row with inline Pin & Hover Actions - zero floating boxes */}
                        <div className="flex items-center justify-between gap-2 mb-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            {note.isLocked && (
                              <span title={isLockedAndHidden ? 'Ghi chú đã khóa mật khẩu' : 'Ghi chú được bảo vệ'}>
                                <SFLock size={11.5} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
                              </span>
                            )}
                            <h5 className={`text-[13px] font-semibold truncate leading-snug tracking-[-0.01em] ${
                              isSelected ? 'text-[#0066cc] dark:text-[#4da6ff]' : 'text-[#1d1d1f] dark:text-white'
                            }`}>
                              {note?.title || (isChecklistNote ? 'Danh sách việc mới' : 'Ghi chú mới')}
                            </h5>
                          </div>

                          {/* Inline right-aligned actions: Pin stays clean & inline, Trash reveals on hover */}
                          <div className="flex items-center gap-0.5 shrink-0">
                            {note.isLocked && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (unlockedNoteIds.includes(note.id)) {
                                    setUnlockedNoteIds((prev) => prev.filter((id) => id !== note.id));
                                  } else {
                                    handleSelectNote(note.id);
                                    setTimeout(() => {
                                      const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                                      input?.focus();
                                    }, 50);
                                  }
                                }}
                                className={`w-5 h-5 rounded-md flex items-center justify-center transition-[opacity,background-color,color] duration-150 cursor-pointer ${
                                  unlockedNoteIds.includes(note.id)
                                    ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/12'
                                    : 'text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/12'
                                }`}
                                title={unlockedNoteIds.includes(note.id) ? 'Đang mở khóa - Nhấp để khóa lại' : 'Đang khóa - Nhấp để nhập mã PIN mở khóa'}
                              >
                                {unlockedNoteIds.includes(note.id) ? <SFLockOpen size={11.5} /> : <SFLock size={11.5} />}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); togglePinNote(note.id); }}
                              aria-label={note.pinned ? 'Bỏ ghim ghi chú' : 'Ghim ghi chú lên đầu'}
                              className={`w-5 h-5 rounded-md flex items-center justify-center transition-[opacity,background-color,color,transform] duration-150 cursor-pointer active:scale-90 ${
                                note.pinned
                                  ? 'text-amber-500 dark:text-amber-400 hover:bg-amber-500/12 opacity-100'
                                  : 'text-[#86868b] hover:text-amber-500 hover:bg-black/[0.06] dark:hover:bg-white/10 opacity-0 group-hover:opacity-100'
                              }`}
                              title={note.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                            >
                              <SFPin size={11.5} className={note.pinned ? 'fill-amber-500' : ''} />
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setNoteToDelete({ id: note.id, title: note.title?.trim() || 'Ghi chú không tên' });
                              }}
                              aria-label="Xóa ghi chú"
                              className="w-5 h-5 rounded-md flex items-center justify-center text-[#86868b] hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-500/10 opacity-0 group-hover:opacity-100 transition-[opacity,background-color,color,transform] duration-150 cursor-pointer active:scale-90"
                              title="Xóa ghi chú"
                            >
                              <SFTrash size={11.5} />
                            </button>
                          </div>
                        </div>

                        {/* Snippet / Progress */}
                        {isLockedAndHidden ? (
                          <p className="text-[12px] text-[#6e6e73] dark:text-[#8e8e93] italic flex items-center gap-1">
                            <SFLock size={11} /> Nội dung đã được khóa
                          </p>
                        ) : isChecklistNote ? (
                          <div className="space-y-1.5">
                            <p className="text-[12px] text-[#555558] dark:text-[#a1a1a6] flex items-center justify-between">
                              <span className="truncate">{checklistSnippet || 'Chưa có việc nào'}</span>
                              {checklistTotalCount > 0 && (
                                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 ml-1.5 shrink-0 tabular-nums">{checklistPercentVal}%</span>
                              )}
                            </p>
                            {checklistTotalCount > 0 && (
                              <div className="w-full h-1.5 bg-black/[0.07] dark:bg-white/10 rounded-full overflow-hidden">
                                <div className="h-full bg-gradient-to-r from-[#0088FF] to-emerald-500 rounded-full transition-[width] duration-220 ease-spring" style={{ width: `${checklistPercentVal}%` }} />
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-[12px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed line-clamp-2">
                            {formatNotePreview(note.content)}
                          </p>
                        )}

                        {/* Footer info: Date & Reminder Badges */}
                        <div className="flex items-center justify-between mt-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[11px] text-[#6e6e73] dark:text-[#8e8e93] font-medium tabular-nums shrink-0">
                              {new Date(note.updatedAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}
                            </span>
                            {note.isLocked && (
                              <span className="text-[10.5px] px-1.5 py-0.5 rounded-md font-medium bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] shrink-0">
                                {isLockedAndHidden ? 'Đã khóa' : 'Bảo vệ'}
                              </span>
                            )}
                            {(hasNoteReminder || hasTaskReminder) && (
                              <span className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-md bg-amber-500/12 dark:bg-amber-400/15 text-amber-700 dark:text-amber-300 font-medium shrink-0" title="Có cài lịch nhắc nhở">
                                <SFClock size={10.5} className="shrink-0" />
                                <span>Nhắc</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
              })}

            </div>
          </div>
          </>
        )}

        {/* ───────── Main Editor Column ───────── */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative">
          {/* Apple Window Title Bar */}
          <div
            onMouseDown={handleCompactHeaderMouseDown}
            className={cn(
              "h-12 px-3 sm:px-4 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between shrink-0 bg-white/50 dark:bg-white/[0.02] select-none",
              isCompactWindow ? (isDraggingCompact ? "cursor-apple-grabbing" : "cursor-apple-grab") : "cursor-default"
            )}
            title={isCompactWindow ? "Kéo thả thanh này để di chuyển ghi chú tự do" : "Tab ghi chú chính cố định ở góc dưới phải"}
          >
            {/* Left Controls: Sidebar toggle + Brand + Compose Capsule */}
            <div className="flex items-center gap-2 sm:gap-2.5">
              {/* Bỏ nút mở sidebar khi ở chế độ cửa sổ (Hình 5) */}
              {!isCompactWindow && (
                <button
                  type="button"
                  onClick={() => setShowSidebar(!showSidebar)}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center hover:scale-105 active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                    showSidebar
                      ? 'bg-[#0088FF]/15 text-[#0088FF] dark:text-[#0091FF]'
                      : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                  title={showSidebar ? 'Ẩn danh sách ghi chú' : 'Hiện danh sách ghi chú'}
                >
                  <SFSidebarLeft size={16} />
                </button>
              )}

              <div className="flex items-center gap-2 font-sans">
                <AppleNotesBadge size={22} />
                <span className="text-[13px] font-bold text-[#1d1d1f] dark:text-white hidden sm:inline">
                  Notes
                </span>
              </div>

              {/* Apple macOS Fluid Mode Switcher Capsule - synced with project-wide useAppleTabSpring */}
              <QuickNoteModeSwitcher
                editorMode={editorMode}
                isCompactWindow={isCompactWindow}
                onSwitchMode={handleSwitchNoteMode}
              />

              {/* Dedicated + Button to create a new note */}
              <button
                type="button"
                onClick={() => handleCreateNewNote(editorMode === 'checklist' ? 'checklist' : 'note')}
                className="w-7 h-7 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-[#0071e3]/15 hover:text-[#0071e3] dark:hover:text-[#2997ff] text-[#76767b] flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-90 ml-0.5 shadow-2xs"
                title="Tạo ghi chú / to-do mới (+)"
              >
                <SFPlus size={14} />
              </button>
            </div>

            {/* Right Window Controls: Thứ tự chuẩn Apple: Khóa -> Phóng to thu nhỏ -> Đóng ngoài cùng (Hình 5) */}
            <div className="flex items-center gap-1.5 shrink-0 pl-2">
              {/* 1. Lock / Password Protection Button */}
              {activeNote && (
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
                        toast('Vui lòng nhập mã PIN 6 số để mở khóa ghi chú', { icon: '🔒', id: 'lock-pin-hint' });
                      }
                    }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center hover:scale-105 active:scale-90 transition-[transform,opacity,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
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
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 hover:scale-105 active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer"
                      title="Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)"
                    >
                      <SFGearshape size={13} />
                    </button>
                  )}
                </div>
              )}

              {/* 1.5. Pin Note to Desktop (Always-on-Top Document Picture-in-Picture, Desktop only) */}
              {activeNote && (
                <button
                  type="button"
                  onClick={() => {
                    if (desktopPinnedNoteId === activeNote.id) {
                      unpinDesktopNote();
                      return;
                    }
                    const wasAlreadyOpen = Boolean(desktopPinnedNoteId);
                    void pinNoteToDesktop(activeNote.id).then((ok) => {
                      if (ok && !wasAlreadyOpen) {
                        toast.success('Đã ghim ghi chú nổi lên màn hình Desktop', {
                          id: 'desktop-pip-pinned',
                        });
                      }
                    });
                  }}
                  className={cn(
                    'hidden sm:flex relative w-7 h-7 rounded-full items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring cursor-pointer active:scale-90',
                    desktopPinnedNoteId === activeNote.id
                      ? 'bg-[#0071e3]/15 dark:bg-[#2997ff]/20 text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/22 dark:hover:bg-[#2997ff]/28'
                      : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  )}
                  title={
                    desktopPinnedNoteId === activeNote.id
                      ? 'Đang ghim trên Desktop (Nhấn để thu về)'
                      : 'Ghim ghi chú nổi lên màn hình Desktop'
                  }
                  aria-label="Ghim ghi chú ra màn hình Desktop"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="2" y="4" width="20" height="16" rx="3" />
                    <rect x="12" y="11" width="7" height="6" rx="1.5" fill="currentColor" fillOpacity="0.24" />
                  </svg>
                  {desktopPinnedNoteId === activeNote.id && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#0071e3] dark:bg-[#2997ff] ring-2 ring-white dark:ring-[#1c1c1e]"
                    />
                  )}
                </button>
              )}

              {/* 2. Apple Window Mode Toggle: Đổi kích thước cửa sổ nằm kế bên nút đóng (Chỉ trên Desktop) */}
              <button
                type="button"
                onClick={handleToggleCompactMode}
                className="hidden sm:flex w-7 h-7 rounded-full items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring cursor-pointer active:scale-90"
                title={isCompactWindow ? 'Mở rộng kích thước cửa sổ ghi chú' : 'Thu gọn kích thước cửa sổ ghi chú'}
                aria-label={isCompactWindow ? 'Mở rộng kích thước cửa sổ' : 'Thu gọn kích thước cửa sổ'}
              >
                {isCompactWindow ? <SFArrowUpLeftAndArrowDownRight size={13.5} /> : <SFArrowDownRightAndArrowUpLeft size={13.5} />}
              </button>

              {/* 3. Close window - nút đóng ngoài cùng bên phải */}
              <CloseButton
                onClick={handleCloseNote}
                size="sm"
                title="Đóng (Esc / Alt + N)"
              />
            </div>
          </div>

          {/* Note Editor Area */}
          {activeNote ? (
            isNoteLocked ? (
              <div
                onClick={() => {
                  const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                  input?.focus();
                }}
                className="flex-1 flex flex-col items-center justify-center p-6 text-center font-sans bg-transparent select-none cursor-text liquid-backdrop-enter will-change-[opacity]"
              >
                <div className={cn(
                  "w-full max-w-[340px] p-6 rounded-[26px] bg-white dark:bg-[#1c1c1e] border border-black/10 dark:border-white/12 shadow-[0_16px_40px_rgba(0,0,0,0.12)] flex flex-col items-center relative apple-modal-enter will-change-[transform,opacity]",
                  unlockShake && "apple-shake"
                )}>
                  <div className="w-14 h-14 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0a84ff]/18 flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] mb-3">
                    <SFLock size={26} />
                  </div>
                  <h3 className="text-[16px] font-bold text-[#1d1d1f] dark:text-white tracking-tight">
                    Ghi chú đã được khóa
                  </h3>
                  <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] mt-1 text-center">
                    Nhập mã PIN 6 số để mở khóa ghi chú này
                  </p>

                  {/* 6 PIN Indicator Circles - Chuẩn Apple, tự nhận phím gõ */}
                  <div className="flex items-center gap-3.5 my-6 relative cursor-pointer">
                    {[0, 1, 2, 3, 4, 5].map((idx) => {
                      const isFilled = idx < unlockPasscode.length;
                      return (
                        <div
                          key={idx}
                          className={cn(
                            "w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-180",
                            isFilled
                              ? unlockError
                                ? "bg-rose-500 shadow-xs scale-110"
                                : "bg-[#0071e3] shadow-xs scale-110"
                              : "border-2 border-black/25 dark:border-white/30 bg-transparent"
                          )}
                        />
                      );
                    })}

                    {/* Hidden input overlays circles so clicks always focus & receive input */}
                    <input
                      id="note-unlock-pin-hidden"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      autoFocus
                      value={unlockPasscode}
                      onChange={(e) => handleUnlockPasscodeChange(e.target.value)}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                    />
                  </div>

                  {unlockError && (
                    <p className="text-[12px] text-rose-500 font-medium animate-in fade-in duration-150">
                      {unlockError}
                    </p>
                  )}
                </div>
              </div>
            ) : (
            <div
              style={getNoteAccentCssVars(activeNote.color) as React.CSSProperties}
              className={cn(
                "flex-1 flex flex-col min-h-0 overflow-hidden apple-note-canvas font-sans transition-colors duration-200",
                COLOR_MAP[activeNote.color || 'amber']?.canvasBg || 'bg-white dark:bg-[#1c1c1e]',
                getNoteBackgroundClassName(activeNote.backgroundStyle),
                isCompactWindow ? "apple-note-canvas-compact pt-3.5 pb-2.5 px-4" : "p-5 sm:p-6"
              )}
            >
              {/* Title input - Apple macOS 27 Title 1 Typography */}
              <div className="mb-1 shrink-0">
                <input
                  type="text"
                  value={localTitle}
                  onChange={handleTitleChange}
                  placeholder={editorMode === 'checklist' ? 'Tiêu đề danh sách to-do...' : 'Tiêu đề ghi chú...'}
                  style={{ border: 'none', outline: 'none', boxShadow: 'none' }}
                  className="w-full macos-title-1 font-bold text-[#1d1d1f] dark:text-[#f5f5f7] bg-transparent !border-0 !border-none !outline-none !shadow-none !ring-0 focus:!ring-0 focus:!outline-none focus:!border-none placeholder:text-[#86868b]/40 tracking-tight p-0 selection:bg-amber-500/20 selection:text-amber-800 dark:selection:text-amber-200"
                />
              </div>

              {/* Note Metadata Row: Timestamp, Auto-save status, Per-Note Reminder Button, Color Tags - ẨN trong compact mode */}
              {!isCompactWindow && (
              <div className="flex items-center justify-between gap-3 text-[11px] text-[#86868b] dark:text-[#76767b] pb-2.5 pt-1 border-b border-black/[0.04] dark:border-white/[0.06] mb-3 shrink-0">
                <div className="flex items-center gap-2 whitespace-nowrap min-w-0">
                  {editorMode === 'checklist' ? (
                    <span className="font-medium text-[#86868b] dark:text-[#a1a1a6] truncate">
                      {checklistTotal > 0
                        ? `${checklistCompleted}/${checklistTotal} việc hoàn thành (${checklistPercent}%)`
                        : 'Chưa có việc nào'}
                    </span>
                  ) : (
                    <span className="font-medium text-[#86868b] dark:text-[#a1a1a6] truncate">
                      {new Date(activeNote.updatedAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • <span ref={charCountSpanRef}>{localCharCount}</span> ký tự
                    </span>
                  )}
                  <span className="text-[#34c759] inline-flex items-center gap-1 font-medium shrink-0">
                    <SFCheckmark size={12} className="text-[#34c759]" /> Đã lưu
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Note-Level Reminder Action: Icon-only Apple liquid glass button */}
                  {activeNote.reminderAt && !activeNote.reminderCompleted ? (
                    <button
                      type="button"
                      onClick={handleOpenReminderModal}
                      className="w-7 h-7 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#0071e3] dark:text-[#2997ff] border-0 transition-[transform,opacity,background-color,border-color,color] cursor-pointer relative group active:scale-90"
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
                      className="w-7 h-7 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white border-0 transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-90"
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
              <div className="flex items-center justify-between gap-1.5 pb-2 mb-2 border-b border-black/[0.06] dark:border-white/10 shrink-0 select-none relative">
                {/* Collapsible Rich-Text Formatting Controls with Liquid Spring Physics */}
                <div
                  className="flex items-center gap-0.5 min-w-0 flex-1 pr-2 overflow-x-auto scrollbar-none py-0.5 [&>button]:shrink-0 opacity-100 translate-x-0 transition-[transform,opacity] duration-300 ease-spring"
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('bold', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.bold
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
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
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.italic
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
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
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.underline
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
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
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.strike
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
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
                      setShowCompactAiMenu(false);
                      setShowTemplatesMenu(false);
                      setShowZaloMenu(false);
                      setShowToolbarColorMenu((prev) => !prev);
                    }}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex flex-col items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      showToolbarColorMenu
                        ? 'bg-black/[0.08] dark:bg-white/[0.15] text-[#1d1d1f] dark:text-white'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title={`Đổi màu chữ (${NOTE_TEXT_COLOR_MAP[activeFormats.textColor].label})`}
                    aria-label="Đổi màu chữ"
                    aria-expanded={showToolbarColorMenu}
                  >
                    <span className="font-semibold text-[12px] leading-none select-none">A</span>
                    <span
                      className="w-3.5 h-[2.5px] rounded-full mt-[1.5px] transition-colors duration-150"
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
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 1
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Tiêu đề lớn H1 (phím tắt: # + Space)"
                  >
                    <span className="font-bold text-[12px] tracking-[-0.02em] leading-none select-none">H1</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h2', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 2
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Tiêu đề mục H2 (phím tắt: ## + Space)"
                  >
                    <span className="font-semibold text-[11.5px] tracking-[-0.02em] leading-none select-none">H2</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h3', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 3
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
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
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.bullet
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Danh sách gạch đầu dòng"
                  >
                    <SFListBullet size={13.5} />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('number', 'toolbar')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.number
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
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
                    className={`absolute left-2 top-full mt-1.5 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.14] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0.5px_rgba(255,255,255,0.9)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.7),inset_0_1px_0.5px_rgba(255,255,255,0.12)] px-2.5 py-2 z-50 select-none ${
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
                            className={`w-[22px] h-[22px] rounded-full flex items-center justify-center transition-transform duration-150 ease-spring hover:scale-115 active:scale-90 cursor-pointer ${
                              isDefault ? 'bg-[#1d1d1f] dark:bg-[#f5f5f7]' : 'shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]'
                            } ${
                              isActive
                                ? 'ring-[2px] ring-[#0071e3] dark:ring-[#4da6ff] ring-offset-[2px] ring-offset-white dark:ring-offset-[#1c1c1e]'
                                : 'ring-1 ring-black/[0.08] dark:ring-white/[0.14]'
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

                {/* Tools Dropdown trigger with outside click listener ref (Writing tools) */}
                <div ref={compactAiMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (writingToolLoading) {
                        toast('Đang có tác vụ AI đang xử lý. Vui lòng đợi hoặc bấm Hủy.', { icon: '⏳', id: 'writing-busy' });
                        return;
                      }
                      setShowCompactAiMenu(!showCompactAiMenu);
                    }}
                    className={`h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[11px] font-semibold transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-95 shadow-2xs ${
                      showCompactAiMenu
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] border border-black/[0.06] dark:border-white/10'
                    }`}
                    title="Công cụ AI soạn thảo & xử lý văn bản"
                  >
                    <SFWandAndSparkles size={11.5} className={showCompactAiMenu ? 'text-white' : 'text-[#0071e3] dark:text-[#2997ff]'} />
                    <span className="hidden sm:inline">Writing Tools</span>
                    <span className="sm:hidden">AI</span>
                    <SFChevronDown size={10} className={`transition-transform duration-150 ${showCompactAiMenu ? 'rotate-180' : ''}`} />
                  </button>

                  {compactAiPresence.shouldRender && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute right-0 top-full mt-1.5 w-60 rounded-2xl bg-white dark:bg-[#1c1c1e] border border-black/10 dark:border-white/15 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_1px_rgba(255,255,255,0.15)] p-1.5 z-50 space-y-0.5 text-left max-h-[min(360px,calc(100dvh-160px))] overflow-y-auto overscroll-y-contain touch-pan-y scrollbar-thin [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full select-none ${
                        compactAiPresence.isExiting
                          ? 'apple-popover-close-tr'
                          : 'apple-popover-tr'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('summarize');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#0071e3]/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center shrink-0">
                          <SFDocument size={12} />
                        </div>
                        <span className="truncate">Tóm tắt nội dung</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('keypoints');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-amber-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                          <SFListBullet size={12} />
                        </div>
                        <span className="truncate">Rút ra ý chính</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('professional');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-purple-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                          <SFBriefcase size={12} />
                        </div>
                        <span className="truncate">Viết chuyên nghiệp</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('concise');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-emerald-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <SFTextQuote size={12} />
                        </div>
                        <span className="truncate">Viết ngắn gọn, súc tích</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('proofread');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-rose-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                          <SFCheckmarkCircle size={12} />
                        </div>
                        <span className="truncate">Sửa chính tả & câu từ</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('expand');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-indigo-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                          <SFSquareAndPencil size={12} />
                        </div>
                        <span className="truncate">Mở rộng & phát triển ý</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('action_items');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-sky-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                          <SFCheckmarkSquare size={12} />
                        </div>
                        <span className="truncate">Liệt kê việc cần làm</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('translate_en');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-blue-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                          <SFGlobe size={12} />
                        </div>
                        <span className="truncate">Dịch sang tiếng Anh</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('translate_vi');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-teal-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                          <SFGlobe size={12} />
                        </div>
                        <span className="truncate">Dịch sang tiếng Việt</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
              )} {/* end !isCompactWindow toolbar strip */}

              {/* ──────────────── CONTENT AREA: TEXT VS INTERACTIVE CHECKLIST ──────────────── */}
              {editorMode === 'checklist' ? (
                <div className="flex-1 flex flex-col min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-0 py-0.5">
                  {/* Apple Reminders macOS 27 / iOS 26 Inset Grouped List */}
                  <div className="rounded-[20px] border border-black/[0.07] dark:border-white/[0.09] bg-white dark:bg-[#1c1c1e] shadow-[0_2px_10px_rgba(0,0,0,0.03),0_1px_2px_rgba(0,0,0,0.02)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.28)] overflow-hidden flex flex-col">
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
                              className="px-2.5 py-1 rounded-full text-[11.5px] font-semibold tracking-[-0.01em] text-[#0071e3] dark:text-[#409cff] hover:bg-[#0071e3]/[0.09] dark:hover:bg-[#0a84ff]/[0.16] active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer"
                            >
                              Xong tất cả
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleAllChecklist(false)}
                              className="px-2.5 py-1 rounded-full text-[11.5px] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer"
                            >
                              Bỏ chọn
                            </button>
                          )}
                        </div>
                        {/* Fluid Apple Progress Track */}
                        <div className="w-full h-[5px] bg-black/[0.06] dark:bg-white/[0.09] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#34c759] dark:bg-[#30d158] transition-[width,background-color] duration-220 ease-spring rounded-full"
                            style={{ width: `${checklistPercent}%` }}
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
                            className={`group flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 min-h-[44px] min-w-0 py-1.5 transition-colors duration-150 relative ${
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
                              className={`w-[21px] h-[21px] rounded-full flex items-center justify-center transition-[transform,opacity,background-color,border-color] duration-200 ease-spring cursor-pointer shrink-0 active:scale-85 my-auto ${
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
                                className={`text-white transition-[transform,opacity] duration-200 ease-spring ${
                                  row.completed ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                                }`}
                              />
                            </button>

                            {/* Inline Editable Task Text Input with Smooth Strikethrough */}
                            <input
                              type="text"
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
                              className={`checklist-item-input flex-1 min-w-0 bg-transparent !border-0 !border-none !outline-none !shadow-none !ring-0 text-[16px] sm:text-[14px] tracking-[-0.01em] leading-snug py-1 transition-colors duration-200 ease-spring placeholder:text-[#8e8e93] dark:placeholder:text-[#636366] ${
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
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium tracking-[-0.01em] tabular-nums active:scale-95 transition-[transform,opacity,background-color,color] duration-150 ease-spring cursor-pointer ${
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
                                  className="w-7 h-7 rounded-full flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 text-[#8e8e93] dark:text-[#8e8e93] hover:text-[#0071e3] dark:hover:text-[#409cff] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-90 transition-[transform,opacity,background-color,color] duration-150 cursor-pointer"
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
                                className="w-7 h-7 rounded-full flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 text-[#8e8e93] dark:text-[#8e8e93] hover:text-[#ff3b30] dark:hover:text-[#ff453a] hover:bg-[#ff3b30]/[0.1] active:scale-90 transition-[transform,opacity,background-color,color] duration-150 cursor-pointer"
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
                        className="group/add relative w-full flex items-center gap-3 px-4 min-h-[44px] py-2 text-[13.5px] font-medium tracking-[-0.01em] text-[#8e8e93] dark:text-[#8e8e93] hover:text-[#0071e3] dark:hover:text-[#409cff] hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:scale-[0.995] transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer text-left"
                      >
                        {checklistRows.length > 0 && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute top-0 left-[49px] right-4 h-px bg-black/[0.06] dark:bg-white/[0.07]"
                          />
                        )}
                        <span className="w-[21px] h-[21px] rounded-full bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.16] group-hover/add:bg-[#0071e3] dark:group-hover/add:bg-[#0a84ff] text-[#0071e3] dark:text-[#409cff] group-hover/add:text-white flex items-center justify-center shrink-0 transition-colors duration-150">
                          <SFPlus size={12} />
                        </span>
                        <span>Thêm mục mới...</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* Seamless Flowing Writing Canvas */
                <div ref={canvasRef} className="flex-1 flex flex-col min-h-0 relative">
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
                    className="absolute top-0 left-0 text-[#86868b]/50 dark:text-[#636366]/60 text-[14.5px] pointer-events-none select-none"
                  >
                    Gõ ghi chú, kế hoạch thu mua, thông tin cần nhớ... (Phím tắt Alt + N)
                  </div>

                  {/* Main ContentEditable Editor */}
                  <div
                    ref={(el) => {
                      (editorRef as any).current = el;
                    }}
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
                      handleEditorSelect();
                      if (activeEntityPopover) setActiveEntityPopover(null);
                    }}
                    onPaste={handleEditorPaste}
                    onBlur={syncSmartEntitiesInEditor}
                    onClick={handleEditorClick}
                    className="flex-1 w-full bg-transparent border-0 outline-none shadow-none ring-0 focus:ring-0 focus:outline-none focus:border-none font-sans text-[14.5px] leading-relaxed text-[#1d1d1f] dark:text-[#f5f5f7] p-0 pr-1 selection:bg-purple-500/25 selection:text-[#1d1d1f] dark:selection:text-white overflow-y-auto overscroll-y-contain touch-pan-y min-h-0 [&_h1]:text-[22px] sm:[&_h1]:text-[24px] [&_h1]:font-bold [&_h1_*]:font-bold [&_h1]:text-[#1d1d1f] dark:[&_h1]:text-white [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:leading-tight [&_h2]:text-[18px] sm:[&_h2]:text-[19px] [&_h2]:font-semibold [&_h2_*]:font-semibold [&_h2]:text-[#1d1d1f] dark:[&_h2]:text-white [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:leading-snug [&_h3]:text-[16px] [&_h3]:font-semibold [&_h3_*]:font-semibold [&_h3]:text-[#1d1d1f] dark:[&_h3]:text-white [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:leading-snug [&_p]:my-1.5 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:list-outside [&_ul]:pl-6 [&_ul]:my-2 [&_ul]:space-y-1 [&_ol]:list-decimal [&_ol]:list-outside [&_ol]:pl-6 [&_ol]:my-2 [&_ol]:space-y-1 [&_li]:pl-0.5 [&_li]:leading-relaxed [&_blockquote]:border-l-[3px] [&_blockquote]:border-[#0071e3]/50 dark:[&_blockquote]:border-[#2997ff]/50 [&_blockquote]:pl-3.5 [&_blockquote]:py-1 [&_blockquote]:my-2.5 [&_blockquote]:text-[#515154] dark:[&_blockquote]:text-[#aeaeb2] [&_blockquote]:italic [&_blockquote]:bg-black/[0.02] dark:[&_blockquote]:bg-white/[0.03] [&_blockquote]:rounded-r-lg [&_code]:font-mono [&_code]:text-[13px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-black/[0.06] dark:[&_code]:bg-white/[0.1] [&_code]:text-[#1d1d1f] dark:[&_code]:text-[#f5f5f7] [&_pre]:my-2.5 [&_pre]:p-3 [&_pre]:rounded-xl [&_pre]:bg-[#f2f2f7] dark:[&_pre]:bg-[#1c1c1e] [&_pre]:border [&_pre]:border-black/[0.06] dark:[&_pre]:border-white/[0.08] [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent dark:[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[12.5px] [&_pre_code]:leading-relaxed [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:my-2.5 [&_table]:text-[13.5px] [&_th]:border [&_th]:border-black/10 dark:[&_th]:border-white/15 [&_th]:bg-black/[0.04] dark:[&_th]:bg-white/[0.06] [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-semibold [&_th]:text-left [&_th]:whitespace-nowrap [&_td]:border [&_td]:border-black/10 dark:[&_td]:border-white/15 [&_td]:px-3 [&_td]:py-1.5 [&_td]:align-top [&_hr]:my-4 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-black/10 dark:[&_hr]:border-white/15 [&_a]:text-[#0071e3] dark:[&_a]:text-[#2997ff] [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:opacity-80 [&_b]:font-bold [&_strong]:font-bold [&_i]:italic [&_em]:italic [&_u]:underline [&_s]:line-through [&_del]:line-through [&_img]:!max-w-[320px] [&_img]:!max-h-[220px] [&_img]:!w-auto [&_img]:!h-auto [&_img]:object-contain [&_img]:rounded-xl [&_img]:cursor-zoom-in [&_.apple-img-wrapper]:my-1.5 [&_.apple-img-wrapper_img]:!m-0 [&_.apple-img-wrapper_img]:!p-0 [&_.apple-img-wrapper_img]:!border-0 [&_.apple-img-wrapper_img]:!shadow-none [&_.apple-img-wrapper_img]:!block cursor-text scrollbar-thin [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-black/30"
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
                        className="absolute z-50 flex items-center gap-2 px-3 py-1.5 rounded-full bg-white dark:bg-[#1c1c1e] shadow-[0_8px_24px_rgba(0,0,0,0.14)] select-none animate-in fade-in zoom-in-95 duration-150 pointer-events-auto"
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
                          className="ml-0.5 px-2 py-0.5 rounded-full bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white dark:text-rose-400 dark:hover:text-white text-[11px] font-semibold transition-[transform,opacity,background-color,border-color,color] duration-150 cursor-pointer active:scale-95 flex items-center gap-1 shadow-2xs"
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
                    <WritingToolDraftPanel
                      aiDraft={aiDraft}
                      writingToolLoading={writingToolLoading}
                      loadingStatus={writingToolStatus}
                      isDraftExpanded={isDraftExpanded}
                      aiDraftCopied={aiDraftCopied}
                      onToggleExpand={() => setIsDraftExpanded((prev) => !prev)}
                      onDiscard={handleDiscardAiDraft}
                      onCancelLoading={handleCancelWritingTool}
                      onCopy={handleCopyAiDraft}
                      onApply={handleApplyAiDraft}
                    />
                  )}

                  {/* ──────────────── Apple Liquid Glass Floating Selection Toolbar (Portal Viewport-Fixed Above Selection) ──────────────── */}
                  {isOpen && !isWindowClosing && selectionState && toolbarCoords && !writingToolLoading && !aiDraft && typeof document !== 'undefined' && createPortal(
                    <div
                      onMouseDown={(e) => e.preventDefault()}
                      style={{
                        top: `${toolbarCoords.top}px`,
                        left: `${toolbarCoords.left}px`,
                        transform: 'translateX(-50%)',
                      }}
                      className="fixed z-picker flex items-center gap-1 p-1 rounded-full max-w-[calc(100vw-24px)] bg-white dark:bg-[#1c1c1e] border border-black/[0.09] dark:border-white/20 shadow-[0_20px_50px_rgba(0,0,0,0.22),inset_0_1px_1.5px_rgba(255,255,255,0.95)] select-none apple-floating-toolbar-enter"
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
                        <div ref={floatingColorMenuRef} className="relative">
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
                              className={`absolute left-1/2 -translate-x-1/2 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.14] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.2),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0.5px_rgba(255,255,255,0.9)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.75)] px-2.5 py-2 z-50 select-none ${
                                toolbarCoords.openMenuUp ? 'bottom-full mb-2' : 'top-full mt-2'
                              } ${floatingColorPresence.isExiting ? 'apple-popover-close-tl' : 'apple-popover-tl'}`}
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
                                      className={`w-[21px] h-[21px] rounded-full flex items-center justify-center transition-transform duration-150 ease-spring hover:scale-115 active:scale-90 cursor-pointer ${
                                        isDefault ? 'bg-[#1d1d1f] dark:bg-[#f5f5f7]' : 'shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]'
                                      } ${
                                        isActive
                                          ? 'ring-[2px] ring-[#0071e3] dark:ring-[#4da6ff] ring-offset-[2px] ring-offset-white dark:ring-offset-[#1c1c1e]'
                                          : 'ring-1 ring-black/[0.08] dark:ring-white/[0.14]'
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
                      <div ref={floatingAiContainerRef} className="relative pl-0.5">
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (writingToolLoading) {
                              toast('Đang có tác vụ AI đang xử lý. Vui lòng đợi hoặc bấm Hủy.', { icon: '⏳', id: 'writing-busy' });
                              return;
                            }
                            setShowFloatingAiMenu((prev) => !prev);
                          }}
                          className={`w-7 h-7 rounded-full flex items-center justify-center transition-[transform,opacity] duration-200 cursor-pointer active:scale-90 relative overflow-hidden group ${
                            showFloatingAiMenu
                              ? 'bg-[#0071e3] text-white shadow-xs scale-105'
                              : 'bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/15 text-[#1d1d1f] dark:text-white border border-black/[0.08] dark:border-white/[0.12] shadow-2xs hover:scale-105'
                          }`}
                          title={showFloatingAiMenu ? 'Đóng Writing Tools' : 'Công cụ soạn thảo AI'}
                          aria-label="Công cụ soạn thảo AI"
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
                              maxHeight: toolbarCoords.maxMenuHeight ? `${toolbarCoords.maxMenuHeight}px` : '220px',
                            }}
                            className={`absolute right-0 w-60 rounded-[20px] bg-white dark:bg-[#1c1c1e] border border-black/10 dark:border-white/15 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_1px_rgba(255,255,255,0.15)] p-1.5 z-50 space-y-0.5 text-left overflow-y-auto overscroll-y-contain touch-pan-y scrollbar-none select-none ${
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
                              <div className="w-5.5 h-5.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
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
                          'absolute z-40 inline-flex items-center gap-0.5 p-1 rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.09] dark:border-white/[0.16] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.22),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_16px_38px_rgba(0,0,0,0.72)] select-none whitespace-nowrap',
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
                        entitiesStripRef.current?.scrollBy({ left: -180, behavior: 'smooth' });
                      }}
                      className="absolute left-0 z-10 w-6 h-6 rounded-full bg-white dark:bg-[#2c2c2e] border border-black/[0.09] dark:border-white/[0.15] shadow-sm inline-flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3c] active:scale-90 transition-[transform,background-color] duration-150 cursor-pointer"
                      title="Cuộn sang trái"
                      aria-label="Cuộn danh sách liên kết sang trái"
                    >
                      <SFChevronLeft size={11} />
                    </button>
                  )}
                  <div
                    ref={entitiesStripRef}
                    onScroll={updateEntitiesStripOverflow}
                    className={cn(
                      'flex-1 flex items-center gap-1.5 overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
                      entitiesStripOverflow.left && entitiesStripOverflow.right
                        ? 'px-7 [mask-image:linear-gradient(to_right,transparent,black_22px,black_calc(100%-22px),transparent)]'
                        : entitiesStripOverflow.right
                        ? 'pr-7 [mask-image:linear-gradient(to_right,black_calc(100%-22px),transparent)]'
                        : entitiesStripOverflow.left
                        ? 'pl-7 [mask-image:linear-gradient(to_right,transparent,black_22px)]'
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
                          className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-[#f5f5f7] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.12] hover:border-black/[0.14] dark:hover:border-white/[0.2] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,background-color] duration-150"
                        >
                          <a
                            href={`tel:${chip.value.replace(/[^\d+*#]/g, '')}`}
                            className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color] duration-150"
                            title={`Gọi ${chip.label}`}
                          >
                            <SFPhone size={11.5} className="text-[#248a3d] dark:text-[#30d158] shrink-0" />
                            <span className="whitespace-nowrap">{chip.label}</span>
                          </a>
                          <span aria-hidden="true" className="w-px h-3.5 bg-black/[0.1] dark:bg-white/[0.14] shrink-0" />
                          {showZaloChip && (
                            <a
                              href={zaloUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-[26px] h-[26px] rounded-full inline-flex items-center justify-center hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0068FF]/40 transition-[transform,background-color] duration-150 shrink-0"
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
                              "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color,color] duration-150 cursor-pointer shrink-0",
                              isCopied
                                ? "bg-[#248a3d]/12 dark:bg-[#30d158]/20 text-[#248a3d] dark:text-[#30d158]"
                                : "text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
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
                          className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-[#f5f5f7] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.12] hover:border-black/[0.14] dark:hover:border-white/[0.2] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,background-color] duration-150"
                        >
                          <a
                            href={`mailto:${encodeURIComponent(chip.value.trim())}`}
                            className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color] duration-150"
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
                              "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color,color] duration-150 cursor-pointer shrink-0",
                              isCopied
                                ? "bg-[#248a3d]/12 dark:bg-[#30d158]/20 text-[#248a3d] dark:text-[#30d158]"
                                : "text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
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
                        className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-[#f5f5f7] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.12] hover:border-black/[0.14] dark:hover:border-white/[0.2] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,background-color] duration-150"
                      >
                        <a
                          href={safeChipUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group/link h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color] duration-150"
                          title={`Mở ${chip.value}`}
                        >
                          <SFLink size={11.5} className="text-[#0071e3] dark:text-[#4da6ff] shrink-0" />
                          <span className="max-w-[168px] truncate">{chip.label}</span>
                          <SFArrowUpRight size={10} className="text-[#86868b] dark:text-[#a1a1a6] group-hover/link:text-[#0071e3] dark:group-hover/link:text-[#4da6ff] group-hover/link:translate-x-[1px] group-hover/link:-translate-y-[1px] transition-[transform,color] duration-150 shrink-0" />
                        </a>
                        <span aria-hidden="true" className="w-px h-3.5 bg-black/[0.1] dark:bg-white/[0.14] shrink-0" />
                        <button
                          type="button"
                          onClick={() => void handleCopyNoteEntity(chip.value, copyKey, `Đã chép link ${chip.label}!`)}
                          className={cn(
                            "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 transition-[transform,background-color,color] duration-150 cursor-pointer shrink-0",
                            isCopied
                              ? "bg-[#248a3d]/12 dark:bg-[#30d158]/20 text-[#248a3d] dark:text-[#30d158]"
                              : "text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.12] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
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
                        entitiesStripRef.current?.scrollBy({ left: 180, behavior: 'smooth' });
                      }}
                      className="absolute right-0 z-10 w-6 h-6 rounded-full bg-white dark:bg-[#2c2c2e] border border-black/[0.09] dark:border-white/[0.15] shadow-sm inline-flex items-center justify-center text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3c] active:scale-90 transition-[transform,background-color] duration-150 cursor-pointer"
                      title="Cuộn sang phải"
                      aria-label="Cuộn danh sách liên kết sang phải"
                    >
                      <SFChevronRight size={11} />
                    </button>
                  )}
                </div>
              )}

              {/* Bottom Quick Tools Bar - Apple Liquid Glass Dock - ẨN trong compact mode */}
              {!isCompactWindow && (
              <div className="pt-3 border-t border-black/[0.04] dark:border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
                {/* Left: Content Insertion & Quick Tools (Tách biệt hoàn toàn: Chỉ hiển thị trong chế độ Ghi chú văn bản) */}
                {editorMode === 'checklist' ? (
                  <div className="flex items-center gap-2 text-[12px] text-[#86868b] dark:text-[#a1a1a6] font-medium select-none pl-1">
                    <SFCheckmarkSquare size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
                    <span>To-do • Danh sách việc cần làm</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handlePickImages}
                      accept="image/*"
                      multiple
                      className="hidden"
                    />
                    <input
                      type="file"
                      ref={attachmentInputRef}
                      onChange={handlePickFiles}
                      multiple
                      className="hidden"
                    />

                    {/* 1. Nút Thêm hình ảnh riêng biệt (Tăng kích thước icon, sáng button khi hover, không đổi viền) */}
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.18] hover:brightness-110 hover:scale-105 text-[#0071e3] dark:text-[#2997ff] border border-black/[0.05] dark:border-white/[0.08] transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 shadow-2xs hover:shadow-xs"
                      title="Chèn hình ảnh trực tiếp vào văn bản (Hỗ trợ kéo thả & dán)"
                      aria-label="Thêm hình ảnh"
                    >
                      <SFPhotoBadgePlus size={18} />
                    </button>

                    {/* 2. Nút Cắt màn hình Snipping Tool riêng biệt (Sáng button khi hover, không đổi viền) */}
                    <button
                      type="button"
                      disabled={isCapturingScreen}
                      onClick={handleStartSnipping}
                      className={`w-8 h-8 rounded-full flex items-center justify-center border border-black/[0.05] dark:border-white/[0.08] transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 shadow-2xs ${
                        isCapturingScreen
                          ? 'bg-amber-500/25 text-amber-600 animate-pulse'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.18] hover:brightness-110 hover:scale-105 text-amber-500 dark:text-amber-400 hover:shadow-xs'
                      }`}
                      title="Cắt màn hình nhanh và chèn thẳng vào văn bản (Snipping Tool)"
                      aria-label="Cắt màn hình"
                    >
                      <SFScissors size={15.5} />
                    </button>

                    {/* 3. Nút Đính kèm tệp tin đa dạng (Sáng button khi hover, không đổi viền) */}
                    <button
                      type="button"
                      onClick={() => attachmentInputRef.current?.click()}
                      className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.18] hover:brightness-110 hover:scale-105 text-emerald-600 dark:text-emerald-400 border border-black/[0.05] dark:border-white/[0.08] transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 shadow-2xs hover:shadow-xs"
                      title="Đính kèm tệp tin đa dạng (PDF, Word, Excel, ZIP, Text... vào văn bản)"
                      aria-label="Đính kèm tệp tin"
                    >
                      <SFPaperclip size={15.5} />
                    </button>
                  </div>
                )}

                {/* Right: Templates, Copy Zalo, Copy Raw & Delete */}
                <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08] shrink-0 shadow-2xs relative" ref={templatesMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowZaloMenu(false);
                      setShowToolbarColorMenu(false);
                      setShowCompactAiMenu(false);
                      setShowTemplatesMenu((prev) => !prev);
                    }}
                    className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-semibold transition-[transform,opacity,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-95 ${
                      showTemplatesMenu
                        ? 'bg-[#0071e3]/15 text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#555558] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-[#2c2c2e] hover:shadow-xs'
                    }`}
                    title={editorMode === 'checklist' ? 'Chọn mẫu To-do công việc hoặc tự tạo mẫu' : 'Chọn mẫu ghi chú công việc hoặc tự tạo mẫu'}
                    aria-label="Mẫu ghi chú và To-do"
                    aria-expanded={showTemplatesMenu}
                  >
                    <SFListBulletClipboard size={13.5} className="text-[#0066cc] dark:text-[#2997ff]" />
                    <span className="hidden sm:inline">Mẫu</span>
                  </button>

                  {templatesPresence.shouldRender && (() => {
                    const currentModeType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
                    const modeTemplates = getTemplatesForMode(currentModeType, customTemplates);
                    return (
                      <div
                        data-testid="templates-popover"
                        className={`absolute right-0 bottom-full mb-2 w-[328px] max-w-[calc(100vw-2rem)] rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/14 p-2 shadow-[0_24px_56px_-10px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[0_24px_56px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] z-modal-nested ${templatesPresence.isExiting ? 'apple-popover-close-br pointer-events-none' : 'apple-popover-br'}`}
                      >
                        <div className="max-h-[364px] overflow-y-auto space-y-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                          {modeTemplates.map((tpl) => (
                            <div
                              key={tpl.id}
                              className="group/tpl flex items-center gap-1 rounded-[13px] hover:bg-[#0071e3]/[0.075] dark:hover:bg-[#2997ff]/14 transition-colors duration-150 pr-1.5"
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
                                  className="h-6 px-2 rounded-full inline-flex items-center gap-1 text-[10.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#0066cc] dark:hover:text-[#4da6ff] bg-black/[0.04] dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/14 opacity-0 group-hover/tpl:opacity-100 focus-visible:opacity-100 transition-[opacity,background-color,color,transform] duration-150 active:scale-95 cursor-pointer"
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
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-rose-500 hover:bg-rose-500/10 opacity-70 group-hover/tpl:opacity-100 transition-[opacity,color,background-color] duration-180 ease-spring cursor-pointer"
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
                            className="h-8.5 px-3 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] active:scale-[0.98] transition-[transform,background-color] duration-150 cursor-pointer"
                          >
                            <SFDocumentOnDocument size={12.5} className="text-[#0071e3] dark:text-[#4da6ff]" />
                            <span>Lưu làm mẫu</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleOpenNewCustomTemplate}
                            className="h-8.5 px-3 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold tracking-[-0.01em] text-[#0066cc] dark:text-[#4da6ff] bg-[#0071e3]/[0.1] hover:bg-[#0071e3]/[0.16] active:scale-[0.98] transition-[transform,background-color] duration-150 cursor-pointer"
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
                      setShowCompactAiMenu(false);
                      setShowZaloMenu((prev) => !prev);
                    }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer hover:scale-105 active:scale-90 ${
                      copiedZalo
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-xs scale-105'
                        : showZaloMenu
                        ? 'bg-[#0071e3]/15 text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#0066cc] dark:text-[#2997ff] hover:bg-white dark:hover:bg-[#2c2c2e] hover:shadow-xs'
                    }`}
                    title={copiedZalo ? 'Đã sao chép tin nhắn chuẩn Zalo!' : 'Sao chép tin nhắn chuẩn Zalo công việc'}
                    aria-label="Sao chép tin nhắn chuẩn Zalo"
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
                      className={`absolute right-0 bottom-full mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-[18px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/14 p-1.5 shadow-[0_20px_48px_-8px_rgba(0,0,0,0.24),0_4px_12px_rgba(0,0,0,0.08)] z-modal-nested ${zaloMenuPresence.isExiting ? 'apple-popover-close-br pointer-events-none' : 'apple-popover-br'}`}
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
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer hover:scale-105 active:scale-90 ${
                      copied
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-xs scale-105'
                        : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-[#2c2c2e] hover:shadow-xs'
                    }`}
                    title={copied ? 'Đã sao chép nội dung!' : 'Sao chép toàn bộ nội dung ghi chú'}
                    aria-label="Sao chép nội dung"
                  >
                    {copied ? (
                      <SFCheckmark size={15} className="text-[#34c759] animate-in zoom-in-75 duration-150" />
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
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/15 hover:scale-105 transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 hover:shadow-xs"
                    title="Xóa ghi chú này"
                    aria-label="Xóa ghi chú"
                  >
                    <SFTrash size={15} />
                  </button>
                </div>
              </div>
              )} {/* end !isCompactWindow bottom dock */}
            </div>
            )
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

      {/* ─────────────────── Apple macOS 27 / iOS 26 HIG Master Reminder Sheet ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(showReminderModal && activeNote)}
        onClose={() => setShowReminderModal(false)}
        zIndex={10005}
        title="Cài lịch nhắc nhở"
        overlayClassName="p-4"
        contentClassName="w-full max-w-[448px] max-h-[86dvh] flex flex-col bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32),inset_0_1px_0_rgba(255,255,255,0.09)] overflow-hidden text-left"
      >
        {activeNote && (() => {
          const nowDate = new Date();
          const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

          const buildTimeSlot = (hours: number, minutes: number, tomorrow = false) => {
            const t = new Date();
            if (tomorrow) t.setDate(t.getDate() + 1);
            t.setHours(hours, minutes, 0, 0);
            if (!tomorrow && t.getTime() <= Date.now()) t.setDate(t.getDate() + 1);
            return toDatetimeLocal(t);
          };
          const buildNextMondayVal = () => {
            const t = new Date();
            const day = t.getDay();
            const diff = t.getDate() + ((7 - day + 1) % 7 || 7);
            t.setDate(diff);
            t.setHours(8, 30, 0, 0);
            return toDatetimeLocal(t);
          };

          const secondPreset =
            nowMinutes < 14 * 60 + 55
              ? {
                  key: 'afternoon-today',
                  label: 'Chiều nay',
                  time: '15:00',
                  icon: <SFSunMax size={14.5} />,
                  active: reminderDate === buildTimeSlot(15, 0),
                  onSelect: () => handleApplyPresetTime(15, 0),
                }
              : nowMinutes < 17 * 60 + 55
              ? {
                  key: 'evening-today',
                  label: 'Cuối ngày',
                  time: '18:00',
                  icon: <SFMoon size={14.5} />,
                  active: reminderDate === buildTimeSlot(18, 0),
                  onSelect: () => handleApplyPresetTime(18, 0),
                }
              : {
                  key: 'one-hour',
                  label: 'Sau 1 giờ',
                  time: '+60 phút',
                  icon: <SFClock size={14.5} />,
                  active: false,
                  onSelect: () => handleApplyPreset(60),
                };

          const noteQuickPresets = [
            {
              key: 'thirty-min',
              label: 'Sau 30 phút',
              time: '+30 phút',
              icon: <SFClock size={14.5} />,
              active: false,
              onSelect: () => handleApplyPreset(30),
            },
            secondPreset,
            {
              key: 'tomorrow-morning',
              label: 'Sáng mai',
              time: '09:00',
              icon: <SFSunrise size={14.5} />,
              active: reminderDate === buildTimeSlot(9, 0, true),
              onSelect: () => handleApplyPresetTime(9, 0, true),
            },
            {
              key: 'next-monday',
              label: 'Thứ Hai tới',
              time: '08:30',
              icon: <SFCalendar size={14.5} />,
              active: reminderDate === buildNextMondayVal(),
              onSelect: handleApplyNextMonday,
            },
          ];

          return (
            <>
              {/* Unified Apple Sheet Header */}
              <div className="px-5 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-[13px] bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
                    <SFBellBadge size={18} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-semibold text-[16px] tracking-[-0.02em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                      Cài lịch nhắc nhở
                    </h4>
                    <p className="flex items-center gap-1.5 text-[12.5px] tracking-[-0.005em] text-[#6e6e73] dark:text-[#98989f] truncate mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#409cff] shrink-0" />
                      <span className="truncate">{activeNote?.title || 'Hẹn giờ thông báo tự động'}</span>
                    </p>
                  </div>
                </div>
                <CloseButton
                  onClick={() => setShowReminderModal(false)}
                  size="sm"
                />
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full">
                {/* Section 1: Apple Quick Preset Tiles */}
                <div className="space-y-2">
                  <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                    Gợi ý nhanh
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {noteQuickPresets.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={preset.onSelect}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[16px] text-left transition-[transform,background-color,color] duration-150 ease-spring active:scale-[0.98] cursor-pointer ${
                          preset.active
                            ? 'bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.22] text-[#0071e3] dark:text-[#409cff]'
                            : 'bg-[#f5f5f7] dark:bg-[#2c2c2e]/80 hover:bg-[#ebebf0] dark:hover:bg-[#3a3a3c] text-[#1d1d1f] dark:text-[#f5f5f7]'
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors duration-150 ${
                            preset.active
                              ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                              : 'bg-white dark:bg-white/[0.1] text-[#0071e3] dark:text-[#409cff] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
                          }`}
                        >
                          {preset.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-semibold tracking-[-0.01em] leading-tight truncate">
                            {preset.label}
                          </span>
                          <span className="block text-[11.5px] tabular-nums text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                            {preset.time}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Section 2: Custom Date & Time Picker */}
                <div className="space-y-2">
                  <label className="block text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                    Ngày &amp; giờ tùy chỉnh
                  </label>
                  <AppleDateTimePicker
                    value={reminderDate}
                    onChange={setReminderDate}
                  />
                </div>

                {/* Section 3: Apple Inset Grouped Notification Channels */}
                <div className="space-y-2">
                  <label className="block text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                    Kênh nhận thông báo
                  </label>

                  <div className="rounded-[18px] bg-[#f5f5f7]/85 dark:bg-[#2c2c2e]/75 border border-black/[0.06] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.08] overflow-hidden">
                    {/* Row 1: Desktop Notification */}
                    <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-[10px] bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
                          <SFBell size={15} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-white leading-tight">
                            Thông báo trên thiết bị
                          </div>
                          <div className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                            Hiện thông báo và phát chuông khi đến hạn
                          </div>
                        </div>
                      </div>
                      <AppleSwitch
                        checked={reminderDesktop}
                        onChange={setReminderDesktop}
                        size="sm"
                        title="Bật/tắt thông báo trên thiết bị"
                      />
                    </div>

                    {/* Row 2: Email Notification */}
                    <div className="px-3.5 py-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-[10px] bg-[#af52de]/[0.12] dark:bg-[#bf5af2]/[0.18] text-[#af52de] dark:text-[#bf5af2] flex items-center justify-center shrink-0">
                            <SFEnvelope size={15} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-white leading-tight">
                              Gửi email nhắc nhở tự động
                            </div>
                            <div className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                              Nhận thư nhắc việc đến hòm thư của bạn
                            </div>
                          </div>
                        </div>
                        <AppleSwitch
                          checked={reminderNotifyEmail}
                          onChange={setReminderNotifyEmail}
                          size="sm"
                          title="Bật/tắt gửi email nhắc nhở"
                        />
                      </div>

                      {reminderNotifyEmail && (
                        <div className="pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2 animate-in fade-in duration-150">
                          <div className="flex items-center gap-2">
                            <input
                              type="email"
                              value={reminderEmail}
                              onChange={(e) => setReminderEmail(e.target.value)}
                              placeholder="Địa chỉ email nhận (VD: ten@congty.com)"
                              className="flex-1 px-3 py-2 rounded-[11px] text-[12.5px] bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.14] outline-none focus:border-[#0071e3] dark:focus:border-[#409cff] text-[#1d1d1f] dark:text-white"
                            />
                            <button
                              type="button"
                              disabled={isSendingTestEmail}
                              onClick={handleSendTestEmail}
                              className="fm-tinted-pill-surface px-3 py-2 rounded-full text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 active:scale-95"
                              title="Gửi thử một email mẫu để kiểm tra hòm thư"
                            >
                              {isSendingTestEmail ? <SFArrowClockwise size={12} className="animate-spin" /> : <SFPaperplaneFill size={12} />}
                              <span>Gửi thử</span>
                            </button>
                          </div>

                          {/* SMTP status indicator & inline configuration */}
                          <div className="flex items-center justify-between text-[11.5px] px-0.5 text-[#1d1d1f] dark:text-white font-medium">
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${smtpStatus?.configured ? 'bg-[#34c759]' : 'bg-[#ff9500]'}`} />
                              <span className="truncate">
                                {smtpStatus?.configured
                                  ? `Máy chủ gửi thư: ${smtpStatus.smtpUser || 'Đã kích hoạt'}`
                                  : 'Chưa cấu hình máy chủ gửi Gmail'}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowSmtpConfig(!showSmtpConfig)}
                              className="text-[#0071e3] dark:text-[#409cff] hover:underline font-semibold cursor-pointer shrink-0 ml-2"
                            >
                              {showSmtpConfig ? 'Ẩn cấu hình' : 'Cấu hình SMTP'}
                            </button>
                          </div>

                          {showSmtpConfig && (
                            <div className="p-3 rounded-[14px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.1] space-y-2 animate-in fade-in duration-150">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-[12px] text-[#1d1d1f] dark:text-white">
                                  Cài đặt mật khẩu ứng dụng Gmail
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowSmtpConfig(false)}
                                  className="text-[#8e8e93] hover:text-[#1d1d1f] dark:hover:text-white text-[11.5px] cursor-pointer"
                                >
                                  Ẩn
                                </button>
                              </div>
                              <p className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] leading-snug">
                                Nhập tài khoản Gmail và Mật khẩu ứng dụng (16 ký tự) để hệ thống gửi thư tự động:
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                <input
                                  type="email"
                                  value={smtpEmailInput}
                                  onChange={(e) => setSmtpEmailInput(e.target.value)}
                                  placeholder="Email gửi (VD: ten@gmail.com)"
                                  className="px-2.5 py-1.5 rounded-[10px] text-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] outline-none focus:border-[#0071e3]"
                                />
                                <input
                                  type="password"
                                  value={smtpPassInput}
                                  onChange={(e) => setSmtpPassInput(e.target.value)}
                                  placeholder="Mật khẩu ứng dụng (16 ký tự)"
                                  className="px-2.5 py-1.5 rounded-[10px] text-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] outline-none focus:border-[#0071e3]"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={isConfiguringSmtp}
                                onClick={handleSaveSmtpConfig}
                                className="fm-primary-pill-surface w-full py-1.5 rounded-full font-semibold text-[12px] cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                              >
                                {isConfiguringSmtp ? 'Đang kiểm tra kết nối...' : 'Lưu & kích hoạt gửi thư'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Unified Apple Sheet Footer */}
              <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] shrink-0 flex items-center justify-between gap-2">
                {activeNote.reminderAt ? (
                  <button
                    type="button"
                    onClick={handleRemoveNoteReminder}
                    className="px-3 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#ff3b30] dark:text-[#ff453a] hover:bg-[#ff3b30]/[0.1] active:scale-95 transition-[transform,background-color] duration-150 cursor-pointer"
                  >
                    Xóa lịch nhắc
                  </button>
                ) : <div />}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReminderModal(false)}
                    className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveReminder}
                    className="fm-primary-pill-surface px-4.5 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] cursor-pointer active:scale-95 whitespace-nowrap"
                  >
                    Lưu lịch nhắc
                  </button>
                </div>
              </div>
            </>
          );
        })()}
      </AppleLiquidDialog>

      {/* ─────────────────── Unified Apple macOS 27 / iOS 26 HIG To-do Item Reminder Sheet ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(todoReminderTarget)}
        onClose={() => setTodoReminderTarget(null)}
        zIndex={10006}
        title="Hẹn giờ nhắc việc"
        overlayClassName="p-4"
        contentClassName="w-full max-w-[448px] max-h-[86dvh] flex flex-col bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32),inset_0_1px_0_rgba(255,255,255,0.09)] overflow-hidden text-left"
      >
        {todoReminderTarget && (() => {
          const buildEvening = () => {
            const d = new Date();
            d.setHours(18, 0, 0, 0);
            if (d.getTime() <= Date.now()) d.setHours(21, 0, 0, 0);
            return toDatetimeLocal(d);
          };
          const buildTomorrowMorning = () => {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            d.setHours(9, 0, 0, 0);
            return toDatetimeLocal(d);
          };
          const buildTomorrowAfternoon = () => {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            d.setHours(14, 0, 0, 0);
            return toDatetimeLocal(d);
          };
          const buildInOneHour = () => toDatetimeLocal(new Date(Date.now() + 60 * 60 * 1000));

          const eveningVal = buildEvening();
          const tomorrowMorningVal = buildTomorrowMorning();
          const tomorrowAfternoonVal = buildTomorrowAfternoon();
          const eveningLabel = eveningVal.slice(11, 16);

          const quickPresets = [
            {
              key: 'evening',
              label: 'Tối nay',
              time: eveningLabel,
              icon: <SFMoon size={14.5} />,
              active: todoReminderTarget.reminderAt === eveningVal,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildEvening() } : null)),
            },
            {
              key: 'morning',
              label: 'Sáng mai',
              time: '09:00',
              icon: <SFSunrise size={14.5} />,
              active: todoReminderTarget.reminderAt === tomorrowMorningVal,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildTomorrowMorning() } : null)),
            },
            {
              key: 'afternoon',
              label: 'Chiều mai',
              time: '14:00',
              icon: <SFSunMax size={14.5} />,
              active: todoReminderTarget.reminderAt === tomorrowAfternoonVal,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildTomorrowAfternoon() } : null)),
            },
            {
              key: 'one-hour',
              label: 'Sau 1 giờ',
              time: '+60 phút',
              icon: <SFClock size={14.5} />,
              active: false,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildInOneHour() } : null)),
            },
          ];

          return (
            <>
              {/* Unified Apple Sheet Header */}
              <div className="px-5 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-[13px] bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
                    <SFBell size={18} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-semibold text-[16px] tracking-[-0.02em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                      Hẹn giờ nhắc việc
                    </h4>
                    <p className="flex items-center gap-1.5 text-[12.5px] tracking-[-0.005em] text-[#6e6e73] dark:text-[#98989f] truncate mt-0.5 max-w-[256px]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#409cff] shrink-0" />
                      <span className="truncate">{todoReminderTarget.taskText || 'Việc cần làm'}</span>
                    </p>
                  </div>
                </div>
                <CloseButton
                  onClick={() => setTodoReminderTarget(null)}
                  size="sm"
                />
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full">
                {/* Quick Preset Tiles (Apple Reminders SF Symbols) */}
                <div className="space-y-2">
                  <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                    Gợi ý nhanh
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {quickPresets.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={preset.onSelect}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[16px] text-left transition-[transform,background-color,color] duration-150 ease-spring active:scale-[0.98] cursor-pointer ${
                          preset.active
                            ? 'bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.22] text-[#0071e3] dark:text-[#409cff]'
                            : 'bg-[#f5f5f7] dark:bg-[#2c2c2e]/80 hover:bg-[#ebebf0] dark:hover:bg-[#3a3a3c] text-[#1d1d1f] dark:text-[#f5f5f7]'
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors duration-150 ${
                            preset.active
                              ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                              : 'bg-white dark:bg-white/[0.1] text-[#0071e3] dark:text-[#409cff] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
                          }`}
                        >
                          {preset.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-semibold tracking-[-0.01em] leading-tight truncate">
                            {preset.label}
                          </span>
                          <span className="block text-[11.5px] tabular-nums text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                            {preset.time}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Date & Time Picker */}
                <div className="space-y-2">
                  <label className="block text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                    Ngày &amp; giờ tùy chỉnh
                  </label>
                  <AppleDateTimePicker
                    value={todoReminderTarget.reminderAt}
                    onChange={(newVal) =>
                      setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: newVal } : null))
                    }
                  />
                </div>
              </div>

              {/* Unified Apple Sheet Footer */}
              <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                {todoReminderTarget.reminderAt ? (
                  <button
                    type="button"
                    onClick={() => {
                      handleSaveIndividualTaskReminder(
                        todoReminderTarget.lineIndex,
                        todoReminderTarget.taskId,
                        todoReminderTarget.taskText,
                        null
                      );
                      setTodoReminderTarget(null);
                    }}
                    className="px-3 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#ff3b30] dark:text-[#ff453a] hover:bg-[#ff3b30]/[0.1] active:scale-95 transition-[transform,background-color] duration-150 cursor-pointer"
                  >
                    Xóa lịch nhắc
                  </button>
                ) : <div />}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTodoReminderTarget(null)}
                    className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!todoReminderTarget.reminderAt) {
                        toast.error('Vui lòng chọn thời gian nhắc việc!');
                        return;
                      }
                      handleSaveIndividualTaskReminder(
                        todoReminderTarget.lineIndex,
                        todoReminderTarget.taskId,
                        todoReminderTarget.taskText,
                        todoReminderTarget.reminderAt,
                        activeNote?.reminderEmail || reminderEmail,
                        activeNote?.reminderNotifyEmail ?? reminderNotifyEmail
                      );
                      setTodoReminderTarget(null);
                    }}
                    className="fm-primary-pill-surface px-4.5 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] cursor-pointer active:scale-95 whitespace-nowrap"
                  >
                    Lưu lịch nhắc
                  </button>
                </div>
              </div>
            </>
          );
        })()}
      </AppleLiquidDialog>

      {/* ─────────────────── Apple HIG Custom Template Editor Modal ─────────────────── */}
      <NoteTemplatesModal
        isOpen={showCustomTemplateModal}
        onClose={() => setShowCustomTemplateModal(false)}
        draft={templateDraft}
        onChangeDraft={setTemplateDraft}
        onSave={handleSaveTemplateDraft}
      />

      {/* ─────────────────── Apple PIN Lock Config Modal (Apple Liquid Glass Blur & Translucency) ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(showLockConfigModal && activeNote && (!activeNote.isLocked || unlockedNoteIds.includes(activeNote.id)))}
        onClose={() => {
          setShowLockConfigModal(false);
          setLockCurrentPassword('');
          setLockNewPassword('');
          setLockConfirmPassword('');
          setLockConfigMismatch(false);
        }}
        zIndex={10015}
        title="Cài đặt mã PIN"
        overlayClassName="p-4"
        contentClassName={cn(
          "w-full max-w-[340px] bg-white dark:bg-[#1c1c1e] rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default",
          lockConfigMismatch && "apple-shake"
        )}
      >
        <div
          onClick={(e) => {
            e.stopPropagation();
            const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
            input?.focus();
          }}
          className="space-y-4"
        >
          {/* Header */}
          <div className="space-y-1.5 pointer-events-none">
            <div className="w-12 h-12 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0a84ff]/18 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center mx-auto mb-2">
              <SFLock size={22} />
            </div>
            <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
              {activeNote?.isLocked ? 'Đổi mã PIN bảo vệ' : 'Cài mã PIN bảo vệ'}
            </h3>
            <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
              {activeNote?.isLocked && lockCurrentPassword.length < 6
                ? lockConfigMismatch
                  ? 'Mã PIN hiện tại không đúng! Vui lòng thử lại'
                  : 'Nhập mã PIN 6 số hiện tại để xác thực'
                : lockNewPassword.length < 6
                ? 'Nhập mã PIN 6 số mới'
                : lockConfigMismatch
                ? 'Mã xác nhận không khớp! Vui lòng nhập lại'
                : 'Nhập lại mã PIN mới để xác nhận'}
            </p>
          </div>

          {/* 6 Visual PIN Dots */}
          <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
            {Array.from({ length: 6 }).map((_, i) => {
              const isVerifyingOld = Boolean(activeNote?.isLocked && lockCurrentPassword.length < 6);
              const isConfirming = !isVerifyingOld && lockNewPassword.length === 6;
              const currentPin = isVerifyingOld
                ? lockCurrentPassword
                : isConfirming
                ? lockConfirmPassword
                : lockNewPassword;
              const isFilled = i < currentPin.length;
              return (
                <div
                  key={i}
                  className={cn(
                    "w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-150",
                    lockConfigMismatch
                      ? "bg-rose-500 shadow-xs scale-110"
                      : isFilled
                      ? "bg-[#0071e3] dark:bg-[#2997ff] shadow-xs scale-110"
                      : "border-2 border-black/20 dark:border-white/25 bg-transparent"
                  )}
                />
              );
            })}

            {/* Hidden active input covering dots area with autoFocus & strictly digits only */}
            <input
              id="apple-pin-config-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              value={
                activeNote?.isLocked && lockCurrentPassword.length < 6
                  ? lockCurrentPassword
                  : lockNewPassword.length < 6
                  ? lockNewPassword
                  : lockConfirmPassword
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setShowLockConfigModal(false);
                  setLockCurrentPassword('');
                  setLockNewPassword('');
                  setLockConfirmPassword('');
                  setLockConfigMismatch(false);
                  return;
                }
                if (e.key === 'Backspace') {
                  // Allow backing out to previous PIN step when current step input is empty
                  const isStep1 = Boolean(activeNote?.isLocked && lockCurrentPassword.length < 6);
                  const isStep2 = !isStep1 && lockNewPassword.length < 6;
                  if (!isStep1 && !isStep2 && lockConfirmPassword.length === 0 && lockNewPassword.length > 0) {
                    e.preventDefault();
                    setLockNewPassword((prev) => prev.slice(0, -1));
                    setLockConfigMismatch(false);
                  } else if (isStep2 && lockNewPassword.length === 0 && activeNote?.isLocked && lockCurrentPassword.length > 0) {
                    e.preventDefault();
                    setLockCurrentPassword((prev) => prev.slice(0, -1));
                    setLockConfigMismatch(false);
                  }
                }
              }}
              onChange={async (e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                setLockConfigMismatch(false);

                // Step 1: Verify Current PIN if note is currently locked
                if (activeNote?.isLocked && lockCurrentPassword.length < 6) {
                  setLockCurrentPassword(digits);
                  if (digits.length === 6) {
                    const { valid, needsUpgrade } = await verifyNotePassword(digits, activeNote.password);
                    if (valid) {
                      if (needsUpgrade) {
                        const upgradedHash = await hashNotePasswordV2(digits);
                        updateActiveNote({ password: upgradedHash });
                      }
                      playAppleChime();
                      setLockConfigMismatch(false);
                    } else {
                      setLockConfigMismatch(true);
                      toast.error('Mã PIN hiện tại không chính xác!', { id: 'note-old-pin-err' });
                      setTimeout(() => {
                        setLockCurrentPassword('');
                        setLockConfigMismatch(false);
                        const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
                        input?.focus();
                      }, 600);
                    }
                  }
                  return;
                }

                // Step 2: Enter new PIN
                if (lockNewPassword.length < 6) {
                  setLockNewPassword(digits);
                  return;
                }

                // Step 3: Confirm new PIN
                setLockConfirmPassword(digits);
                if (digits.length === 6) {
                  if (digits === lockNewPassword) {
                    handleSaveLockPassword(lockNewPassword, digits);
                  } else {
                    setLockConfigMismatch(true);
                    toast.error('Mã xác nhận không khớp! Đang làm mới...', { id: 'note-lock-err' });
                    setTimeout(() => {
                      setLockConfirmPassword('');
                      setLockConfigMismatch(false);
                      const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
                      input?.focus();
                    }, 500);
                  }
                }
              }}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </div>

          {/* Sub-step indicator pill */}
          <div className="flex items-center justify-center">
            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#86868b] dark:text-[#a1a1a6]">
              {activeNote?.isLocked
                ? lockCurrentPassword.length < 6
                  ? 'Bước 1/3: Xác thực PIN cũ'
                  : lockNewPassword.length < 6
                  ? 'Bước 2/3: Đặt PIN mới'
                  : 'Bước 3/3: Xác nhận lại PIN mới'
                : lockNewPassword.length < 6
                ? 'Bước 1/2: Đặt PIN mới'
                : 'Bước 2/2: Xác nhận lại PIN'}
            </span>
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-between pt-2 border-t border-black/[0.06] dark:border-white/10">
            {activeNote?.isLocked ? (
              <button
                type="button"
                onClick={() => {
                  setShowLockConfigModal(false);
                  setLockCurrentPassword('');
                  setLockNewPassword('');
                  setLockConfirmPassword('');
                  setLockConfigMismatch(false);
                  setLockRemoveInput('');
                  setLockRemoveMismatch(false);
                  setShowLockRemoveModal(true);
                }}
                className="text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
              >
                Gỡ khóa bảo vệ
              </button>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowLockConfigModal(false);
                  setLockCurrentPassword('');
                  setLockNewPassword('');
                  setLockConfirmPassword('');
                  setLockConfigMismatch(false);
                }}
                className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </div>
      </AppleLiquidDialog>

      {/* ─────────────────── Apple Liquid Glass Remove Note PIN Modal (Strictly Requires Current 6-digit PIN) ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(showLockRemoveModal && activeNote && activeNote.isLocked)}
        onClose={() => {
          setShowLockRemoveModal(false);
          setLockRemoveInput('');
          setLockRemoveMismatch(false);
        }}
        zIndex={10025}
        title="Gỡ bỏ mật khẩu ghi chú"
        overlayClassName="p-4"
        contentClassName={cn(
          "w-full max-w-[340px] bg-white dark:bg-[#1c1c1e] rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-4 relative cursor-default",
          lockRemoveMismatch && "apple-shake"
        )}
      >
        <div
          onClick={(e) => {
            e.stopPropagation();
            const input = document.getElementById('apple-note-pin-remove-input') as HTMLInputElement | null;
            input?.focus();
          }}
          className="space-y-4"
        >
          {/* Header Icon */}
          <div className="space-y-1.5 pointer-events-none">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/12 dark:bg-rose-500/18 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto mb-2">
              <SFLockOpen size={22} />
            </div>
            <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
              Xác nhận gỡ mã PIN
            </h3>
            <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
              {lockRemoveMismatch
                ? 'Mã PIN hiện tại không đúng! Vui lòng thử lại'
                : 'Nhập mã PIN 6 số hiện tại để gỡ bỏ bảo vệ'}
            </p>
          </div>

          {/* 6 Visual Apple Passcode Dots */}
          <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
            {Array.from({ length: 6 }).map((_, i) => {
              const isFilled = i < lockRemoveInput.length;
              return (
                <div
                  key={i}
                  className={cn(
                    "w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-150",
                    lockRemoveMismatch
                      ? "bg-rose-500 shadow-xs scale-110"
                      : isFilled
                      ? "bg-[#0071e3] dark:bg-[#2997ff] shadow-xs scale-110"
                      : "border-2 border-black/20 dark:border-white/25 bg-transparent"
                  )}
                />
              );
            })}

            {/* Hidden Active Input for True Numeric Keypad / Keyboard capture */}
            <input
              id="apple-note-pin-remove-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              value={lockRemoveInput}
              onKeyDown={async (e) => {
                if (['Backspace', 'Tab', 'Escape'].includes(e.key)) {
                  if (e.key === 'Escape') {
                    setShowLockRemoveModal(false);
                    setLockRemoveInput('');
                    setLockRemoveMismatch(false);
                  }
                  if (e.key === 'Backspace') {
                    e.preventDefault();
                    setLockRemoveInput((prev) => prev.slice(0, -1));
                    setLockRemoveMismatch(false);
                  }
                  return;
                }
                if (!/^[0-9]$/.test(e.key)) {
                  e.preventDefault();
                  return;
                }
                e.preventDefault();
                const digit = e.key;
                if (lockRemoveInput.length < 6) {
                  const nextVal = lockRemoveInput + digit;
                  setLockRemoveInput(nextVal);
                  if (nextVal.length === 6) {
                    const { valid } = await verifyNotePassword(nextVal, activeNote?.password);
                    if (valid && activeNote) {
                      updateActiveNote({ isLocked: false, password: '' });
                      setUnlockedNoteIds((prev) => prev.filter((id) => id !== activeNote.id));
                      setShowLockRemoveModal(false);
                      setLockRemoveInput('');
                      setLockRemoveMismatch(false);
                      playAppleChime();
                      toast.success('🛡️ Đã gỡ bỏ mật khẩu ghi chú thành công!', { id: 'note-lock-removed' });
                    } else {
                      setLockRemoveMismatch(true);
                      toast.error('Mã PIN không chính xác! Đang làm mới...', { id: 'note-pin-remove-err' });
                      setTimeout(() => {
                        setLockRemoveInput('');
                        setLockRemoveMismatch(false);
                        const input = document.getElementById('apple-note-pin-remove-input') as HTMLInputElement | null;
                        input?.focus();
                      }, 600);
                    }
                  }
                }
              }}
              onChange={() => {}}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
            <button
              type="button"
              onClick={() => {
                setShowLockRemoveModal(false);
                setLockRemoveInput('');
                setLockRemoveMismatch(false);
              }}
              className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
            >
              Hủy
            </button>
          </div>
        </div>
      </AppleLiquidDialog>


      {/* ─────────────────── Snipping Tool Interactive Overlay ─────────────────── */}
      {snippingSnapshot && (
        <SnippingToolOverlay
          snapshotDataUrl={snippingSnapshot}
          onCropComplete={handleSnippingCropComplete}
          onCancel={() => setSnippingSnapshot(null)}
        />
      )}



      {/* ─────────────────── Liquid Glass Full-Size Image Lightbox Portal ─────────────────── */}
      {lightboxPresence.shouldRender &&
        (() => {
          const activeImg = lightboxImage || lastLightboxImageRef.current;
          if (!activeImg) return null;
          const liveTextHasText = liveTextStatus.fullText.trim().length > 0;
          const liveTextInteractive = liveTextEnabled && liveTextHasText;
          const liveTextScanning = liveTextStatus.state === 'scanning';
          const liveTextRefining = liveTextStatus.state === 'refining';
          const liveTextError = liveTextStatus.state === 'error';
          return createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Xem ảnh chi tiết"
              onClick={(e) => {
                if (e.target === e.currentTarget && !lightboxPresence.isExiting) {
                  e.stopPropagation();
                  setLightboxImage(null);
                  handleResetLightboxZoom();
                }
              }}
              className={cn(
                "fixed inset-0 z-quick-note-submodal bg-black/82 dark:bg-black/90 flex flex-col items-center justify-between pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] sm:p-6 select-none will-change-[opacity]",
                lightboxPresence.isExiting
                  ? "liquid-backdrop-exit pointer-events-none"
                  : "liquid-backdrop-enter pointer-events-auto"
              )}
            >
              {/* Top Floating Pill Capsule Toolbar - Unified Apple Dark Pro Studio */}
              <header
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "w-full max-w-2xl flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-full bg-[#1c1c1e] border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 antialiased transition-[transform,opacity] duration-200 ease-spring",
                  lightboxPresence.isExiting
                    ? "-translate-y-4 opacity-0 scale-95 pointer-events-none"
                    : "translate-y-0 opacity-100 scale-100"
                )}
              >
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 pl-0.5 pr-1 sm:pr-2">
                  <div className="w-7 h-7 rounded-full bg-white/[0.08] flex items-center justify-center text-white/80 shrink-0">
                    <SFPhoto size={13.5} />
                  </div>
                  <span className="text-[13px] font-semibold tracking-[-0.015em] truncate max-w-[110px] sm:max-w-xs text-white/95">
                    {(() => {
                      const raw = activeImg.name?.trim();
                      if (!raw) return 'Ảnh ghi chú';
                      const stem = raw.replace(/\.[^/.]+$/, '');
                      if (
                        !stem ||
                        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(stem) ||
                        /^[0-9a-f_-]{16,}$/i.test(stem) ||
                        /^(?:img|image|photo|note[-_]?img|attachment|upload|paste)[-_]?\d{8,}[a-z0-9_-]*$/i.test(stem)
                      ) {
                        return 'Ảnh ghi chú';
                      }
                      return raw;
                    })()}
                  </span>
                  {activeImg.size && (
                    <span className="hidden sm:inline-flex text-[11px] font-medium tabular-nums text-white/55 bg-white/[0.07] px-2 py-0.5 rounded-full shrink-0">
                      {formatFileSize(activeImg.size)}
                    </span>
                  )}
                </div>

                {/* Unified Borderless Ghost Controls - 100% consistent with ImageEditor Studio Dock */}
                <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                  <button
                    type="button"
                    onPointerEnter={() => { void preloadImageEditorModal(); }}
                    onFocus={() => { void preloadImageEditorModal(); }}
                    onClick={() => {
                      setShowOcrPanel(false);
                      setIsEditingImage(true);
                    }}
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Chỉnh sửa ảnh (Bút vẽ, Dạ quang, Chữ, Cắt ảnh) - Phím E"
                  >
                    <SFPencil size={14} />
                  </button>

                  {/* Spotlight Toggle: Highlight ALL recognized text blocks in the image (Zalo-style) */}
                  <button
                    type="button"
                    disabled={liveTextScanning || !liveTextHasText}
                    onClick={() => {
                      if (!liveTextEnabled) setLiveTextEnabled(true);
                      setLiveTextHighlightAll((prev) => !prev);
                    }}
                    aria-pressed={liveTextHighlightAll}
                    aria-label={liveTextHighlightAll ? 'Tắt làm nổi bật chữ trong ảnh' : 'Làm nổi bật toàn bộ chữ trong ảnh'}
                    className={cn(
                      "relative w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed",
                      liveTextHighlightAll && liveTextHasText
                        ? "bg-[#0A84FF] text-white shadow-[0_0_14px_rgba(10,132,255,0.45)]"
                        : liveTextHasText
                        ? "bg-white/[0.08] hover:bg-white/16 text-white/90"
                        : "text-white/55 hover:text-white hover:bg-white/12"
                    )}
                    title={
                      liveTextScanning
                        ? 'Đang nhận diện chữ trong ảnh...'
                        : !liveTextHasText
                        ? 'Chưa phát hiện chữ trong ảnh này'
                        : liveTextHighlightAll
                        ? 'Đang làm nổi bật toàn bộ chữ - bấm để tắt'
                        : liveTextRefining
                        ? 'Làm nổi bật toàn bộ chữ trong ảnh (đang tinh chỉnh dấu...)'
                        : 'Làm nổi bật toàn bộ chữ trong ảnh'
                    }
                  >
                    <SFTextBelowPhoto size={14} />
                    {liveTextScanning && (
                      <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#0A84FF] ring-2 ring-[#16161b] animate-pulse" />
                    )}
                  </button>

                  {/* Unified Apple Photos-style OCR Extractor Trigger */}
                  <button
                    type="button"
                    onClick={() => {
                      if (isEditingImage) setIsEditingImage(false);
                      if (liveTextError) {
                        setLiveTextRetryToken((t) => t + 1);
                        return;
                      }
                      if (liveTextHasText) {
                        setShowOcrPanel((prev) => !prev);
                      }
                    }}
                    disabled={isEditingImage || liveTextScanning || (!liveTextHasText && !liveTextError)}
                    aria-expanded={showOcrPanel}
                    className={cn(
                      "h-10 sm:h-8 px-2.5 sm:px-3 rounded-full flex items-center gap-1.5 transition-[transform,background-color,color,opacity] duration-180 ease-spring active:scale-95 touch-manipulation cursor-pointer shrink-0 text-[12px] font-semibold tracking-[-0.01em] disabled:opacity-45 disabled:cursor-not-allowed",
                      liveTextError
                        ? "bg-amber-500/24 hover:bg-amber-500/34 text-amber-200"
                        : showOcrPanel && liveTextHasText
                        ? "bg-[#0A84FF] text-white"
                        : liveTextHasText
                        ? "bg-white/[0.10] hover:bg-white/[0.18] text-white/90"
                        : "bg-white/[0.06] text-white/60"
                    )}
                    title={
                      liveTextScanning
                        ? 'Đang nhận diện chữ trong ảnh...'
                        : liveTextError
                        ? `${liveTextStatus.error || 'Lỗi nhận diện chữ'} - Bấm để quét lại`
                        : liveTextHasText
                        ? `Mở bảng xem & sửa toàn bộ ${liveTextStatus.lineCount} dòng chữ`
                        : 'Không tìm thấy chữ trong ảnh này'
                    }
                  >
                    {liveTextScanning ? (
                      <SFArrowClockwise size={12} className="animate-spin shrink-0" />
                    ) : liveTextError ? (
                      <SFArrowClockwise size={12} className="shrink-0" />
                    ) : (
                      <SFDocumentOnDocument size={12.5} className="shrink-0" />
                    )}
                    <span className="hidden sm:inline whitespace-nowrap">
                      {liveTextScanning
                        ? 'Đang đọc...'
                        : liveTextError
                        ? 'Quét lại'
                        : liveTextHasText && liveTextStatus.lineCount > 0
                        ? `Văn bản (${liveTextStatus.lineCount})`
                        : 'Văn bản'}
                    </span>
                  </button>

                  <span className="hidden sm:block w-px h-4 bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onClick={() => handleCopyImage(activeImg)}
                    className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Sao chép ảnh"
                  >
                    <SFSquareOnSquare size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadImage(activeImg.url, activeImg.name)}
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Tải ảnh về máy"
                  >
                    <SFArrowDownToLine size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      handleDeleteImage(activeImg.id, activeImg.url);
                      setLightboxImage(null);
                      handleResetLightboxZoom();
                    }}
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/75 hover:text-[#FF453A] hover:bg-[#FF453A]/15 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Xóa ảnh khỏi ghi chú"
                  >
                    <SFTrash size={14} />
                  </button>

                  <span className="hidden sm:block w-px h-4 bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onClick={() => {
                      setShowOcrPanel(false);
                      setLightboxImage(null);
                      handleResetLightboxZoom();
                    }}
                    aria-label="Đóng xem ảnh"
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/[0.16] text-white/85 hover:text-white active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Đóng xem ảnh (Esc)"
                  >
                    <SFXmark size={13} />
                  </button>
                </div>
              </header>

              {/* Full-Bleed Image Stage: Floating Inspector overlays cleanly without shifting the image */}
              <div className="flex-1 min-h-0 w-full flex items-stretch relative overflow-hidden">
              {/* Main Stage with Floating Image & Chevrons & Outside Click Listener */}
              <main
                onClick={(e) => {
                  if (e.target === e.currentTarget && !lightboxPresence.isExiting) {
                    e.stopPropagation();
                    setShowOcrPanel(false);
                    setLightboxImage(null);
                    handleResetLightboxZoom();
                  }
                }}
                className="flex-1 min-w-0 min-h-0 flex items-center justify-center relative my-2 overflow-hidden cursor-zoom-out"
              >
                {/* Previous Image Chevron */}
                {noteImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrevImage();
                    }}
                    className={cn(
                      "absolute left-4 sm:left-8 inset-y-0 my-auto w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 active:scale-90 text-white border border-white/18 flex items-center justify-center transition-[transform,opacity,background-color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shadow-lg z-20",
                      lightboxPresence.isExiting && "opacity-0 scale-90 pointer-events-none"
                    )}
                    title="Ảnh trước (Phím Mũi tên trái)"
                  >
                    <SFChevronLeft size={18} />
                  </button>
                )}

                <div
                  className={cn(
                    "relative flex items-center justify-center max-w-full max-h-full will-change-[transform,opacity]",
                    lightboxPresence.isExiting
                      ? "apple-lightbox-stage-exit pointer-events-none"
                      : "apple-lightbox-stage-enter pointer-events-auto"
                  )}
                  onWheel={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const delta = e.deltaY < 0 ? 0.2 : -0.2;
                    setLightboxZoom((z) => {
                      const next = Math.min(4, Math.max(0.5, +(z + delta).toFixed(2)));
                      if (next <= 1) {
                        setLightboxPan({ x: 0, y: 0 });
                      }
                      return next;
                    });
                  }}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      if (liveTextInteractive) return;
                      e.stopPropagation();
                      handleToggleDoubleZoom();
                    }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return; // Only left mouse button
                      if (liveTextInteractive) {
                        // Allow native drag-to-select on LiveTextOverlay spans without hijacking pan
                        return;
                      }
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
                    style={{
                      transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
                      cursor: liveTextInteractive
                        ? 'text'
                        : lightboxZoom > 1
                        ? isLightboxPanning
                          ? 'grabbing'
                          : 'grab'
                        : 'zoom-in',
                      transition: isLightboxPanning
                        ? 'none'
                        : 'transform var(--motion-duration-popover) var(--motion-ease-spring)',
                    }}
                    className="relative inline-flex items-center justify-center rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,0.85),0_4px_16px_rgba(0,0,0,0.5)] border border-white/15 will-change-transform overflow-hidden"
                  >
                    <img
                      ref={lightboxImgRef}
                      src={toSafeMediaUrl(activeImg.url)}
                      alt={activeImg.name || 'Ảnh chi tiết'}
                      draggable={false}
                      onError={(e) => {
                        // Self-Healing: Nếu url bị lỗi (ví dụ blob URL hết hạn sau khi F5),
                        // tự động tìm ảnh thay thế từ noteImages dạng base64 dataUrl
                        const imgEl = e.currentTarget;
                        const fallback = noteImages.find(
                          (item) => (item.id === activeImg.id || item.name === activeImg.name) && item.url?.startsWith('data:image/')
                        );
                        const safeFallbackUrl = toSafeMediaUrl(fallback?.url);
                        if (safeFallbackUrl) {
                          imgEl.src = safeFallbackUrl;
                        }
                      }}
                      className="block w-auto h-auto max-h-[calc(100dvh-212px)] max-w-[90vw] object-contain select-none pointer-events-none"
                    />
                    <LiveTextOverlay
                      imageId={activeImg.id}
                      imageUrl={activeImg.url}
                      imageRef={lightboxImgRef}
                      enabled={liveTextEnabled}
                      highlightAll={liveTextHighlightAll}
                      retryToken={liveTextRetryToken}
                      onStatusChange={setLiveTextStatus}
                    />
                  </div>
                </div>

                {/* Next Image Chevron */}
                {noteImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNextImage();
                    }}
                    className={cn(
                      "absolute right-4 sm:right-8 inset-y-0 my-auto w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 active:scale-90 text-white border border-white/18 flex items-center justify-center transition-[transform,opacity,background-color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shadow-lg z-20",
                      lightboxPresence.isExiting && "opacity-0 scale-90 pointer-events-none"
                    )}
                    title="Ảnh kế tiếp (Phím Mũi tên phải)"
                  >
                    <SFChevronRight size={18} />
                  </button>
                )}
              </main>

              {/* Apple macOS Preview / Photos Side Inspector for Live Text & Smart Entities */}
              {!isEditingImage && ocrPanelPresence.shouldRender && liveTextHasText && (
                <OcrSideInspector
                  isExiting={ocrPanelPresence.isExiting}
                  liveTextStatus={liveTextStatus}
                  liveTextScanning={liveTextScanning}
                  liveTextCopied={liveTextCopied}
                  ocrInspectorTab={ocrInspectorTab}
                  onChangeTab={setOcrInspectorTab}
                  ocrSearchQuery={ocrSearchQuery}
                  onChangeSearchQuery={setOcrSearchQuery}
                  ocrTextViewMode={ocrTextViewMode}
                  onToggleTextViewMode={() =>
                    setOcrTextViewMode((m) => (m === 'lines' ? 'edit' : 'lines'))
                  }
                  ocrDraftText={ocrDraftText}
                  onChangeDraftText={setOcrDraftText}
                  copiedOcrKey={copiedOcrKey}
                  onCopySnippet={handleCopyOcrSnippet}
                  onCopyAllText={async () => {
                    const content = (ocrDraftText || liveTextStatus.fullText || '').trim();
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
                  onInsertIntoActiveNote={handleInsertOcrIntoActiveNote}
                  onRetryScan={() => setLiveTextRetryToken((t) => t + 1)}
                  onClose={() => setShowOcrPanel(false)}
                />
              )}
              </div>

              {/* Direct On-Screen Apple Liquid Glass Live Text Quick Actions Dock */}
              {liveTextHasText && !showOcrPanel && (() => {
                const quickChips = liveTextStatus.smartChips || [];
                const MAX_INLINE_CHIPS = 3;
                const visibleChips = quickChips.slice(0, MAX_INLINE_CHIPS);
                const hiddenChipsCount = Math.max(0, quickChips.length - visibleChips.length);
                return (
                  <div
                    data-testid="ocr-inline-quick-bar"
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "w-fit max-w-[min(94vw,860px)] flex flex-col sm:flex-row sm:items-center gap-1.5 p-1.5 mb-2 rounded-[22px] sm:rounded-full bg-[#1c1c1e] border border-white/[0.15] shadow-[0_14px_40px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 transition-[transform,opacity] duration-popover ease-spring",
                      lightboxPresence.isExiting
                        ? "translate-y-4 opacity-0 scale-95 pointer-events-none"
                        : "translate-y-0 opacity-100 scale-100"
                    )}
                  >
                    {visibleChips.length > 0 && (
                      <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-full">
                        {visibleChips.map((chip) => {
                          const copyKey = `inline-${chip.type}-${chip.value}`;
                          const isCopied = copiedOcrKey === copyKey;
                          if (chip.type === 'url') {
                            const safeUrl = toSafeHttpHref(chip.value);
                            if (!safeUrl) return null;
                            return (
                              <div
                                key={copyKey}
                                className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.2] shrink-0 transition-[border-color,background-color] duration-150"
                              >
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="group/link h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/92 hover:bg-white/[0.14] active:scale-[0.98] transition-[transform,background-color] duration-150 ease-spring"
                                  title={`Mở ${chip.value}`}
                                >
                                  <SFLink size={12} className="text-[#64D2FF] shrink-0" />
                                  <span className="max-w-[152px] truncate">{chip.label}</span>
                                  <SFArrowUpRight size={10} className="text-white/50 group-hover/link:text-[#64D2FF] group-hover/link:translate-x-[1px] group-hover/link:-translate-y-[1px] transition-[transform,color] duration-150 shrink-0" />
                                </a>
                                <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.14] shrink-0" />
                                <button
                                  type="button"
                                  onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép link ${chip.label}!`)}
                                  className={cn(
                                    "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0",
                                    isCopied
                                      ? "bg-[#30D158]/20 text-[#30D158]"
                                      : "text-white/70 hover:text-white hover:bg-white/[0.14]"
                                  )}
                                  title="Sao chép liên kết"
                                  aria-label={`Sao chép liên kết ${chip.label}`}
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
                                className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.2] shrink-0 transition-[border-color,background-color] duration-150"
                              >
                                <a
                                  href={`mailto:${encodeURIComponent(chip.value.trim())}`}
                                  className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/92 hover:bg-white/[0.14] active:scale-[0.98] transition-[transform,background-color] duration-150 ease-spring"
                                  title={`Gửi email tới ${chip.value}`}
                                >
                                  <SFEnvelope size={12} className="text-white/75 shrink-0" />
                                  <span className="max-w-[160px] truncate">{chip.label}</span>
                                </a>
                                <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.14] shrink-0" />
                                <button
                                  type="button"
                                  onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép email ${chip.value}!`)}
                                  className={cn(
                                    "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0",
                                    isCopied
                                      ? "bg-[#30D158]/20 text-[#30D158]"
                                      : "text-white/70 hover:text-white hover:bg-white/[0.14]"
                                  )}
                                  title="Sao chép email"
                                  aria-label={`Sao chép email ${chip.value}`}
                                >
                                  {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                                </button>
                              </div>
                            );
                          }
                          if (chip.type === 'phone') {
                            const zaloUrl = buildSafeZaloUrl(chip.value);
                            const showZaloChip = Boolean(zaloUrl) && isZaloEligiblePhone(chip.value) && !hiddenZaloPhones.has(normalizePhoneKey(chip.value));
                            return (
                              <div
                                key={copyKey}
                                className="inline-flex items-center h-8 p-[3px] gap-0.5 rounded-full bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.2] shrink-0 transition-[border-color,background-color] duration-150"
                              >
                                <a
                                  href={`tel:${chip.value.replace(/[^\d+*#]/g, '')}`}
                                  className="h-full pl-2.5 pr-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-white/92 hover:bg-white/[0.14] active:scale-[0.98] transition-[transform,background-color] duration-150 ease-spring"
                                  title={`Gọi ${chip.label}`}
                                >
                                  <SFPhone size={12} className="text-[#30D158] shrink-0" />
                                  <span className="whitespace-nowrap">{chip.label}</span>
                                </a>
                                <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.14] shrink-0" />
                                {showZaloChip && (
                                  <a
                                    href={zaloUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="w-[26px] h-[26px] rounded-full inline-flex items-center justify-center hover:bg-[#0068FF]/25 active:scale-90 transition-[transform,background-color] duration-150 ease-spring shrink-0"
                                    title={`Mở Zalo ${chip.label}`}
                                    aria-label={`Mở Zalo ${chip.label}`}
                                  >
                                    <ZaloLogo size={17} className="rounded-[4.5px] shadow-[0_1px_4px_rgba(0,104,255,0.45)]" />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép SĐT ${chip.label}!`)}
                                  className={cn(
                                    "w-[26px] h-[26px] rounded-full inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0",
                                    isCopied
                                      ? "bg-[#30D158]/20 text-[#30D158]"
                                      : "text-white/70 hover:text-white hover:bg-white/[0.14]"
                                  )}
                                  title="Sao chép SĐT"
                                  aria-label={`Sao chép SĐT ${chip.label}`}
                                >
                                  {isCopied ? <SFCheckmark size={11.5} /> : <SFSquareOnSquare size={11.5} />}
                                </button>
                              </div>
                            );
                          }
                          return (
                            <button
                              key={copyKey}
                              type="button"
                              onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép ${chip.label}!`)}
                              className="h-8 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.10] text-[12px] font-medium tabular-nums text-white/92 inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                              title={`Bấm để sao chép ${chip.label}`}
                            >
                              {chip.type === 'store' && <SFBuilding2 size={11.5} className="text-[#64D2FF] shrink-0" />}
                              <span className="whitespace-nowrap">{chip.label}</span>
                              {isCopied && <SFCheckmark size={11.5} className="text-[#30D158] shrink-0" />}
                            </button>
                          );
                        })}

                        {hiddenChipsCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setOcrInspectorTab('entities');
                              setShowOcrPanel(true);
                            }}
                            className="h-8 px-2.5 rounded-full bg-white/[0.10] hover:bg-white/[0.18] border border-white/[0.12] text-[11.5px] font-semibold tabular-nums text-white/90 inline-flex items-center shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                            title={`Xem thêm ${hiddenChipsCount} mục trong bảng Live Text`}
                            aria-label={`Xem thêm ${hiddenChipsCount} mục`}
                          >
                            +{hiddenChipsCount}
                          </button>
                        )}
                      </div>
                    )}

                    {visibleChips.length > 0 && (
                      <span className="hidden sm:block w-px h-5 bg-white/[0.14] mx-0.5 shrink-0" />
                    )}

                    {/* Pinned Primary Actions - never clipped or scrolled off-screen */}
                    <div
                      className={cn(
                        "flex items-center justify-end gap-1.5 shrink-0",
                        visibleChips.length > 0 && "pt-1.5 border-t border-white/[0.10] sm:pt-0 sm:border-t-0"
                      )}
                    >
                      <button
                        type="button"
                        onClick={async () => {
                          const content = (ocrDraftText || liveTextStatus.fullText || '').trim();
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
                        className="h-8 px-3.5 rounded-full bg-[#0A84FF] hover:bg-[#1a8dff] shadow-[0_2px_10px_rgba(10,132,255,0.35),inset_0_1px_0_rgba(255,255,255,0.22)] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                        title="Sao chép toàn bộ văn bản trong ảnh"
                      >
                        {liveTextCopied ? <SFCheckmark size={11.5} /> : <SFDocumentOnDocument size={11.5} />}
                        <span>{liveTextCopied ? 'Đã chép' : 'Chép chữ'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleInsertOcrIntoActiveNote}
                        className="h-8 px-3 rounded-full bg-white/[0.12] hover:bg-white/[0.20] border border-white/[0.14] text-white/95 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                        title="Chèn trực tiếp văn bản vào ghi chú hiện tại"
                      >
                        <SFPlus size={11.5} />
                        <span>Chèn Note</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Bottom Floating Pill - Apple Liquid Glass Zoom Controls, Counter & Live Text Hint */}
              <footer
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "flex items-center gap-1 h-[38px] px-1.5 rounded-full bg-[#1c1c1e] border border-white/15 shadow-[0_14px_40px_rgba(0,0,0,0.52),inset_0_1px_0.5px_rgba(255,255,255,0.18)] text-white font-sans antialiased shrink-0 z-20 transition-[transform,opacity] duration-popover ease-spring",
                  lightboxPresence.isExiting
                    ? "translate-y-4 opacity-0 scale-95 pointer-events-none"
                    : "translate-y-0 opacity-100 scale-100"
                )}
              >
                <button
                  type="button"
                  onClick={handleZoomOutLightbox}
                  aria-label="Thu nhỏ"
                  className="w-7 h-7 rounded-full hover:bg-white/14 active:scale-90 text-white/80 hover:text-white flex items-center justify-center transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer"
                  title="Thu nhỏ (-)"
                >
                  <SFMinus size={11.5} />
                </button>

                <button
                  type="button"
                  onClick={handleResetLightboxZoom}
                  className={cn(
                    "min-w-[46px] h-7 px-2 rounded-full active:scale-95 transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer font-sans text-[12px] font-semibold tabular-nums tracking-[-0.01em]",
                    lightboxZoom !== 1
                      ? "text-[#5AC8FA] bg-[#0A84FF]/16 hover:bg-[#0A84FF]/26"
                      : "text-white/92 hover:bg-white/14"
                  )}
                  title="Tỉ lệ ban đầu 100% (Phím 0 hoặc nhấp đúp)"
                >
                  {Math.round(lightboxZoom * 100)}%
                </button>

                <button
                  type="button"
                  onClick={handleZoomInLightbox}
                  aria-label="Phóng to"
                  className="w-7 h-7 rounded-full hover:bg-white/14 active:scale-90 text-white/80 hover:text-white flex items-center justify-center transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer"
                  title="Phóng to (+)"
                >
                  <SFPlus size={11.5} />
                </button>

                {liveTextInteractive && liveTextHasText && (
                  <>
                    <span className="hidden md:inline-block w-px h-4 bg-white/15 mx-1.5" />
                    <span className="hidden md:inline-flex items-center gap-1.5 font-sans text-[12px] font-medium tracking-[-0.01em] text-white/80 pr-2.5 select-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] shadow-[0_0_6px_rgba(48,209,88,0.65)] shrink-0" />
                      Kéo chọn chữ · Nhấp đúp để chép dòng
                    </span>
                  </>
                )}

                {noteImages.length > 1 && (
                  <>
                    <span className="w-px h-4 bg-white/15 mx-1" />
                    <span className="font-sans text-[12px] font-medium tabular-nums tracking-[-0.01em] text-white/75 pr-2 select-none">
                      {currentImageIndex + 1} / {noteImages.length}
                    </span>
                  </>
                )}
              </footer>
            </div>,
            document.body
          );
        })()}

      {/* ─────────────────── Apple QuickLook File Preview Modal ─────────────────── */}
      <FilePreviewLightbox
        isOpen={Boolean(filePreviewModal)}
        currentFilePreview={currentFilePreview}
        isPreviewFullscreen={isPreviewFullscreen}
        isPreviewLoading={isPreviewLoading}
        isSwitchingExcelSheet={isSwitchingExcelSheet}
        previewBlobUrl={previewBlobUrl}
        previewTextContent={previewTextContent}
        officePreview={officePreview}
        onClose={() => {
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
          void loadExcelSheetOnDemand(
            officePreview,
            idx,
            currentFilePreview?.name || 'workbook.xlsx',
            controller.signal
          )
            .then((updated) => {
              if (controller.signal.aborted) return;
              setOfficePreview((prev) => {
                if (!prev || prev.kind !== 'excel') return updated;
                return {
                  ...updated,
                  loadedSheets: {
                    ...prev.loadedSheets,
                    ...updated.loadedSheets,
                  },
                };
              });
            })
            .catch((err: unknown) => {
              if (err instanceof DOMException && err.name === 'AbortError') return;
              console.error('Lỗi khi chuyển trang tính Excel:', err);
            })
            .finally(() => {
              if (excelSheetAbortRef.current === controller) {
                excelSheetAbortRef.current = null;
                setIsSwitchingExcelSheet(false);
              }
            });
        }}
        onEditImage={(image) => {
          setLightboxImage(image);
          setIsEditingImage(true);
        }}
        onDeleteFile={handleDeleteFileFromPreview}
      />

      {/* ────────────────── Apple Markup Image Editor Modal (Lazy-loaded, kept mounted for exit animation) ────────────────── */}
      {(lightboxImage || lastLightboxImageRef.current) && hasOpenedImageEditor && (
        <React.Suspense fallback={null}>
          <ImageEditorModal
            isOpen={isEditingImage}
            onClose={() => setIsEditingImage(false)}
            image={(lightboxImage || lastLightboxImageRef.current)!}
            onSave={handleSaveEditedImage}
          />
        </React.Suspense>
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
