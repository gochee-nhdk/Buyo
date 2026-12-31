import { purgeAppShellCaches } from '@/lib/swUpdate';
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useDeferredValue } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { createPortal } from 'react-dom';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  SFSquareGrid2x2Fill,
  SFShippingboxFill,
  SFGearshapeFill,
  SFLine3Horizontal,
  SFTablecells,
  SFArrowDownDocument,
  SFMoonFill,
  SFSunMaxFill,
  AppleNotesBadge,
} from '@/components/ui/AppleIcon';
import { SFLock, SFExclamationmarkTriangleFill } from 'sf-symbols-lib';
import {
  GlobalInlineSearch,
  type GlobalInlineSearchHandle,
} from '@/components/ui/GlobalInlineSearch';

const loadCommandPalette = () =>
  import('@/components/ui/command-palette').then((m) => ({ default: m.CommandPalette }));
const loadExcelImportModal = () =>
  import('@/components/excel/ExcelImportModal').then((m) => ({ default: m.ExcelImportModal }));
const loadQuickNoteWindow = () =>
  import('@/components/notes/QuickNoteWindow').then((m) => ({ default: m.QuickNoteWindow }));
const loadPurchaseOrdersPage = () =>
  import('@/features/po/PurchaseOrdersPage').then((m) => ({ default: m.PurchaseOrdersPage }));
const prefetchPurchaseOrdersPage = loadPurchaseOrdersPage;
const loadSettingsPage = () =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }));
const prefetchSettingsPage = loadSettingsPage;

import { UnifiedWorkspacePage } from '@/features/workspace/UnifiedWorkspacePage';

const CommandPalette = React.lazy(loadCommandPalette);
const ExcelImportModal = React.lazy(loadExcelImportModal);
const QuickNoteWindow = React.lazy(loadQuickNoteWindow);
const PurchaseOrdersPage = React.lazy(loadPurchaseOrdersPage);
const SettingsPage = React.lazy(loadSettingsPage);
import { shouldPrefetchStartupChunks } from '@/lib/preloadPolicy';
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { toggleThemeWithIris } from '@/lib/themeTransition';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { SETTINGS_RESTORED_EVENT } from '@/lib/backupConstants';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { SidebarToggleButton } from '@/components/ui/SidebarToggleButton';
import { motionTokens, useReducedMotion } from '@/lib/motion';
import { useSidebarMotion } from '@/lib/sidebarMotion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { useSecurityStore } from '@/stores/security-store';
const LocalLockScreen = React.lazy(() =>
  import('@/components/security/LocalLockScreen').then((m) => ({ default: m.LocalLockScreen }))
);
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { cn } from '@/lib/utils';
import { persistentStorage, type StorageHealthLevel } from '@/services/storage/persistentStorage';
import { autoBackupManager, trimAutoSnapshots } from '@/services/autoBackupManager';

const navItems = [
  { to: '/', label: 'Bàn làm việc', icon: <SFSquareGrid2x2Fill size={16} /> },
  { to: '/purchase-orders', label: 'Quản lý PO', icon: <SFShippingboxFill size={16} /> },
  { to: '/settings', label: 'Cài đặt', icon: <SFGearshapeFill size={16} /> },
];

const PAGE_TITLES: Record<string, string> = {
  '/': 'Bàn làm việc',
  '/purchase-orders': 'Quản lý PO',
  '/settings': 'Cài đặt',
};

const isApplePlatform = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform);
};

type RouteSkeletonVariant = 'workspace' | 'po' | 'settings';

