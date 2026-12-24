import React, { useState, useRef, useEffect, useCallback, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  SFSquareGrid2x2Fill,
  SFShippingboxFill,
  SFGearshapeFill,
  SFMagnifyingglass,
  SFLine3Horizontal,
  SFTablecells,
  SFArrowDownDocument,
  SFMoonFill,
  SFSunMaxFill,
  SFSidebarLeft,
  SFSquareAndPencil,
} from '@/components/ui/AppleIcon';
import { SFLock } from 'sf-symbols-lib';
import { SFDocumentViewfinderFill } from 'sf-symbols-lib/monochrome';

const loadCommandPalette = () =>
  import('@/components/ui/command-palette').then((m) => ({ default: m.CommandPalette }));
const loadExcelImportModal = () =>
  import('@/components/excel/ExcelImportModal').then((m) => ({ default: m.ExcelImportModal }));
const loadQuickNoteWindow = () =>
  import('@/components/notes/QuickNoteWindow').then((m) => ({ default: m.QuickNoteWindow }));
const loadPurchaseOrdersPage = () =>
  import('@/features/po/PurchaseOrdersPage').then((m) => ({ default: m.PurchaseOrdersPage }));
const prefetchPurchaseOrdersPage = loadPurchaseOrdersPage;
const loadScannerPage = () =>
  import('@/features/scanner/ScannerPage').then((m) => ({ default: m.ScannerPage }));
const prefetchScannerPage = loadScannerPage;
const loadSettingsPage = () =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }));
const prefetchSettingsPage = loadSettingsPage;

import { UnifiedWorkspacePage } from '@/features/workspace/UnifiedWorkspacePage';

const CommandPalette = React.lazy(loadCommandPalette);
const ExcelImportModal = React.lazy(loadExcelImportModal);
const QuickNoteWindow = React.lazy(loadQuickNoteWindow);
const PurchaseOrdersPage = React.lazy(loadPurchaseOrdersPage);
const ScannerPage = React.lazy(loadScannerPage);
const SettingsPage = React.lazy(loadSettingsPage);
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { toggleThemeWithIris } from '@/lib/themeTransition';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { SETTINGS_RESTORED_EVENT } from '@/services/backupService';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { useSecurityStore } from '@/stores/security-store';
import { LocalLockScreen } from '@/components/security/LocalLockScreen';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { cn } from '@/lib/utils';
import { persistentStorage, type StorageHealthLevel } from '@/services/storage/persistentStorage';
import { autoBackupManager, trimAutoSnapshots } from '@/services/autoBackupManager';

const navItems = [
  { to: '/', label: 'Bàn làm việc', icon: <SFSquareGrid2x2Fill size={16} /> },
  { to: '/purchase-orders', label: 'Quản lý PO', icon: <SFShippingboxFill size={16} /> },
  { to: '/scanner', label: 'Scanner', icon: <SFDocumentViewfinderFill size={17} /> },
  { to: '/settings', label: 'Cài đặt', icon: <SFGearshapeFill size={16} /> },
];

const PAGE_TITLES: Record<string, string> = {
  '/': 'Bàn làm việc',
  '/purchase-orders': 'Quản lý PO',
  '/scanner': 'Scanner',
  '/settings': 'Cài đặt',
};

const isApplePlatform = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform);
};

type RouteSkeletonVariant = 'workspace' | 'po' | 'scanner' | 'settings';

/** Borderless Apple 2027 grouped-inset skeleton matching SettingsPage geometry 1:1 */
const RouteMountSkeleton: React.FC<{ variant?: RouteSkeletonVariant }> = ({ variant = 'workspace' }) => {
  if (variant === 'scanner') {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Đang tải Scanner"
        className="w-full page-glide-enter"
      >
        <div className="sticky-liquid-header -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 py-3">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
            <div className="h-[38px] w-44 rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="flex items-center gap-2">
              <div className="h-[38px] w-32 rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
              <div className="h-[38px] w-28 rounded-full bg-black/[0.07] dark:bg-white/[0.09]" />
            </div>
          </div>
        </div>
        <div className="max-w-7xl mx-auto space-y-4 mt-4">
          <div className="glass-material rounded-[20px] p-3.5 flex items-center justify-between">
            <div className="h-9 w-80 rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
            <div className="h-4 w-28 rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="glass-material rounded-[20px] p-3 space-y-3"
              >
                <div className="aspect-[3/4] rounded-[14px] bg-black/[0.05] dark:bg-white/[0.06]" />
                <div className="h-3.5 w-3/4 rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
                <div className="h-3 w-1/2 rounded-full bg-black/[0.04] dark:bg-white/[0.05]" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }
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
            <div className="apple-skeleton-surface h-[42px] w-full max-w-[660px] rounded-full bg-white dark:bg-[#1c1c1e] border border-black/[0.045] dark:border-white/[0.055] p-1 flex items-center gap-1">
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
          <div className="apple-skeleton-surface rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.045] dark:border-white/[0.055]">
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
          <div className="apple-skeleton-surface rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.045] dark:border-white/[0.055] px-5 sm:px-6 py-4.5 flex items-center justify-between gap-4">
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { shouldRender: shouldRenderMobileMenu, isExiting: isMobileMenuClosing } = useAnimatedPresence(
    mobileMenuOpen,
    motionTokens.duration.exit
  );

  useEffect(() => {
    if (!shouldRenderMobileMenu) return;
    return acquireBodyScrollLock();
  }, [shouldRenderMobileMenu]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [hasOpenedCommandPalette, setHasOpenedCommandPalette] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [hasOpenedImportModal, setHasOpenedImportModal] = useState(false);
  const isNoteOpen = useNoteStore((state) => state.isOpen);
  const [hasOpenedQuickNote, setHasOpenedQuickNote] = useState(false);

  const openCommandPalette = useCallback(() => {
    void loadCommandPalette().catch(() => {});
    setHasOpenedCommandPalette(true);
    setCommandPaletteOpen(true);
  }, []);

  const toggleCommandPalette = useCallback(() => {
    void loadCommandPalette().catch(() => {});
    setHasOpenedCommandPalette(true);
    setCommandPaletteOpen((open) => !open);
  }, []);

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

  // Warm primary route chunks + CommandPalette/ExcelModal/QuickNoteWindow JS modules during browser idle right after F5
  // (module cache only, DOM stays unmounted until visited so RAM stays low while first click has 0ms network/parse stall).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return;

    const warmFrequentChunks = () => {
      void prefetchPurchaseOrdersPage().catch(() => {});
      void prefetchScannerPage().catch(() => {});
      void prefetchSettingsPage().catch(() => {});
      void loadCommandPalette().catch(() => {});
      void loadExcelImportModal().catch(() => {});
      void loadQuickNoteWindow().catch(() => {});
    };

    if ('requestIdleCallback' in window) {
      const idleId = window.requestIdleCallback(warmFrequentChunks, { timeout: 1400 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timerId = setTimeout(warmFrequentChunks, 650);
    return () => clearTimeout(timerId);
  }, []);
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

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('fm_sidebar_collapsed', String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const handleSettingsRestored = (event: Event) => {
      const detail = (event as CustomEvent<{ sidebarCollapsed?: boolean }>).detail;
      if (typeof detail?.sidebarCollapsed === 'boolean') {
        setIsSidebarCollapsed(detail.sidebarCollapsed);
        return;
      }
      try {
        const saved = localStorage.getItem('fm_sidebar_collapsed');
        if (saved !== null) setIsSidebarCollapsed(saved === 'true');
      } catch {
        // Ignore storage read errors
      }
    };
    window.addEventListener(SETTINGS_RESTORED_EVENT, handleSettingsRestored);
    return () => window.removeEventListener(SETTINGS_RESTORED_EVENT, handleSettingsRestored);
  }, []);

  const theme = useUiStore((state) => state.theme);

  const toggleNote = useNoteStore((state) => state.toggleNote);
  // Count only text notes (excluding To-do checklists) to stay 100% consistent with QuickNoteFloatingButton badge
  const notesCount = useNoteStore((state) =>
    state.notes.reduce((acc, n) => (n.noteType !== 'checklist' ? acc + 1 : acc), 0)
  );
  const poUrgentCount = usePOStore((state) => state.urgentCount);

  const isLockEnabled = useSecurityStore((state) => state.isLockEnabled);
  const isLocked = useSecurityStore((state) => state.isLocked);
  const autoLockMinutes = useSecurityStore((state) => state.autoLockMinutes);
  const lockNow = useSecurityStore((state) => state.lockNow);
  const recordActivity = useSecurityStore((state) => state.recordActivity);
  const checkAutoLock = useSecurityStore((state) => state.checkAutoLock);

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
            <div className="flex items-center gap-3 text-[13px]">
              <span className="leading-snug">
                {level === 'critical'
                  ? `Bộ nhớ trình duyệt gần đầy (${pct}% · ${usedLabel}/${quotaLabel}). Đã tự dọn bản chụp cũ - hãy xuất .buyobackup ngay.`
                  : `Bộ nhớ trình duyệt đã dùng ${pct}% (${usedLabel}/${quotaLabel}). Nên sao lưu .buyobackup hoặc dọn bớt tệp đính kèm cũ.`}
              </span>
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(t.id);
                  navigate('/settings?tab=backup');
                }}
                className="shrink-0 px-2.5 py-1 rounded-full bg-[#0071e3] text-white text-[12px] font-semibold cursor-pointer"
              >
                Kiểm tra
              </button>
            </div>
          ),
          {
            id: 'buyo-storage-quota-warning',
            duration: level === 'critical' ? 14000 : 10000,
            icon: level === 'critical' ? '🚨' : '⚠️',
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
  const isScannerRoute = location.pathname === '/scanner';
  const isSettingsRoute = location.pathname === '/settings';
  const isWorkspaceVisible = deferredPathname === '/';
  const isPOVisible = deferredPathname === '/purchase-orders';
  const isScannerVisible = deferredPathname === '/scanner';
  const isSettingsVisible = deferredPathname === '/settings';
  const isPrimaryKeepAliveRoute = isWorkspaceVisible || isPOVisible || isScannerVisible || isSettingsVisible;
  const [hasVisitedWorkspace, setHasVisitedWorkspace] = useState(isWorkspaceRoute);
  const [hasVisitedPO, setHasVisitedPO] = useState(isPORoute);
  const [hasVisitedScanner, setHasVisitedScanner] = useState(isScannerRoute);
  const [hasVisitedSettings, setHasVisitedSettings] = useState(isSettingsRoute);
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const prevPathRef = useRef<string>(location.pathname);
  // Freeze each keep-alive route's search string while hidden so React.memo skips 100% of hidden-route renders
  const workspaceSearchRef = useRef<string>(isWorkspaceRoute ? location.search : '');
  const poSearchRef = useRef<string>(isPORoute ? location.search : '');
  const scannerSearchRef = useRef<string>(isScannerRoute ? location.search : '');
  const settingsSearchRef = useRef<string>(isSettingsRoute ? location.search : '');
  if (isWorkspaceVisible) workspaceSearchRef.current = deferredSearch;
  if (isPOVisible) poSearchRef.current = deferredSearch;
  if (isScannerVisible) scannerSearchRef.current = deferredSearch;
  if (isSettingsVisible) settingsSearchRef.current = deferredSearch;

  // Mount newly visited primary routes immediately inside startTransition (0ms artificial delay)
  // so switching between Workspace, PO, Scanner, and Settings never flashes an unnecessary skeleton.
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
    if (isScannerRoute && !hasVisitedScanner) {
      void prefetchScannerPage().catch(() => {});
      React.startTransition(() => setHasVisitedScanner(true));
      return;
    }
    if (isSettingsRoute && !hasVisitedSettings) {
      void prefetchSettingsPage().catch(() => {});
      React.startTransition(() => setHasVisitedSettings(true));
    }
  }, [isWorkspaceRoute, isPORoute, isScannerRoute, isSettingsRoute, hasVisitedWorkspace, hasVisitedPO, hasVisitedScanner, hasVisitedSettings]);

  // Exact uniform sidebar item geometry (h-10 = 40px + gap-1.5 = 6px => 46px stride)
  // Derive index directly from navItems so adding/reordering routes can never desync the sliding pill
  const matchedNavIndex = navItems.findIndex((item) =>
    item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)
  );
  const activeNavIndex = matchedNavIndex >= 0 ? matchedNavIndex : 0;

  const handleCloseMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  // ✅ Synchronize CSS variable --sidebar-width for exact visual centering of toasts & modals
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

  // ✅ Global Ctrl+K / ⌘K, Ctrl+\, and Alt+N / Ctrl+J listeners (capture phase for reliable IME/browser handling)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) {
        e.preventDefault();
        toggleCommandPalette();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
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
  }, [toggleNote, toggleSidebar, toggleCommandPalette, mobileMenuOpen, handleCloseMobileMenu]);

  // ✅ Listen for fm:open-import event dispatched from any child page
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
      if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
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

  const pageTitle = PAGE_TITLES[location.pathname] ?? 'Buyo';

  // Security: While locked, do NOT render workspace DOM, notes, or tables behind the lock screen
  if (isLocked) {
    return (
      <div className="h-screen h-[100dvh] w-full bg-[#f8f9fc] dark:bg-[#070709] relative overflow-hidden select-none">
        <LocalLockScreen />
      </div>
    );
  }

  return (
    <div className="h-screen h-[100dvh] w-full bg-[var(--fm-canvas)] flex flex-col md:flex-row text-[#1d1d1f] dark:text-[#f5f5f7] font-sans antialiased relative overflow-hidden select-none">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] focus:left-[calc(env(safe-area-inset-left,0px)+0.75rem)] focus:z-spotlight focus:px-4 focus:py-2 focus:rounded-full focus:bg-[#0071e3] focus:text-white focus:text-[13px] focus:font-semibold focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white/80"
      >
        Chuyển đến nội dung chính
      </a>
      {/* ─────────────────── Zero-GPU Ambient Canvas Mesh (hidden in Low-Power Mode) ─────────────────── */}

      {/* ─────────────────── visionOS Desktop Sidebar (Image 2) ─────────────────── */}
      <aside
        className={`hidden md:flex flex-col ${
          isSidebarCollapsed ? 'w-[72px]' : 'w-[228px]'
        } vision-glass-sidebar shrink-0 h-full select-none z-30 transition-[width] duration-sidebar ease-motion-spring relative overflow-hidden`}
      >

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
            onClick={handleLogoClick}
            className={`flex items-center ${
              isSidebarCollapsed ? 'justify-center' : 'gap-2.5 text-left min-w-0 flex-1'
            } group cursor-pointer rounded-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1c1c1e] border-none select-none [-webkit-tap-highlight-color:transparent]`}
            title="Làm mới ứng dụng & dọn bộ nhớ tạm"
            aria-label="Làm mới ứng dụng và dọn bộ nhớ tạm"
          >
            <div className="w-[44px] h-[44px] flex items-center justify-center shrink-0 drop-shadow-[0_3px_10px_rgba(91,79,233,0.16)] group-hover:scale-[1.04] group-active:scale-95 transition-transform duration-200 ease-spring">
              <img src="/apple-app-icon.svg?v=6" alt="Buyo" className="w-full h-full object-contain pointer-events-none" />
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex-1 flex flex-col justify-center select-none font-sans antialiased">
                <span className="font-semibold text-[16px] leading-[1.15] tracking-[-0.025em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap group-hover:text-[#0066cc] dark:group-hover:text-[#2997ff] transition-colors duration-180">
                  Buyo
                </span>
                <span className="text-[11.5px] leading-[1.2] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f] mt-0.5 whitespace-nowrap">
                  Gọn việc trọn nhịp
                </span>
              </div>
            )}
          </button>

          {/* Apple Sidebar Toggle Toolbar Button */}
          <button
            type="button"
            onClick={toggleSidebar}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#555558] dark:text-[#a1a1a6] hover:text-[#0088FF] dark:hover:text-[#0091FF] hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-[transform,background-color,color] duration-micro ease-spring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60 shrink-0"
            title={isSidebarCollapsed ? 'Mở rộng thanh bên (Ctrl+\\)' : 'Thu gọn thanh bên (Ctrl+\\)'}
            aria-label={isSidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          >
            <SFSidebarLeft size={16} className={`transition-transform duration-180 ease-spring ${isSidebarCollapsed ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {/* Navigation Items - Native macOS Sidebar Styling with fluid sliding active indicator */}
        <nav aria-label="Điều hướng chính" className="p-3 space-y-2 flex-1 overflow-y-auto select-none">

          {/* Dedicated Tab Track Container with 100% GPU Compositor Sliding Pill */}
          <div className="relative flex flex-col gap-1.5">
            {/* Pure GPU Compositor Sliding Indicator (h-10 + gap-1.5 = 46px exact vertical stride) */}
            <div
              data-layout-id="active-sidebar-pill"
              aria-hidden="true"
              className={`absolute top-0 inset-x-0 mx-auto h-10 fm-primary-pill-surface rounded-full pointer-events-none z-0 will-change-transform transition-[transform,width] duration-300 ease-motion-spring ${
                isSidebarCollapsed ? 'w-10' : 'w-full'
              }`}
              style={{ transform: `translate3d(0, ${activeNavIndex * 46}px, 0)` }}
            />

            {navItems.map((item) => (
              <NavLink
                key={item.to}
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
                    : item.to === '/scanner'
                    ? () => void prefetchScannerPage().catch(() => {})
                    : undefined
                }
                aria-label={isSidebarCollapsed ? item.label : undefined}
                title={isSidebarCollapsed ? item.label : undefined}
                className={({ isActive }) =>
                  `relative z-10 flex items-center ${
                    isSidebarCollapsed ? 'justify-center w-10 h-10 aspect-square shrink-0 mx-auto px-0' : 'gap-3 px-3.5 h-10'
                  } rounded-full text-[13px] transition-colors duration-micro active:scale-[0.98] select-none [-webkit-user-drag:none] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60 ${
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
                      <span className={`truncate whitespace-nowrap flex-1 ${isActive ? 'text-white font-semibold drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]' : ''}`}>
                        {item.label}
                      </span>
                    )}
                    {item.to === '/purchase-orders' && poUrgentCount > 0 && (
                      <span
                        className={cn(
                          'rounded-full leading-none flex items-center justify-center tabular-nums shrink-0 transition-colors duration-micro',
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
            onClick={openImportModal}
            onPointerEnter={() => void loadExcelImportModal().catch(() => {})}
            onFocus={() => void loadExcelImportModal().catch(() => {})}
            aria-label="Nhập / Xuất dữ liệu Excel"
            title="Nhập / Xuất dữ liệu Excel"
            className={`flex items-center ${
              isSidebarCollapsed ? 'justify-center w-11 h-11 aspect-square shrink-0 mx-auto px-0' : 'w-full justify-center gap-2 px-3 py-2.5'
            } rounded-full text-[13px] font-medium text-[#0088FF] dark:text-[#0091FF] liquid-lens-pill hover:!bg-white dark:hover:!bg-white/[0.14] transition-[transform,opacity,background-color,border-color,color] duration-180 ease-spring active:scale-[0.97] touch-manipulation cursor-pointer`}
          >
            <SFTablecells size={16} className="shrink-0 text-[#0088FF] dark:text-[#0091FF]" />
            {!isSidebarCollapsed && <span className="whitespace-nowrap">Nhập / Xuất Excel</span>}
          </button>
        </div>
      </aside>

      {/* ─────────────────── Main Content Canvas ─────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative z-10 bg-[var(--fm-canvas)]">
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
            {/* Mobile Menu Button */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden w-10 h-10 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors duration-micro cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60 shrink-0"
              title="Mở menu"
              aria-label="Mở menu điều hướng"
            >
              <SFLine3Horizontal size={20} />
            </button>

            {/* Mobile Brand Logo */}
            <button
              type="button"
              onClick={handleLogoClick}
              className="md:hidden w-10 h-10 flex items-center justify-center shrink-0 drop-shadow-[0_2px_8px_rgba(91,79,233,0.16)] active:scale-95 transition-transform duration-micro ease-spring cursor-pointer rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60"
              title="Làm mới ứng dụng & dọn bộ nhớ tạm"
              aria-label="Làm mới ứng dụng và dọn bộ nhớ tạm"
            >
              <img src="/apple-app-icon.svg?v=6" alt="Buyo" className="w-full h-full object-contain pointer-events-none" />
            </button>

            <div className="flex items-center gap-2 font-sans truncate min-w-0">
              <h2 className="text-[14px] sm:text-[16px] font-bold text-[#1d1d1f] dark:text-white tracking-tight truncate">
                {pageTitle}
              </h2>
            </div>
          </div>

          {/* Right Floating Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Global Search Capsule (Spotlight pill - Icon on mobile, capsule on desktop) */}
            <button
              type="button"
              onClick={openCommandPalette}
              onPointerEnter={() => void loadCommandPalette().catch(() => {})}
              onFocus={() => void loadCommandPalette().catch(() => {})}
              className="liquid-lens-pill group relative flex items-center justify-center sm:justify-start gap-2.5 w-10 h-10 sm:w-44 md:w-52 lg:w-64 sm:h-9 sm:pl-3 sm:pr-2.5 text-[#5c5c61] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white text-[13px] transform-gpu transition-[transform,background-color,color] duration-140 ease-spring active:duration-75 hover:scale-[1.015] active:scale-[0.96] cursor-pointer"
              aria-label={isMac ? 'Tìm kiếm nhanh (⌘K)' : 'Tìm kiếm nhanh (Ctrl+K)'}
              title={isMac ? 'Tìm kiếm nhanh (⌘K)' : 'Tìm kiếm nhanh (Ctrl+K)'}
            >
              <div className="w-5 h-5 rounded-full bg-[#0088FF]/15 dark:bg-[#0091FF]/20 flex items-center justify-center text-[#0088FF] dark:text-[#0091FF] group-hover:scale-110 transition-transform shrink-0">
                <SFMagnifyingglass size={13} />
              </div>
              <span className="hidden sm:inline-block flex-1 text-left truncate font-normal text-[12.5px] opacity-90 group-hover:opacity-100">
                Tìm kiếm nhanh
              </span>
              <kbd className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-md bg-white dark:bg-white/10 border border-black/10 dark:border-white/10 text-[#5c5c61] dark:text-[#b4b4bb] shadow-2xs group-hover:border-[#0088FF]/30 transition-colors">
                {isMac ? '⌘ K' : 'Ctrl + K'}
              </kbd>
            </button>

            {/* Quick Import / Export Button */}
            {location.pathname !== '/' && (
              <Button
                variant="liquiGlass"
                size="sm"
                onClick={openImportModal}
                onPointerEnter={() => void loadExcelImportModal().catch(() => {})}
                className="hidden sm:inline-flex"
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
                className="liquid-lens-circle w-10 h-10 group cursor-pointer"
                title="Khóa bảo vệ màn hình ngay"
                aria-label="Khóa màn hình làm việc"
              >
                <SFLock size={15} className="text-[#0071e3] dark:text-[#2997ff] group-hover:scale-110 transition-transform duration-200" />
              </button>
            )}

            {/* Quick Note Button - Single unified trigger for Desktop and Mobile */}
            <button
              type="button"
              onClick={() => toggleNote()}
              onPointerEnter={() => void loadQuickNoteWindow().catch(() => {})}
              onPointerDown={() => void loadQuickNoteWindow().catch(() => {})}
              onFocus={() => void loadQuickNoteWindow().catch(() => {})}
              className={cn(
                'liquid-lens-circle w-10 h-10 group relative cursor-pointer active:scale-95 transition-[transform,background-color,color] duration-micro ease-spring',
                isNoteOpen && '!bg-amber-500/18 dark:!bg-amber-400/22 !border-transparent'
              )}
              title={isMac ? 'Ghi chú (⌥N hoặc ⌘J)' : 'Ghi chú (Alt + N hoặc Ctrl + J)'}
              aria-label="Mở hoặc đóng Ghi chú"
              aria-expanded={isNoteOpen}
              aria-pressed={isNoteOpen}
            >
              <SFSquareAndPencil
                size={16}
                className={cn(
                  'text-amber-500 dark:text-amber-400 transition-transform duration-200 ease-spring',
                  isNoteOpen ? 'scale-110 -rotate-3' : 'group-hover:scale-110'
                )}
              />
              {notesCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 text-[9.5px] font-bold leading-none bg-amber-500 text-white rounded-full flex items-center justify-center tabular-nums pointer-events-none">
                  {notesCount}
                </span>
              )}
            </button>

            {/* Theme Toggle - 3D Liquid Lens Circle Button with Expanding Circular Iris Transition */}
            <button
              data-theme-toggle="true"
              onClick={(e) => toggleThemeWithIris(undefined, e)}
              className="liquid-lens-circle w-10 h-10 group cursor-pointer"
              title={
                resolveTheme(theme) === 'dark'
                  ? 'Chế độ Tối - Nhấp để đổi sang Sáng'
                  : 'Chế độ Sáng - Nhấp để đổi sang Tối'
              }
              aria-label="Chuyển chế độ giao diện Sáng / Tối"
              aria-pressed={resolveTheme(theme) === 'dark'}
            >
              {resolveTheme(theme) === 'dark' ? (
                <SFSunMaxFill size={16} className="text-amber-400 group-hover:rotate-45 transition-transform duration-200 ease-spring" />
              ) : (
                <SFMoonFill size={16} className="text-[#0066cc] group-hover:-rotate-12 transition-transform duration-200 ease-spring" />
              )}
            </button>
          </div>
        </header>

        {/* Page Content Viewport - Keep-Alive primary routes for 0ms lag-free switching */}
        <main id="main-content" tabIndex={-1} ref={mainRef} className="adaptive-workspace-main flex-1 pt-0 px-4 sm:px-5 lg:px-6 pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] pb-[calc(6rem+env(safe-area-inset-bottom,0px))] overflow-y-auto overflow-x-hidden fm-scroll-stable overscroll-y-contain [-webkit-overflow-scrolling:touch] focus:outline-none">
          <div className="adaptive-workspace-inner relative max-w-[1680px] mx-auto w-full">
          {hasVisitedWorkspace ? (
            <div
              aria-hidden={!isWorkspaceVisible}
              style={isWorkspaceVisible ? { contentVisibility: 'visible', contain: 'layout style' } : { contentVisibility: 'hidden', contain: 'strict' }}
              className={isWorkspaceVisible ? 'relative opacity-100 transition-opacity duration-150 ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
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
              className={isPOVisible ? 'relative pt-4 sm:pt-5 lg:pt-6 opacity-100 transition-opacity duration-150 ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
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
          {hasVisitedScanner ? (
            <div
              aria-hidden={!isScannerVisible}
              style={isScannerVisible ? { contentVisibility: 'visible', contain: 'layout style' } : { contentVisibility: 'hidden', contain: 'strict' }}
              className={isScannerVisible ? 'relative pt-4 sm:pt-5 lg:pt-6 opacity-100 transition-opacity duration-150 ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
            >
              <ErrorBoundary compact fallbackTitle="Scanner gặp sự cố hiển thị">
                <React.Suspense fallback={<RouteMountSkeleton variant="scanner" />}>
                  <ScannerPage isActive={isScannerVisible} routeSearch={scannerSearchRef.current} />
                </React.Suspense>
              </ErrorBoundary>
            </div>
          ) : isScannerVisible ? (
            <RouteMountSkeleton variant="scanner" />
          ) : null}
          {hasVisitedSettings ? (
            <div
              aria-hidden={!isSettingsVisible}
              style={isSettingsVisible ? { contentVisibility: 'visible', contain: 'layout style' } : { contentVisibility: 'hidden', contain: 'strict' }}
              className={isSettingsVisible ? 'relative opacity-100 transition-opacity duration-150 ease-out' : 'absolute inset-x-0 top-0 h-0 overflow-hidden opacity-0 pointer-events-none select-none'}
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
          <div role="dialog" aria-modal="true" aria-label="Menu điều hướng" className="fixed inset-0 z-drawer md:hidden">
            <div
              className={cn(
                "fixed inset-0 bg-black/50 will-change-[opacity] [transform:translateZ(0)]",
                isMobileMenuClosing ? "liquid-backdrop-exit pointer-events-none" : "liquid-backdrop-enter pointer-events-auto"
              )}
              onClick={handleCloseMobileMenu}
            />
            <div
              className={cn(
                "fixed inset-y-0 left-0 w-[285px] max-w-[85vw] pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] bg-white dark:bg-[#1c1c1e] shadow-2xl flex flex-col z-10 border-r border-black/[0.08] dark:border-white/10 select-none will-change-[transform] [transform:translateZ(0)]",
                isMobileMenuClosing ? "apple-drawer-exit pointer-events-none" : "apple-drawer-enter pointer-events-auto"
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
                  <div className="w-[44px] h-[44px] flex items-center justify-center shrink-0 drop-shadow-[0_3px_10px_rgba(91,79,233,0.16)] group-hover:scale-[1.04] active:scale-95 transition-transform duration-200 ease-spring">
                    <img src="/apple-app-icon.svg?v=6" alt="Buyo" className="w-full h-full object-contain pointer-events-none" />
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col justify-center select-none font-sans antialiased">
                    <span className="font-semibold text-[16px] leading-[1.15] tracking-[-0.025em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap group-hover:text-[#0066cc] dark:group-hover:text-[#2997ff] transition-colors duration-180">
                      Buyo
                    </span>
                    <span className="text-[11.5px] leading-[1.2] font-medium tracking-[-0.01em] text-[#6e6e73] dark:text-[#98989f] mt-0.5 whitespace-nowrap">
                      Gọn việc trọn nhịp
                    </span>
                  </div>
                </button>
                <CloseButton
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
                        `relative flex items-center gap-3 px-3.5 h-11 rounded-full text-[13.5px] transition-[transform,opacity,background-color,border-color,color] duration-150 active:scale-[0.98] select-none [-webkit-user-drag:none] ${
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
                  className="w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[13px] font-medium text-[#0088FF] dark:text-[#0091FF] liquid-lens-pill hover:!bg-white dark:hover:!bg-white/[0.14] transition-[transform,opacity,background-color,border-color,color] duration-180 ease-spring active:scale-[0.97] touch-manipulation cursor-pointer"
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
        <React.Suspense fallback={null}>
          <CommandPalette
            isOpen={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            onOpenImportModal={openImportModal}
          />
        </React.Suspense>
      )}

      {/* Excel Import Modal (Mounted immediately on first open, kept mounted so close animation completes) */}
      {(importModalOpen || hasOpenedImportModal) && (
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
      )}

      {/* Quick Note Interactive Window (Immediate mount on open, prefetched on idle) */}
      {(isNoteOpen || hasOpenedQuickNote) && (
        <ErrorBoundary compact fallbackTitle="Cửa sổ Ghi chú nhanh gặp sự cố">
          <React.Suspense fallback={null}>
            <QuickNoteWindow />
          </React.Suspense>
        </ErrorBoundary>
      )}

      {/* Local Privacy Screen Shield */}
      <LocalLockScreen />
    </div>
  );
};