/** Borderless Apple 2027 grouped-inset skeleton matching SettingsPage geometry 1:1 */
const RouteMountSkeleton: React.FC<{ variant?: RouteSkeletonVariant }> = ({ variant = 'workspace' }) => {
  if (variant === 'settings') {
    const bar = 'bg-black/[0.055] dark:bg-white/[0.065]';
    const barSoft = 'bg-black/[0.04] dark:bg-white/[0.045]';
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Đang tải Cài đặt"
        className="w-full pb-[calc(env(safe-area-inset-bottom,0px)+8rem)] page-glide-enter"
      >
        {/* Left-aligned segmented rail matching SettingsPage sticky header 1:1 */}
        <div className="-mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 py-2.5">
          <div className="max-w-4xl mx-auto flex items-center justify-start py-1.5 pl-1">
            <div className="apple-skeleton-surface h-[42px] w-full max-w-[660px] rounded-full bg-white dark:bg-[#1c1c1e] p-1 flex items-center gap-1">
              <div className="h-full w-[108px] shrink-0 rounded-full bg-black/[0.06] dark:bg-white/[0.1]" />
              {['w-20', 'w-16', 'w-16', 'w-16', 'w-[72px]'].map((width, idx) => (
                <div
                  key={idx}
                  className={`h-3 ${width} mx-2.5 rounded-full ${barSoft} hidden sm:block`}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="max-w-4xl mx-auto mt-6 space-y-5">
          {/* Primary Apple System Settings grouped inset surface */}
          <div className="apple-skeleton-surface rounded-[22px] bg-white dark:bg-[#1c1c1e]">
            <div className="flex items-center gap-3.5 px-5 sm:px-6 py-5 border-b border-black/[0.045] dark:border-white/[0.055]">
              <div className={`w-10 h-10 rounded-[12px] shrink-0 ${bar}`} />
              <div className="space-y-2 flex-1 min-w-0">
                <div className={`h-4 w-44 max-w-[55%] rounded-full ${bar}`} />
                <div className={`h-3 w-72 max-w-[82%] rounded-full ${barSoft}`} />
              </div>
              <div className={`hidden sm:block h-8 w-24 rounded-full shrink-0 ${bar}`} />
            </div>

            <div>
              {[
                { title: 'w-40', sub: 'w-64', pill: 'w-20' },
                { title: 'w-32', sub: 'w-56', pill: 'w-11' },
                { title: 'w-48', sub: 'w-72', pill: 'w-24' },
                { title: 'w-36', sub: 'w-52', pill: 'w-11' },
              ].map((row, idx, arr) => (
                <div
                  key={idx}
                  className="relative flex items-center gap-3.5 px-5 sm:px-6 py-4"
                >
                  <div className={`w-9 h-9 rounded-[11px] shrink-0 ${barSoft}`} />
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className={`h-3.5 ${row.title} max-w-[55%] rounded-full ${bar}`} />
                    <div className={`h-2.5 ${row.sub} max-w-[80%] rounded-full ${barSoft}`} />
                  </div>
                  <div className={`h-7 ${row.pill} rounded-full shrink-0 ${barSoft}`} />
                  {idx < arr.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-[70px] sm:left-[74px] right-5 sm:right-6 h-px bg-black/[0.045] dark:bg-white/[0.055]"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Secondary compact grouped card */}
          <div className="apple-skeleton-surface rounded-[22px] bg-white dark:bg-[#1c1c1e] px-5 sm:px-6 py-4.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 flex-1 min-w-0">
              <div className={`w-9 h-9 rounded-[11px] shrink-0 ${barSoft}`} />
              <div className="space-y-2 flex-1 min-w-0">
                <div className={`h-3.5 w-36 max-w-[50%] rounded-full ${bar}`} />
                <div className={`h-2.5 w-60 max-w-[75%] rounded-full ${barSoft}`} />
              </div>
            </div>
            <div className={`h-8 w-28 rounded-full shrink-0 ${bar}`} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={variant === 'po' ? 'Đang tải Quản lý PO' : 'Đang tải Bàn làm việc'}
      className="max-w-[1440px] mx-auto pt-4 sm:pt-5 lg:pt-6 space-y-4 page-glide-enter"
    >
      {/* Borderless KPI summary cards with internal content rhythm */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="h-[88px] rounded-[20px] bg-white dark:bg-[#1c1c1e] p-4 flex flex-col justify-between"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="h-3 w-20 rounded-full apple-skeleton-shimmer opacity-65" />
              <div className="w-6 h-6 rounded-[8px] apple-skeleton-shimmer opacity-70" />
            </div>
            <div className="h-5 w-16 rounded-full apple-skeleton-shimmer" />
          </div>
        ))}
      </div>

      {/* Filter pill bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="h-[40px] w-full max-w-[420px] rounded-full bg-white dark:bg-[#1c1c1e] p-1 flex items-center gap-1.5">
          <div className="h-full w-24 rounded-full apple-skeleton-shimmer" />
          <div className="h-3 w-16 mx-2 rounded-full apple-skeleton-shimmer opacity-55" />
          <div className="h-3 w-16 mx-2 rounded-full apple-skeleton-shimmer opacity-55 hidden sm:block" />
          <div className="h-3 w-14 mx-2 rounded-full apple-skeleton-shimmer opacity-55 hidden md:block" />
        </div>
        <div className="hidden sm:block h-[40px] w-56 rounded-full bg-white dark:bg-[#1c1c1e] p-1">
          <div className="h-full w-full rounded-full apple-skeleton-shimmer opacity-60" />
        </div>
      </div>

      {/* Borderless data surface with alternating tonal rows */}
      <div className="rounded-[22px] bg-white dark:bg-[#1c1c1e] p-4 sm:p-5 space-y-2.5">
        <div className="grid grid-cols-12 gap-3 px-3 py-2">
          <div className="col-span-4 h-3 rounded-full apple-skeleton-shimmer opacity-50" />
          <div className="col-span-3 h-3 rounded-full apple-skeleton-shimmer opacity-45" />
          <div className="col-span-3 h-3 rounded-full apple-skeleton-shimmer opacity-45 hidden sm:block" />
          <div className="col-span-2 h-3 rounded-full apple-skeleton-shimmer opacity-45 hidden sm:block" />
        </div>
        {[0, 1, 2, 3, 4].map((rowIdx) => (
          <div
            key={rowIdx}
            className={`grid grid-cols-12 items-center gap-3 rounded-[14px] px-3 py-3.5 ${
              rowIdx % 2 === 1 ? 'bg-black/[0.02] dark:bg-white/[0.025]' : ''
            }`}
          >
            <div className="col-span-6 sm:col-span-4 flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-[10px] shrink-0 apple-skeleton-shimmer opacity-75" />
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="h-3.5 w-4/5 rounded-full apple-skeleton-shimmer" />
                <div className="h-2.5 w-1/2 rounded-full apple-skeleton-shimmer opacity-55" />
              </div>
            </div>
            <div className="col-span-4 sm:col-span-3 h-3 rounded-full apple-skeleton-shimmer opacity-65" />
            <div className="col-span-3 h-6 w-20 rounded-full apple-skeleton-shimmer opacity-60 hidden sm:block" />
            <div className="col-span-2 h-3 w-3/4 ml-auto rounded-full apple-skeleton-shimmer opacity-70 hidden sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
};

export const AppShell: React.FC = () => {
  const isMac = isApplePlatform();
  const lowPowerMode = useUiStore((state) => state.lowPowerMode);
  const reducedMotion = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const {
    shouldRender: shouldRenderMobileMenu,
    isExiting: isMobileMenuClosing,
  } = useAnimatedPresence(mobileMenuOpen, motionTokens.duration.sidebar);
  const mobileMenuMotionRootRef = useRef<HTMLDivElement>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileMenuCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMenuFocusRef = useRef(false);
  const { capture: captureMobileMenuMotion, cancel: cancelMobileMenuMotion } =
    useSidebarMotion(mobileMenuMotionRootRef, mobileMenuOpen, reducedMotion);
  const handleOpenMobileMenu = useCallback(() => {
    captureMobileMenuMotion();
    mobileMenuFocusRef.current = true;
    setMobileMenuOpen(true);
  }, [captureMobileMenuMotion]);
  useLayoutEffect(() => {
    if (!mobileMenuFocusRef.current) return;
    mobileMenuFocusRef.current = false;
    const button = mobileMenuOpen ? mobileMenuCloseRef.current : mobileMenuTriggerRef.current;
    button?.focus({ preventScroll: true });
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    return acquireBodyScrollLock();
  }, [mobileMenuOpen]);
  // The portal is modal on touch devices. The persistent opener/close refs
  // already own initial and return focus; use the shared stack-aware Tab trap.
  useDialogA11y({
    active: mobileMenuOpen, isExiting: isMobileMenuClosing, containerRef: mobileMenuMotionRootRef,
    lockScroll: false, initialFocus: false, restoreFocus: false, closeOnEsc: false,
  });

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [hasOpenedCommandPalette, setHasOpenedCommandPalette] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const inlineSearchRef = useRef<GlobalInlineSearchHandle>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [hasOpenedImportModal, setHasOpenedImportModal] = useState(false);
  const isNoteOpen = useNoteStore((state) => state.isOpen);
  const [hasOpenedQuickNote, setHasOpenedQuickNote] = useState(false);

  const openCommandPalette = useCallback((seedQuery?: string) => {
    void loadCommandPalette().catch(() => {});
    if (typeof seedQuery === 'string') {
      setGlobalSearchQuery(seedQuery);
    }
    inlineSearchRef.current?.closeDropdown();
    setHasOpenedCommandPalette(true);
    setCommandPaletteOpen(true);
  }, []);

  const handleGlobalSearchShortcut = useCallback(() => {
    if (commandPaletteOpen) {
      setCommandPaletteOpen(false);
      return;
    }
    if (inlineSearchRef.current?.isFocused()) {
      openCommandPalette(globalSearchQuery);
      return;
    }
    inlineSearchRef.current?.focus();
  }, [commandPaletteOpen, globalSearchQuery, openCommandPalette]);

  const openImportModal = useCallback(() => {
    void loadExcelImportModal().catch(() => {});
    setHasOpenedImportModal(true);
    setImportModalOpen(true);
  }, []);

  useEffect(() => {
    if (isNoteOpen && !hasOpenedQuickNote) {
      setHasOpenedQuickNote(true);
    }
  }, [isNoteOpen, hasOpenedQuickNote]);

  // Only warm shared, frequently used tools during genuine browser idle.
  // PO, Settings and Excel are loaded on navigation/hover/focus, never by
  // a speculative five-chunk startup burst.
  useEffect(() => {
    if (typeof window === 'undefined' || !('requestIdleCallback' in window)) return;
    const canPrefetch = () => shouldPrefetchStartupChunks({
      lowPowerMode,
      hidden: document.visibilityState === 'hidden' || useSecurityStore.getState().isLocked,
      connection: (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    });
    if (!canPrefetch()) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;

    const scheduleNext = (fn: () => void, delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(() => {
        timerId = null;
        if (cancelled) return;
        if ('requestIdleCallback' in window) {
          idleId = window.requestIdleCallback((deadline) => {
            idleId = null;
            if (cancelled || !canPrefetch()) return;
            if (deadline.timeRemaining() < 8) {
              scheduleNext(fn, 500);
              return;
            }
            fn();
          });
        } else {
          fn();
        }
      }, delayMs);
    };

    const loaders: Array<{ load: () => Promise<unknown>; gapMs: number }> = [
      { load: loadQuickNoteWindow, gapMs: 320 },
      { load: loadCommandPalette, gapMs: 380 },
    ];

    const runStep = (index: number) => {
      if (cancelled || index >= loaders.length || !canPrefetch()) return;
      const { load, gapMs } = loaders[index];
      void Promise.resolve()
        .then(() => load())
        .catch(() => {})
        .finally(() => {
          if (!cancelled && index + 1 < loaders.length) {
            scheduleNext(() => runStep(index + 1), gapMs);
          }
        });
    };

    scheduleNext(() => runStep(0), 1200);

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
      if (idleId !== null && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [lowPowerMode]);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fm_sidebar_collapsed');
      if (saved !== null) return saved === 'true';
    } catch {
      // Ignore storage access errors in restricted/private browser contexts
    }
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1024) {
      return true;
    }
    return false;
  });

  const sidebarMotionRootRef = useRef<HTMLDivElement>(null);
  const { capture: captureSidebarMotion, cancel: cancelSidebarMotion } =
    useSidebarMotion(sidebarMotionRootRef, !isSidebarCollapsed, reducedMotion);
  const toggleSidebar = useCallback(() => {
    captureSidebarMotion();
    setIsSidebarCollapsed((prev) => !prev);
  }, [captureSidebarMotion]);

  // Persist after the visual state commit, rather than blocking the click/updater.
  useEffect(() => {
    const persist = () => {
      try { localStorage.setItem('fm_sidebar_collapsed', String(isSidebarCollapsed)); } catch { /* restricted storage */ }
    };
    const timer = window.setTimeout(persist, motionTokens.duration.sidebar);
    window.addEventListener('pagehide', persist);
    return () => { window.clearTimeout(timer); window.removeEventListener('pagehide', persist); };
  }, [isSidebarCollapsed]);

  useEffect(() => {
    const handleSettingsRestored = (event: Event) => {
      const detail = (event as CustomEvent<{ sidebarCollapsed?: boolean }>).detail;
      if (typeof detail?.sidebarCollapsed === 'boolean') {
        captureSidebarMotion();
        setIsSidebarCollapsed(detail.sidebarCollapsed);
        return;
      }
      try {
        const saved = localStorage.getItem('fm_sidebar_collapsed');
        if (saved !== null) { captureSidebarMotion(); setIsSidebarCollapsed(saved === 'true'); }
      } catch {
        // Ignore storage read errors
      }
    };
    window.addEventListener(SETTINGS_RESTORED_EVENT, handleSettingsRestored);
    return () => window.removeEventListener(SETTINGS_RESTORED_EVENT, handleSettingsRestored);
  }, [captureSidebarMotion]);

  const theme = useUiStore((state) => state.theme);

  const toggleNote = useNoteStore((state) => state.toggleNote);
  // Count only text notes (excluding To-do checklists) to stay 100% consistent with QuickNoteFloatingButton badge
  const notesCount = useNoteStore((state) =>
    state.notes.reduce((acc, n) => (n.noteType !== 'checklist' ? acc + 1 : acc), 0)
  );
  const poUrgentCount = usePOStore((state) => state.urgentCount);

  const {
    isLockEnabled,
    isLocked,
    autoLockMinutes,
    lockNow,
    recordActivity,
    checkAutoLock,
  } = useSecurityStore(
    useShallow((state) => ({
      isLockEnabled: state.isLockEnabled,
      isLocked: state.isLocked,
      autoLockMinutes: state.autoLockMinutes,
      lockNow: state.lockNow,
      recordActivity: state.recordActivity,
      checkAutoLock: state.checkAutoLock,
    }))
  );

  const location = useLocation();
  const navigate = useNavigate();
  const mainRef = useRef<HTMLElement>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const lastStorageWarnLevelRef = useRef<StorageHealthLevel>('ok');
  const lastStorageCheckAtRef = useRef<number>(0);

  // Global automatic storage quota watcher (alerts at >= 80%, auto-trims old snapshots at >= 90%)
  useEffect(() => {
    if (typeof window === 'undefined' || !navigator.storage?.estimate) return;
    let cancelled = false;

    const checkStorageQuota = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastStorageCheckAtRef.current < 5 * 60 * 1000) return;
      lastStorageCheckAtRef.current = now;
      try {
        const status = await persistentStorage.getStatus();
        if (cancelled) return;
        const level = status.healthLevel ?? 'ok';
        if (level === 'ok') {
          lastStorageWarnLevelRef.current = 'ok';
          return;
        }
        if (level === lastStorageWarnLevelRef.current) return;
        lastStorageWarnLevelRef.current = level;

        const usedLabel = persistentStorage.formatBytes(status.usageBytes);
        const quotaLabel = persistentStorage.formatBytes(status.quotaBytes);
        const pct = status.usagePercent ?? 80;

        if (level === 'critical') {
          void trimAutoSnapshots(1).catch(() => {});
        }

        toast(
          (t) => (
            <div className="flex items-center gap-2.5 text-[13px]">
              <div
                aria-hidden="true"
                className={`shrink-0 flex items-center justify-center w-6 h-6 rounded-full text-white ${
                  level === 'critical' ? 'bg-[#ff3b30]' : 'bg-[#ff9500]'
                }`}
              >
                <SFExclamationmarkTriangleFill size={13} />
              </div>
              <span className="leading-snug font-medium text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
                {level === 'critical'
                  ? `Bộ nhớ trình duyệt gần đầy (${pct}% · ${usedLabel}/${quotaLabel}). Đã tự dọn bản chụp cũ - hãy xuất .buyobackup ngay.`
                  : `Bộ nhớ trình duyệt đã dùng ${pct}% (${usedLabel}/${quotaLabel}). Nên sao lưu .buyobackup hoặc dọn bớt tệp đính kèm cũ.`}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toast.dismiss(t.id);
                  navigate('/settings?tab=backup');
                }}
                className="shrink-0 px-3 py-1 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/26 text-[#0071e3] dark:text-[#409cff] text-[12.5px] font-semibold active:scale-95 transition-[transform,background-color] duration-micro ease-spring transform-gpu cursor-pointer"
              >
                Kiểm tra
              </button>
            </div>
          ),
          {
            id: 'buyo-storage-quota-warning',
            duration: level === 'critical' ? 14000 : 10000,
          }
        );
      } catch {
        // Ignore storage estimate failures in restricted browser modes
      }
    };

    const startupTimer = window.setTimeout(() => {
      void checkStorageQuota(true);
    }, 3000);

    const unsub = autoBackupManager.subscribe((time, syncing) => {
      if (!syncing && time) {
        void checkStorageQuota(false);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(startupTimer);
      unsub();
    };
  }, [navigate]);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const handleScroll = () => {
      const scrolled = el.scrollTop > 12;
      setIsScrolled((prev) => (prev !== scrolled ? scrolled : prev));
    };
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, []);

  // Security: Activity monitor for auto-lock - only active when lock & timer are enabled
  useEffect(() => {
    if (!isLockEnabled || isLocked || autoLockMinutes <= 0) return;

    let lastHandled = 0;
    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastHandled > 30_000) {
        lastHandled = now;
        recordActivity();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkAutoLock();
      }
    };

    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });
    window.addEventListener('scroll', handleUserActivity, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkAutoLock();
      }
    }, 15_000);

    return () => {
      window.removeEventListener('pointerdown', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
      window.removeEventListener('scroll', handleUserActivity);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(interval);
    };
  }, [isLockEnabled, isLocked, autoLockMinutes, recordActivity, checkAutoLock]);

  const deferredPathname = useDeferredValue(location.pathname);
  const deferredSearch = useDeferredValue(location.search);
  const isWorkspaceRoute = location.pathname === '/';
  const isPORoute = location.pathname === '/purchase-orders';
  const isSettingsRoute = location.pathname === '/settings';
  const isWorkspaceVisible = deferredPathname === '/';
  const isPOVisible = deferredPathname === '/purchase-orders';
  const isSettingsVisible = deferredPathname === '/settings';
  const isPrimaryKeepAliveRoute = isWorkspaceVisible || isPOVisible || isSettingsVisible;
  const [hasVisitedWorkspace, setHasVisitedWorkspace] = useState(isWorkspaceRoute);
  const [hasVisitedPO, setHasVisitedPO] = useState(isPORoute);
  const [hasVisitedSettings, setHasVisitedSettings] = useState(isSettingsRoute);
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const prevPathRef = useRef<string>(location.pathname);
  // Freeze each keep-alive route's search string while hidden so React.memo skips 100% of hidden-route renders
  const workspaceSearchRef = useRef<string>(isWorkspaceRoute ? location.search : '');
  const poSearchRef = useRef<string>(isPORoute ? location.search : '');
  const settingsSearchRef = useRef<string>(isSettingsRoute ? location.search : '');
  if (isWorkspaceVisible) workspaceSearchRef.current = deferredSearch;
  if (isPOVisible) poSearchRef.current = deferredSearch;
  if (isSettingsVisible) settingsSearchRef.current = deferredSearch;

  // Mount newly visited primary routes immediately inside startTransition (0ms artificial delay)
  // so switching between Workspace, PO, and Settings never flashes an unnecessary skeleton.
  useEffect(() => {
    if (isWorkspaceRoute && !hasVisitedWorkspace) {
      React.startTransition(() => setHasVisitedWorkspace(true));
      return;
    }
    if (isPORoute && !hasVisitedPO) {
      void prefetchPurchaseOrdersPage().catch(() => {});
      React.startTransition(() => setHasVisitedPO(true));
      return;
    }
    if (isSettingsRoute && !hasVisitedSettings) {
      void prefetchSettingsPage().catch(() => {});
      React.startTransition(() => setHasVisitedSettings(true));
    }
  }, [isWorkspaceRoute, isPORoute, isSettingsRoute, hasVisitedWorkspace, hasVisitedPO, hasVisitedSettings]);

  // Exact uniform sidebar item geometry (h-10 = 40px + gap-1.5 = 6px => 46px stride)
  // Derive index directly from navItems so adding/reordering routes can never desync the sliding pill
  const matchedNavIndex = navItems.findIndex((item) =>
    item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)
  );
  const activeNavIndex = matchedNavIndex >= 0 ? matchedNavIndex : 0;

  const handleCloseMobileMenu = useCallback(() => {
    captureMobileMenuMotion();
    mobileMenuFocusRef.current = true;
    setMobileMenuOpen(false);
  }, [captureMobileMenuMotion]);

  // Synchronize CSS variable --sidebar-width for exact visual centering of toasts & modals
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--sidebar-width',
      isSidebarCollapsed ? '72px' : '228px'
    );
  }, [isSidebarCollapsed]);

  // Save & restore per-route scroll position on the next frame to avoid synchronous layout reflow during sidebar spring launch
  useEffect(() => {
    const el = mainRef.current;
    const prevPath = prevPathRef.current;
    if (!el || prevPath === deferredPathname) return;
    scrollPositionsRef.current[prevPath] = el.scrollTop;
    const nextTop = scrollPositionsRef.current[deferredPathname] ?? 0;
    prevPathRef.current = deferredPathname;
    const rafId = window.requestAnimationFrame(() => {
      el.scrollTo({ top: nextTop, behavior: 'instant' });
      setIsScrolled((prev) => (prev !== (nextTop > 12) ? nextTop > 12 : prev));
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [deferredPathname]);

  // Global Ctrl+K / ⌘K, Ctrl+\, and Alt+N / Ctrl+J listeners (capture phase for reliable IME/browser handling)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) {
        e.preventDefault();
        handleGlobalSearchShortcut();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        if (window.matchMedia?.('(max-width: 767px)').matches) {
          if (mobileMenuOpen) handleCloseMobileMenu();
          else handleOpenMobileMenu();
        } else toggleSidebar();
      }
      // Alt + N (⌥N) or Ctrl + J (⌘J) for Quick Notes
      if ((e.altKey && e.key.toLowerCase() === 'n') || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j')) {
        e.preventDefault();
        toggleNote();
      }
      if (e.key === 'Escape' && mobileMenuOpen) {
        handleCloseMobileMenu();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [toggleNote, toggleSidebar, handleGlobalSearchShortcut, mobileMenuOpen, handleCloseMobileMenu, handleOpenMobileMenu]);

  // Listen for fm:open-import event dispatched from any child page
  useEffect(() => {
    const handleOpenImport = () => openImportModal();
    window.addEventListener('fm:open-import', handleOpenImport);
    return () => window.removeEventListener('fm:open-import', handleOpenImport);
  }, []);


  // Logo click: clear temporary runtime/HTTP caches (preserving IndexedDB & localStorage data) and refresh app
  const handleLogoClick = useCallback(async (e?: React.MouseEvent) => {
    e?.preventDefault();
    toast.loading('Đang làm mới & dọn bộ nhớ tạm...', { id: 'fm-app-refresh' });
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.clear();
      }
      await purgeAppShellCaches();
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
        await Promise.all(
          regs.map(async (r) => {
            await r.update().catch(() => undefined);
            if (r.waiting) {
              r.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          })
        );
      }
    } catch {
      // Proceed with clean reload even if Cache Storage is unavailable
    }
    window.setTimeout(() => {
      if (window.location.pathname === '/') {
        window.location.reload();
      } else {
        window.location.href = '/';
      }
    }, 180);
  }, []);

  useLayoutEffect(() => {
    if (isLocked) {
      cancelSidebarMotion();
      cancelMobileMenuMotion();
      mobileMenuFocusRef.current = false;
      setMobileMenuOpen(false);
    }
  }, [isLocked, cancelSidebarMotion, cancelMobileMenuMotion]);

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 768px)');
    const onDesktop = () => {
      if (!desktop?.matches) return;
      cancelMobileMenuMotion();
      mobileMenuFocusRef.current = false;
      setMobileMenuOpen(false);
    };
    desktop?.addEventListener?.('change', onDesktop);
    return () => desktop?.removeEventListener?.('change', onDesktop);
  }, [cancelMobileMenuMotion]);

  const pageTitle = PAGE_TITLES[location.pathname] ?? 'Buyo';

  // Security: While locked, do NOT render workspace DOM, notes, or tables behind the lock screen
  if (isLocked) {
    return (
      <div className="min-h-[100dvh] h-[100dvh] w-full bg-[#f8f9fc] dark:bg-[#070709] relative overflow-hidden select-none">
        <React.Suspense fallback={null}>
          <LocalLockScreen />
        </React.Suspense>
      </div>
    );
  }

  return (
    <div ref={sidebarMotionRootRef} className="min-h-[100dvh] h-[100dvh] w-full bg-[var(--fm-canvas)] flex flex-col md:flex-row text-[#1d1d1f] dark:text-[#f5f5f7] font-sans antialiased relative overflow-hidden select-none">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] focus:left-[calc(env(safe-area-inset-left,0px)+0.75rem)] focus:z-spotlight focus:px-4 focus:py-2 focus:rounded-full focus:bg-[#0071e3] focus:text-white focus:text-[13px] focus:font-semibold focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white/80"
      >
        Chuyển đến nội dung chính
      </a>
      {/* ─────────────────── Zero-GPU Ambient Canvas Mesh (hidden in Low-Power Mode) ─────────────────── */}

      {/* ─────────────────── visionOS Desktop Sidebar (Image 2) ─────────────────── */}
      <aside
        id="buyo-main-navigation"
        data-sidebar-motion-scope="true"
        className={`hidden md:flex flex-col ${
          isSidebarCollapsed ? 'w-[72px]' : 'w-[228px]'
        } shrink-0 h-full select-none z-30 relative isolate`}
      >
        {/* The decorative surface alone stretches; icons and text remain undistorted. */}
        <div aria-hidden="true" data-sidebar-motion-key="app-surface" data-sidebar-motion-surface="true"
          className="vision-glass-sidebar absolute inset-0 origin-left pointer-events-none -z-10" />

        {/* Workspace Brand Header */}
        <div
          className={`border-b border-black/[0.06] dark:border-white/10 flex items-center ${
            isSidebarCollapsed
              ? 'py-3 px-2 flex-col gap-2.5 justify-center'
              : 'h-[68px] px-3 justify-between gap-1.5'
          }`}
        >
          <button
            type="button"
            data-sidebar-motion-key="app-logo"
            onClick={handleLogoClick}
            className={`flex items-center ${
              isSidebarCollapsed ? 'justify-center' : 'gap-2.5 text-left min-w-0 flex-1'
            } group cursor-pointer rounded-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1c1c1e] border-none select-none [-webkit-tap-highlight-color:transparent]`}
            title="Làm mới ứng dụng & dọn bộ nhớ tạm"
            aria-label="Làm mới ứng dụng và dọn bộ nhớ tạm"
          >
            <div className="w-[44px] h-[44px] flex items-center justify-center shrink-0 drop-shadow-[0_3px_10px_rgba(91,79,233,0.16)] group-hover:scale-[1.04] group-active:scale-95 transition-transform duration-popover ease-spring">
              <img src="/apple-app-icon.svg?v=7" alt="Buyo" className="w-full h-full object-contain pointer-events-none" />
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex-1 flex flex-col justify-center select-none font-sans antialiased sidebar-label-enter">
                <span className="font-semibold text-[16px] leading-[1.15] tracking-[-0.025em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap group-hover:text-[#0066cc] dark:group-hover:text-[#2997ff] transition-colors duration-popover">
                  Buyo
                </span>
                <span className="text-[11.5px] leading-[1.2] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f] mt-0.5 whitespace-nowrap">
                  Gọn việc trọn nhịp
                </span>
              </div>
            )}
          </button>

          {/* Apple Sidebar Toggle Toolbar Button */}
          <SidebarToggleButton
            data-sidebar-motion-key="app-sidebar-toggle"
            onClick={toggleSidebar}
            title={isSidebarCollapsed ? 'Mở rộng thanh điều hướng chính (Ctrl+\\)' : 'Thu gọn thanh điều hướng chính (Ctrl+\\)'}
            aria-label={isSidebarCollapsed ? 'Mở rộng thanh điều hướng chính' : 'Thu gọn thanh điều hướng chính'}
            aria-expanded={!isSidebarCollapsed}
            aria-controls="buyo-main-navigation"
          />
        </div>

        {/* Navigation Items - Native macOS Sidebar Styling with fluid sliding active indicator */}
        <nav aria-label="Điều hướng chính" className="p-3 space-y-2 flex-1 overflow-y-auto apple-thin-scrollbar select-none">

          {/* Dedicated Tab Track Container with 100% GPU Compositor Sliding Pill */}
          <div className="relative flex flex-col gap-1.5">
            {/* Pure GPU Compositor Sliding Indicator (h-10 + gap-1.5 = 46px exact vertical stride) */}
            <div
              data-layout-id="active-sidebar-pill"
              data-sidebar-motion-key="app-active-pill"
              data-sidebar-motion-surface="true"
              aria-hidden="true"
              className={`absolute top-0 inset-x-0 mx-auto h-10 origin-left fm-primary-pill-surface rounded-full pointer-events-none z-0 will-change-transform transform-gpu transition-transform duration-sidebar ease-motion-spring ${
                isSidebarCollapsed ? 'w-10' : 'w-full'
              }`}
              style={{ transform: `translate3d(0, ${activeNavIndex * 46}px, 0)` }}
            />

            {navItems.map((item) => (
              <NavLink
                key={item.to}
                data-sidebar-motion-key={`app-route-${item.to}`}
                to={item.to}
                end={item.to === '/'}
                data-tab-id={item.to}
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                onPointerEnter={
                  item.to === '/settings'
                    ? () => void prefetchSettingsPage().catch(() => {})
                    : item.to === '/purchase-orders'
                    ? () => void prefetchPurchaseOrdersPage().catch(() => {})
                    : undefined
                }
                aria-label={isSidebarCollapsed ? item.label : undefined}
                title={isSidebarCollapsed ? item.label : undefined}
                className={({ isActive }) =>
                  `relative z-10 flex items-center ${
                    isSidebarCollapsed ? 'justify-center w-10 h-10 aspect-square shrink-0 mx-auto px-0' : 'gap-3 px-3.5 h-10'
                  } rounded-full text-[13px] transition-[transform,background-color,color] duration-micro ease-spring active:scale-[0.98] select-none [-webkit-user-drag:none] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60 ${
                    isActive
                      ? 'text-white font-semibold'
                      : 'text-[#555558] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] font-medium'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`p-1 rounded-lg transition-colors shrink-0 ${
                        isActive ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]' : 'text-[#76767b] dark:text-[#8e8e93]'
                      }`}
                    >
                      {item.icon}
                    </span>
                    {!isSidebarCollapsed && (
                      <span className={`truncate whitespace-nowrap flex-1 sidebar-label-enter ${isActive ? 'text-white font-semibold drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]' : ''}`}>
                        {item.label}
                      </span>
                    )}
                    {item.to === '/purchase-orders' && poUrgentCount > 0 && (
                      <span
                        key={poUrgentCount}
                        className={cn(
                          'apple-badge-pop rounded-full leading-none flex items-center justify-center tabular-nums shrink-0 transition-colors duration-micro',
                          isSidebarCollapsed
                            ? 'absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 text-[9.5px] font-bold'
                            : 'min-w-[22px] h-5 px-1.5 text-[11px] font-semibold',
                          isActive
                            ? isSidebarCollapsed
                              ? 'bg-[#ffffff] text-[#0071e3]'
                              : 'bg-white/25 text-white'
                            : isSidebarCollapsed
                              ? 'bg-rose-500 text-white'
                              : 'bg-rose-500/14 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                        )}
                      >
                        {poUrgentCount > 99 ? '99+' : poUrgentCount}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </nav>

        {/* Sidebar Bottom Controls */}
        <div className="p-3 border-t border-black/[0.06] dark:border-white/10 shrink-0 bg-white/45 dark:bg-[#1E1E1E]/45">
          <button
            type="button"
            data-sidebar-motion-key="app-excel"
            onClick={openImportModal}
            onPointerEnter={() => void loadExcelImportModal().catch(() => {})}
            onFocus={() => void loadExcelImportModal().catch(() => {})}
            aria-label="Nhập / Xuất dữ liệu Excel"
            title="Nhập / Xuất dữ liệu Excel"
            className={`flex items-center ${
              isSidebarCollapsed ? 'justify-center w-11 h-11 aspect-square shrink-0 mx-auto px-0' : 'w-full justify-center gap-2 px-3 py-2.5'
            } rounded-full text-[13px] font-medium text-[#0088FF] dark:text-[#0091FF] liquid-lens-pill hover:!bg-white dark:hover:!bg-white/[0.14] transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring active:scale-[0.97] touch-manipulation cursor-pointer`}
          >
            <SFTablecells size={16} className="shrink-0 text-[#0088FF] dark:text-[#0091FF]" />
            {!isSidebarCollapsed && <span className="whitespace-nowrap sidebar-label-enter">Nhập / Xuất Excel</span>}
          </button>
        </div>
      </aside>

      {/* ─────────────────── Main Content Canvas ─────────────────── */}
      <div data-sidebar-motion-key="app-content" className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative z-10 bg-[var(--fm-canvas)]">
        {/* Topbar: Hardware-Accelerated Solid-Surface Bar */}
        <header
          className={cn(
            "min-h-[calc(3.75rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)] pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] shrink-0 border-b flex items-center justify-between z-20 transition-[background-color,border-color] duration-hover ease-out",
            isScrolled
              ? "bg-[var(--fm-surface-chrome)] border-[rgba(15,23,42,0.08)] dark:border-white/[0.08] shadow-[0_4px_16px_-2px_rgba(15,23,42,0.07)] dark:shadow-[0_4px_16px_-2px_rgba(0,0,0,0.42)]"
              : "bg-[var(--fm-surface-chrome)] border-[rgba(15,23,42,0.08)] dark:border-white/[0.08]"
          )}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            {/* Mobile Menu Button (Apple HIG 44x44px touch target) */}
            <button
              ref={mobileMenuTriggerRef}
              onClick={handleOpenMobileMenu}
              aria-expanded={mobileMenuOpen}
              aria-controls={shouldRenderMobileMenu ? 'buyo-mobile-navigation' : undefined}
              className="md:hidden w-11 h-11 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.96] transition-[transform,background-color] duration-micro cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60 shrink-0"
              title="Mở menu"
              aria-label="Mở menu điều hướng"
            >
              <SFLine3Horizontal size={20} />
            </button>

            {/* Mobile Brand Logo (44x44px touch target) */}
            <button
              type="button"
              onClick={handleLogoClick}
              className="md:hidden w-11 h-11 p-0.5 flex items-center justify-center shrink-0 drop-shadow-[0_2px_8px_rgba(91,79,233,0.16)] active:scale-95 transition-transform duration-micro ease-spring cursor-pointer rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60"
              title="Làm mới ứng dụng & dọn bộ nhớ tạm"
              aria-label="Làm mới ứng dụng và dọn bộ nhớ tạm"
            >
              <img src="/apple-app-icon.svg?v=7" alt="Buyo" className="w-full h-full object-contain pointer-events-none" />
            </button>

            <div className="flex items-center gap-2 font-sans truncate min-w-0">
              <h2 className="text-[14px] sm:text-[16px] font-bold text-[#1d1d1f] dark:text-white tracking-tight truncate">
                {pageTitle}
              </h2>
            </div>
          </div>

          {/* Right Floating Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Global Direct Inline Search Capsule with Expand-to-Modal Handoff */}
            <GlobalInlineSearch
              ref={inlineSearchRef}
              isMac={isMac}
              query={globalSearchQuery}
              onQueryChange={setGlobalSearchQuery}
              onExpandToModal={(q) => openCommandPalette(q)}
              onOpenImportModal={openImportModal}
              onPrefetchModal={() => void loadCommandPalette().catch(() => {})}
              isModalOpen={commandPaletteOpen}
            />

            {/* Quick Import / Export Button (shown on lg+ to keep iPad 768px topbar spacious; sidebar holds it on md) */}
            {location.pathname !== '/' && (
              <Button
                variant="liquiGlass"
                size="sm"
                onClick={openImportModal}
                onPointerEnter={() => void loadExcelImportModal().catch(() => {})}
                className="hidden lg:inline-flex"
                icon={<SFArrowDownDocument size={14} className="text-emerald-600 dark:text-emerald-400" />}
                aria-label="Nhập / Xuất dữ liệu Excel"
                title="Nhập / Xuất dữ liệu Excel"
              >
                Nhập / Xuất
              </Button>
            )}

            {/* Local Privacy Lock Button (When PIN lock enabled) */}
            {isLockEnabled && (
              <button
                onClick={() => lockNow()}
                className="liquid-lens-circle w-11 h-11 sm:w-10 sm:h-10 group cursor-pointer"
                title="Khóa bảo vệ màn hình ngay"
                aria-label="Khóa màn hình làm việc"
              >
                <SFLock size={15} className="text-[#0071e3] dark:text-[#2997ff] group-hover:scale-110 transition-transform duration-popover" />
              </button>
            )}

            {/* Quick Note Button - Crisp Apple 2027 solid circular header control with AppleNotesBadge */}
            <button
              type="button"
              onClick={() => toggleNote()}
              onPointerEnter={() => void loadQuickNoteWindow().catch(() => {})}
              onPointerDown={() => void loadQuickNoteWindow().catch(() => {})}
              onFocus={() => void loadQuickNoteWindow().catch(() => {})}
              className={cn(
                'liquid-lens-circle w-11 h-11 sm:w-10 sm:h-10 group relative cursor-pointer !border-0 border-0 !bg-white dark:!bg-[#2c2c2e] hover:!bg-[#f5f5f7] dark:hover:!bg-[#363638] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_4px_12px_-4px_rgba(15,23,42,0.08)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.35),0_4px_12px_-4px_rgba(0,0,0,0.42)] active:scale-92 transition-[transform,background-color] duration-micro ease-spring',
                isNoteOpen
                  ? 'ring-2 ring-[#ff9500] dark:ring-[#ff9f0a]'
                  : ''
              )}
              title={isMac ? 'Ghi chú (⌥N hoặc ⌘J)' : 'Ghi chú (Alt + N hoặc Ctrl + J)'}
              aria-label="Mở hoặc đóng Ghi chú"
              aria-expanded={isNoteOpen}
              aria-pressed={isNoteOpen}
            >
              <AppleNotesBadge
                size={22}
                className={cn(
                  'transition-transform duration-hover ease-spring',
                  isNoteOpen ? 'scale-105' : 'group-hover:scale-108'
                )}
              />
              {notesCount > 0 && (
                <span
                  key={notesCount}
                  className="apple-badge-pop absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 text-[9.5px] font-bold leading-none bg-[#ff9500] dark:bg-[#ff9f0a] text-white rounded-full ring-[1.5px] ring-[#f5f5f7] dark:ring-[#0c0c0f] shadow-xs flex items-center justify-center tabular-nums pointer-events-none"
                >
                  {notesCount}
                </span>
              )}
            </button>

            {/* Theme Toggle - 3D Liquid Lens Circle Button with Expanding Circular Iris Transition */}
            <button
              data-theme-toggle="true"
              onClick={(e) => toggleThemeWithIris(undefined, e)}
              className="liquid-lens-circle w-11 h-11 sm:w-10 sm:h-10 group cursor-pointer"
              title={
                resolveTheme(theme) === 'dark'
                  ? 'Chế độ Tối - Nhấp để đổi sang Sáng'
                  : 'Chế độ Sáng - Nhấp để đổi sang Tối'
              }
              aria-label="Chuyển chế độ giao diện Sáng / Tối"
              aria-pressed={resolveTheme(theme) === 'dark'}
            >
              {resolveTheme(theme) === 'dark' ? (
                <SFSunMaxFill size={16} className="text-amber-400 group-hover:rotate-45 transition-transform duration-popover ease-spring" />
              ) : (
                <SFMoonFill size={16} className="text-[#0066cc] group-hover:-rotate-12 transition-transform duration-popover ease-spring" />
              )}
            </button>
          </div>
        </header>

        {/* Page Content Viewport - Keep-Alive primary routes for 0ms lag-free switching */}
        <main id="main-content" tabIndex={-1} ref={mainRef} className="adaptive-workspace-main flex-1 pt-0 px-4 sm:px-5 lg:px-6 pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] pb-[calc(6rem+env(safe-area-inset-bottom,0px))] overflow-y-auto overflow-x-clip fm-scroll-stable overscroll-y-contain [-webkit-overflow-scrolling:touch] focus:outline-none">
          <div className="adaptive-workspace-inner relative max-w-[1680px] mx-auto w-full">
          {hasVisitedWorkspace ? (
            <div
              aria-hidden={!isWorkspaceVisible}
              style={isWorkspaceVisible ? { contentVisibility: 'visible', contain: 'layout style' } : { contentVisibility: 'hidden', contain: 'strict' }}
              className={isWorkspaceVisible ? 'relative opacity-100 transition-opacity duration-hover ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
            >
              <ErrorBoundary compact fallbackTitle="Bàn làm việc gặp sự cố hiển thị">
                <UnifiedWorkspacePage isActive={isWorkspaceVisible} routeSearch={workspaceSearchRef.current} />
              </ErrorBoundary>
            </div>
          ) : isWorkspaceVisible ? (
            <RouteMountSkeleton variant="workspace" />
          ) : null}
          {hasVisitedPO ? (
            <div
              aria-hidden={!isPOVisible}
              style={isPOVisible ? { contentVisibility: 'visible', contain: 'layout style' } : { contentVisibility: 'hidden', contain: 'strict' }}
              className={isPOVisible ? 'relative pt-4 sm:pt-5 lg:pt-6 opacity-100 transition-opacity duration-hover ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
            >
              <ErrorBoundary compact fallbackTitle="Quản lý PO gặp sự cố hiển thị">
                <React.Suspense fallback={<RouteMountSkeleton variant="po" />}>
                  <PurchaseOrdersPage isActive={isPOVisible} routeSearch={poSearchRef.current} />
                </React.Suspense>
              </ErrorBoundary>
            </div>
          ) : isPOVisible ? (
            <RouteMountSkeleton variant="po" />
          ) : null}
          {hasVisitedSettings ? (
            <div
              aria-hidden={!isSettingsVisible}
              style={isSettingsVisible ? { contentVisibility: 'visible', contain: 'layout style' } : { contentVisibility: 'hidden', contain: 'strict' }}
              className={isSettingsVisible ? 'relative opacity-100 transition-opacity duration-hover ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
            >
              <ErrorBoundary compact fallbackTitle="Cài đặt gặp sự cố hiển thị">
                <React.Suspense fallback={<RouteMountSkeleton variant="settings" />}>
                  <SettingsPage isActive={isSettingsVisible} routeSearch={settingsSearchRef.current} />
                </React.Suspense>
              </ErrorBoundary>
            </div>
          ) : isSettingsVisible ? (
            <RouteMountSkeleton variant="settings" />
          ) : null}
          {!isPrimaryKeepAliveRoute && (
            <div key={location.pathname} className="page-glide-enter pt-4 sm:pt-5 lg:pt-6">
              <ErrorBoundary key={location.pathname} compact fallbackTitle="Trang này gặp sự cố hiển thị">
                <Outlet />
              </ErrorBoundary>
            </div>
          )}
          </div>
        </main>
      </div>

      {/* ─────────────────── visionOS Mobile Drawer Menu (100% Desktop Parity & Spring Physics) ─────────────────── */}
      {shouldRenderMobileMenu &&
        createPortal(
          <div ref={mobileMenuMotionRootRef} id="buyo-mobile-navigation" role="dialog" aria-modal={mobileMenuOpen} aria-label="Menu điều hướng" aria-hidden={isMobileMenuClosing} inert={isMobileMenuClosing}
            className={cn("fixed inset-0 z-drawer md:hidden", isMobileMenuClosing && "pointer-events-none")}>
            <div
              data-sidebar-motion-key="mobile-menu-scrim"
              data-sidebar-motion-opacity="true"
              aria-hidden="true"
              className={cn("fixed inset-0 bg-black/50", isMobileMenuClosing ? "opacity-0 pointer-events-none" : "opacity-100 pointer-events-auto")}
              onClick={handleCloseMobileMenu}
            />
            <div
              data-sidebar-motion-key="mobile-menu-panel"
              data-sidebar-motion-enter="left"
              style={{ transform: isMobileMenuClosing ? 'translate3d(-100%, 0, 0)' : 'translate3d(0, 0, 0)' }}
              className={cn(
                "fixed inset-y-0 left-0 w-[285px] max-w-[85vw] pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] bg-white dark:bg-[#1c1c1e] shadow-2xl flex flex-col z-10 border-r border-black/[0.08] dark:border-white/10 select-none [contain:layout_style]",
                isMobileMenuClosing ? "pointer-events-none" : "pointer-events-auto"
              )}
            >
              {/* Workspace Brand Header - Exact 1:1 Desktop Match */}
              <div className="h-[68px] px-3.5 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    handleCloseMobileMenu();
                    void handleLogoClick(e);
                  }}
                  className="flex items-center gap-3 text-left min-w-0 flex-1 group cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 select-none [-webkit-tap-highlight-color:transparent]"
                  title="Làm mới ứng dụng & dọn bộ nhớ tạm"
                  aria-label="Làm mới ứng dụng và dọn bộ nhớ tạm"
                >
                  <div className="w-[44px] h-[44px] flex items-center justify-center shrink-0 drop-shadow-[0_3px_10px_rgba(91,79,233,0.16)] group-hover:scale-[1.04] active:scale-95 transition-transform duration-popover ease-spring">
                    <img src="/apple-app-icon.svg?v=7" alt="Buyo" className="w-full h-full object-contain pointer-events-none" />
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col justify-center select-none font-sans antialiased">
                    <span className="font-semibold text-[16px] leading-[1.15] tracking-[-0.025em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap group-hover:text-[#0066cc] dark:group-hover:text-[#2997ff] transition-colors duration-popover">
                      Buyo
                    </span>
                    <span className="text-[11.5px] leading-[1.2] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f] mt-0.5 whitespace-nowrap">
                      Gọn việc trọn nhịp
                    </span>
                  </div>
                </button>
                <CloseButton
                  ref={mobileMenuCloseRef}
                  onClick={handleCloseMobileMenu}
                  size="md"
                  label="Đóng menu"
                  title="Đóng menu"
                />
              </div>

              {/* Navigation Items - Exact 1:1 Desktop macOS Sidebar with Apple Spring Sliding Pill */}
              <nav className="p-3 space-y-2 flex-1 overflow-y-auto select-none scrollbar-none">

                <div className="flex flex-col gap-1.5">
                  {navItems.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      data-tab-id={item.to}
                      draggable={false}
                      onDragStart={(e) => e.preventDefault()}
                      onClick={handleCloseMobileMenu}
                      className={({ isActive }) =>
                        `relative flex items-center gap-3 px-3.5 h-11 rounded-full text-[13.5px] transition-[transform,opacity,background-color,border-color,color] duration-hover active:scale-[0.98] select-none [-webkit-user-drag:none] ${
                          isActive
                            ? 'fm-primary-pill-surface text-white font-semibold shadow-[0_4px_16px_rgba(0,136,255,0.35)]'
                            : 'text-[#555558] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] font-medium'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span
                            className={`p-1 rounded-lg transition-colors shrink-0 ${
                              isActive ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]' : 'text-[#76767b] dark:text-[#8e8e93]'
                            }`}
                          >
                            {item.icon}
                          </span>
                          <span className={`truncate whitespace-nowrap flex-1 ${isActive ? 'text-white font-semibold drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]' : ''}`}>
                            {item.label}
                          </span>
                          {item.to === '/purchase-orders' && poUrgentCount > 0 && (
                            <span
                              className={cn(
                                'min-w-[20px] h-[20px] px-1.5 rounded-full text-[10.5px] font-bold flex items-center justify-center tabular-nums shrink-0',
                                isActive ? 'bg-white text-[#0071e3]' : 'bg-rose-500 text-white'
                              )}
                            >
                              {poUrgentCount > 99 ? '99+' : poUrgentCount}
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  ))}
                </div>
              </nav>

              {/* Sidebar Bottom Controls - Exact 1:1 Desktop Match */}
              <div className="p-3 border-t border-black/[0.06] dark:border-white/10 shrink-0 bg-white/45 dark:bg-[#1E1E1E]/45">
                <button
                  type="button"
                  onClick={() => {
                    handleCloseMobileMenu();
                    openImportModal();
                  }}
                  aria-label="Nhập / Xuất dữ liệu Excel"
                  title="Nhập / Xuất dữ liệu Excel"
                  className="w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[13px] font-medium text-[#0088FF] dark:text-[#0091FF] liquid-lens-pill hover:!bg-white dark:hover:!bg-white/[0.14] transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring active:scale-[0.97] touch-manipulation cursor-pointer"
                >
                  <SFTablecells size={16} className="shrink-0 text-[#0088FF] dark:text-[#0091FF]" />
                  <span>Nhập / Xuất Excel</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Global Command Palette (Mounted immediately on first open, kept mounted so close animation completes) */}
      {(commandPaletteOpen || hasOpenedCommandPalette) && (
        <ErrorBoundary compact resetKey={commandPaletteOpen ? 1 : 0} fallbackTitle="Bảng lệnh nhanh gặp sự cố hiển thị">
          <React.Suspense fallback={null}>
            <CommandPalette
              isOpen={commandPaletteOpen}
              onClose={() => setCommandPaletteOpen(false)}
              onOpenImportModal={openImportModal}
              initialQuery={globalSearchQuery}
              onQuerySync={setGlobalSearchQuery}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* Excel Import Modal (Mounted immediately on first open, kept mounted so close animation completes) */}
      {(importModalOpen || hasOpenedImportModal) && (
        <ErrorBoundary compact resetKey={importModalOpen ? 1 : 0} fallbackTitle="Cửa sổ Nhập Excel gặp sự cố hiển thị">
          <React.Suspense fallback={null}>
            <ExcelImportModal
              isOpen={importModalOpen}
              onClose={() => setImportModalOpen(false)}
              onSuccess={() => {
                setImportModalOpen(false);
                window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
              }}
            />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* Quick Note Interactive Window (Immediate mount on open, prefetched on idle) */}
      {(isNoteOpen || hasOpenedQuickNote) && (
        <ErrorBoundary compact fallbackTitle="Cửa sổ Ghi chú nhanh gặp sự cố">
          <React.Suspense fallback={null}>
            <QuickNoteWindow />
          </React.Suspense>
        </ErrorBoundary>
      )}

    </div>
  );
};
