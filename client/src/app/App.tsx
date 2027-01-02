import { BrowserRouter } from 'react-router-dom';
import toast, { resolveValue, useToaster } from 'react-hot-toast';
import type { Toast, ToastPosition } from 'react-hot-toast';
import { isExclusiveToastGateHeld, subscribeExclusiveToastGate } from '@/lib/exclusiveToastGate';
import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SFCheckmarkCircleFill, SFExclamationmarkCircle, SFInfoCircle, SFArrowClockwise, SFXmark } from 'sf-symbols-lib';
import { Analytics } from '@vercel/analytics/react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import RoutesConfig from './routes';
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { useSecurityStore } from '@/stores/security-store';
import { clearWorkspaceDataCache, prefetchWorkspaceData } from '@/features/workspace/hooks/useWorkspaceData';
import { autoBackupManager } from '@/services/autoBackupManager';
import { subscribeToNoteStorageRefresh, subscribeToPOStorageRefresh } from '@/services/storage/workspaceSync';
import { warmupBackend } from '@/lib/api';
import { zIndexTokens } from '@/lib/designTokens';
import {
  SW_UPDATE_BROADCAST_CHANNEL,
  SW_UPDATE_POLL_INTERVAL_MS,
  createThrottledUpdateChecker,
  decideControllerChangeAction,
  decideWaitingWorkerAction,
  fetchLatestBuildId,
  isNewerBuildAvailable,
  queryWorkerBuildId,
  readAppBuildId,
} from '@/lib/swUpdate';
import { logRecoveredError } from '@/lib/logger';
import { useReducedMotion } from '@/lib/motion';
import { getEffectiveReducedMotion } from '@/lib/reducedMotion';

/**
 * ThemeSync - listens to the store theme, resolves system/auto preference,
 * and syncs the `dark` class on <html> with a smooth Apple crossfade transition.
 * Also reacts to OS preference changes in real-time so theme auto-updates when
 * user changes system setting.
 */
function ThemeSync() {
  const theme = useUiStore((state) => state.theme);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    let transitionTimer: number | null = null;
    const applyTheme = () => {
      const resolved = resolveTheme(theme);
      const root = document.documentElement;
      const isCurrentlyDark = root.classList.contains('dark');
      const willBeDark = resolved === 'dark';

      const syncThemeColorMeta = (dark: boolean) => {
        const color = dark ? '#1c1c1e' : '#ffffff';
        const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
        if (metas.length > 0) {
          metas.forEach((m) => {
            m.removeAttribute('media');
            m.setAttribute('content', color);
          });
        } else {
          const meta = document.createElement('meta');
          meta.name = 'theme-color';
          meta.content = color;
          document.head.appendChild(meta);
        }
      };

      // On initial mount, apply without triggering a transition jump
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        if (willBeDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
        syncThemeColorMeta(willBeDark);
        return;
      }

      // Passive theme switch (e.g. system preference or auto-time change)
      if (isCurrentlyDark !== willBeDark) {
        if (!root.dataset.themeTransition && !getEffectiveReducedMotion()) {
          root.classList.add('theme-transition');
          if (transitionTimer !== null) window.clearTimeout(transitionTimer);
          transitionTimer = window.setTimeout(() => {
            transitionTimer = null;
            root.classList.remove('theme-transition');
          }, 240);
        }
        if (willBeDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      }
      syncThemeColorMeta(willBeDark);
    };

    applyTheme();

    const clearTransitionTimer = () => {
      if (transitionTimer !== null) {
        window.clearTimeout(transitionTimer);
        transitionTimer = null;
      }
      document.documentElement.classList.remove('theme-transition');
    };

    if (theme === 'auto_time') {
      const handleVisibility = () => {
        if (document.visibilityState === 'visible') applyTheme();
      };
      const interval = setInterval(() => {
        if (document.visibilityState === 'visible') applyTheme();
      }, 30_000);
      document.addEventListener('visibilitychange', handleVisibility);
      return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', handleVisibility);
        clearTransitionTimer();
      };
    }

    if (theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyTheme);
      return () => {
        mq.removeEventListener('change', applyTheme);
        clearTransitionTimer();
      };
    }

    return clearTransitionTimer;
  }, [theme]);

  return null;
}

function WorkspaceDataBootstrap() {
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const loadOrders = usePOStore((s) => s.loadOrders);
  const isLocked = useSecurityStore((s) => s.isLocked);

  useEffect(() => {
    if (isLocked) {
      clearWorkspaceDataCache();
      // Loaded preview engines subscribe to this local event; don't load Office on lock.
      window.dispatchEvent(new Event('buyo:clear-office-preview'));
      return;
    }

    let cancelled = false;
    let stopKeyMonitor: (() => void) | null = null;
    let stopWatcher: (() => void) | null = null;

    // Ensure auto-backup manager initializes cleanly after unlock
    autoBackupManager.init().catch(() => {});

    // Load local IndexedDB notes, purchase orders & workspace tables immediately when unlocked
    loadNotes().catch(() => {});
    loadOrders({ silent: true }).catch(() => {});
    prefetchWorkspaceData().catch(() => {});

    // PO mutations from other tabs do not update this tab's Zustand store.
    // Coalesce a burst of batch updates and request an authoritative trailing load.
    const stopPOSync = subscribeToPOStorageRefresh(
      window,
      () => { void loadOrders({ silent: true, refresh: true }).catch(() => {}); },
      () => cancelled || useSecurityStore.getState().isLocked,
    );

    const stopNoteSync = subscribeToNoteStorageRefresh(
      window,
      () => { void loadNotes({ refresh: true, canApply: () => !cancelled && !useSecurityStore.getState().isLocked }).catch(() => {}); },
      () => cancelled || useSecurityStore.getState().isLocked,
    );

    // Wake up Render stateless proxy early (fire-and-forget)
    warmupBackend();

    // The reminder scheduler is not needed for the initial render. Start it
    // immediately after unlocked mount in its own chunk, with StrictMode and
    // lock/unmount cancellation so a late import cannot start a stale watcher.
    void import('@/services/reminderService')
      .then(({ reminderService }) => {
        if (!cancelled) stopWatcher = reminderService.startMonitoring();
      })
      .catch(() => {});

    // Defer loading apiKeyHealth chunk past initial startup paint (monitor waits 3s before probing anyway)
    const keyMonitorBootTimer = window.setTimeout(() => {
      if (cancelled) return;
      void import('@/services/apiKeyHealth')
        .then(({ startApiKeyHealthMonitor }) => {
          if (cancelled) return;
          stopKeyMonitor = startApiKeyHealthMonitor();
        })
        .catch(() => {});
    }, 2500);

    return () => {
      cancelled = true;
      window.clearTimeout(keyMonitorBootTimer);
      stopPOSync();
      stopNoteSync();
      stopWatcher?.();
      stopKeyMonitor?.();
    };
  }, [isLocked, loadNotes, loadOrders]);

  return null;
}

function LowPowerSync() {
  const lowPowerMode = useUiStore((state) => state.lowPowerMode);
  const reducedMotion = useReducedMotion();

  useLayoutEffect(() => {
    const root = document.documentElement;
    // System motion opt-in affects animation only; hardware low-power remains
    // an independent switch for other performance features and surface colors.
    root.setAttribute('data-low-power', lowPowerMode ? 'true' : 'false');
    root.setAttribute('data-reduced-motion', reducedMotion ? 'true' : 'false');
    if (reducedMotion) root.classList.remove('theme-transition');
  }, [lowPowerMode, reducedMotion]);

  return null;
}

function UpdateAvailableToast({
  toastId,
  onReload,
  onDismiss,
}: {
  toastId: string;
  onReload: () => void;
  onDismiss: () => void;
}) {
  const [isUpdating, setIsUpdating] = useState(false);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`flex items-center justify-center max-w-full min-w-0 transition-[transform,opacity] duration-modal ease-spring ${
        isUpdating ? 'px-2 py-0.5' : ''
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-full bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#4da6ff] flex items-center justify-center shrink-0">
          {/* Keep the same rotating node while ready and while applying the update. */}
          <span
            aria-hidden="true"
            className="apple-continuous-spin w-[15px] h-[15px] shrink-0"
          >
            <SFArrowClockwise size={15} />
          </span>
        </div>
        <div className="min-w-0 text-left">
          <div className="text-[13px] font-semibold leading-[1.2] tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            {isUpdating ? 'Đang cập nhật Buyo...' : 'Bản cập nhật mới'}
          </div>
          <div className="text-[11.5px] font-normal text-[#6e6e73] dark:text-[#a1a1a6] leading-[1.25] mt-0.5 truncate">
            {isUpdating ? 'Đang tải phiên bản mới nhất' : 'Phiên bản mới nhất đã sẵn sàng'}
          </div>
        </div>
      </div>

      {/* Smooth horizontal grid-collapse so pill re-centers around the center axis on update */}
      <div
        aria-hidden={isUpdating}
        className={`grid shrink-0 transition-[grid-template-columns,opacity,transform,margin] duration-spatial ease-spring ${
          isUpdating
            ? 'grid-cols-[0fr] opacity-0 scale-90 ml-0 pointer-events-none'
            : 'grid-cols-[1fr] opacity-100 scale-100 ml-3'
        }`}
      >
        <div className="overflow-hidden flex items-center gap-1.5">
          <button
            type="button"
            disabled={isUpdating}
            tabIndex={isUpdating ? -1 : 0}
            onClick={() => {
              if (isUpdating) return;
              setIsUpdating(true);
              onReload();
            }}
            className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold whitespace-nowrap text-white bg-[#0071e3] hover:bg-[#0077ed] active:scale-[0.96] transition-[background-color,transform] duration-micro ease-spring cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50"
          >
            Cập nhật
          </button>
          <button
            type="button"
            disabled={isUpdating}
            tabIndex={isUpdating ? -1 : 0}
            onClick={() => {
              onDismiss();
              toast.dismiss(toastId);
            }}
            aria-label="Để sau"
            title="Để sau"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/10 active:scale-90 transition-[color,background-color,transform] duration-micro ease-spring cursor-pointer"
          >
            <SFXmark size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}

function ServiceWorkerUpdater() {
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.protocol !== 'https:') {
      return;
    }
    const hasServiceWorker = 'serviceWorker' in navigator;

    const appBuildId = readAppBuildId();
    const SW_REG_UPDATE_INTERVAL_MS = 5 * 60_000;
    let isDisposed = false;
    let refreshing = false;
    let userConfirmedReload = false;
    let dismissedBuildId: string | null = null;
    let lastSwRegUpdateAt = 0;
    let reloadFallbackTimer: number | null = null;
    let pollTimer: number | null = null;
    let activeReg: ServiceWorkerRegistration | null = null;
    let activeInstallingWorker: ServiceWorker | null = null;
    const updateChannel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel(SW_UPDATE_BROADCAST_CHANNEL)
      : null;

    const triggerReload = () => {
      if (refreshing) return;
      refreshing = true;
      if (reloadFallbackTimer !== null) {
        window.clearTimeout(reloadFallbackTimer);
        reloadFallbackTimer = null;
      }
      window.location.reload();
    };

    const applyCleanUpdate = async (waitingWorker?: ServiceWorker | null) => {
      if (userConfirmedReload) return;
      userConfirmedReload = true;
      const startedAt = Date.now();
      const MIN_SMOOTH_MS = 380;

      const finishReload = () => {
        const elapsed = Date.now() - startedAt;
        const remaining = Math.max(0, MIN_SMOOTH_MS - elapsed);
        if (remaining > 0) {
          reloadFallbackTimer = window.setTimeout(triggerReload, remaining);
        } else {
          triggerReload();
        }
      };

      // The waiting worker has already validated its build-specific cache. Never
      // delete that cache or the previous shell while activating an update.

      const targetWaiting = waitingWorker ?? activeReg?.waiting ?? null;
      if (targetWaiting && targetWaiting.state !== 'redundant') {
        try {
          targetWaiting.postMessage({ type: 'SKIP_WAITING' });
        } catch {
          // Fallback below reloads if controllerchange does not arrive.
        }
        // Safety fallback if controllerchange never fires; spinner continues rotating until reload
        reloadFallbackTimer = window.setTimeout(triggerReload, 1200);
        return;
      }

      // Detected early via /version.json before waiting SW finished installing:
      // pull latest SW registration; network-first navigation fetches the new build.
      if (activeReg) {
        await activeReg.update().catch(() => undefined);
        if (activeReg.waiting && activeReg.waiting.state !== 'redundant') {
          try {
            activeReg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } catch (err) { logRecoveredError('App', err); }
          reloadFallbackTimer = window.setTimeout(triggerReload, 900);
          return;
        }
      }
      finishReload();
    };

    const showUpdateToast = (onReload: () => void, targetBuildId: string | null = null) => {
      if (isDisposed || userConfirmedReload) return;
      const dismissKey = targetBuildId || '__unknown_build__';
      if (dismissedBuildId && dismissedBuildId === dismissKey) return;
      toast(
        (t) => (
          <UpdateAvailableToast
            toastId={t.id}
            onReload={onReload}
            onDismiss={() => {
              dismissedBuildId = dismissKey;
            }}
          />
        ),
        { id: 'sw-update-available', duration: Infinity }
      );
    };

    const promptUpdate = (waitingWorker: ServiceWorker, swBuildId: string | null = null) => {
      showUpdateToast(() => {
        void applyCleanUpdate(waitingWorker);
      }, swBuildId);
    };

    const handleWaitingWorker = async (waitingWorker: ServiceWorker) => {
      if (isDisposed || !navigator.serviceWorker.controller) return;
      const swBuildId = await queryWorkerBuildId(waitingWorker);
      if (isDisposed) return;
      const action = decideWaitingWorkerAction(appBuildId, swBuildId);
      if (action === 'activate-silently') {
        // Page already loaded this exact build via Network-First navigation:
        // let the matching SW take over in the background without prompting or reloading.
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        return;
      }
      promptUpdate(waitingWorker, swBuildId);
    };

    const handleControllerChange = async () => {
      if (isDisposed || refreshing) return;
      if (userConfirmedReload) {
        triggerReload();
        return;
      }
      const activeSwBuildId = await queryWorkerBuildId(navigator.serviceWorker.controller);
      if (isDisposed || refreshing) return;
      const action = decideControllerChangeAction(userConfirmedReload, appBuildId, activeSwBuildId);
      if (action === 'reload') {
        triggerReload();
      } else if (action === 'prompt-reload') {
        showUpdateToast(() => {
          void applyCleanUpdate(null);
        }, activeSwBuildId);
      }
    };
    if (hasServiceWorker) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    }

    const handleStateChange = () => {
      if (
        !isDisposed &&
        activeInstallingWorker &&
        activeInstallingWorker.state === 'installed' &&
        navigator.serviceWorker.controller
      ) {
        void handleWaitingWorker(activeInstallingWorker);
      }
    };

    const watchInstallingWorker = (worker: ServiceWorker | null) => {
      if (activeInstallingWorker) {
        activeInstallingWorker.removeEventListener('statechange', handleStateChange);
      }
      activeInstallingWorker = worker;
      if (!worker) return;
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        void handleWaitingWorker(worker);
        return;
      }
      worker.addEventListener('statechange', handleStateChange);
    };

    const handleUpdateFound = () => {
      if (isDisposed || !activeReg) return;
      watchInstallingWorker(activeReg.installing);
    };

    const checkForUpdates = createThrottledUpdateChecker(async () => {
      if (isDisposed) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const remoteBuildId = await fetchLatestBuildId();
      if (isDisposed) return;

      const hasNewerRemote = isNewerBuildAvailable(appBuildId, remoteBuildId);
      const now = Date.now();
      const shouldPollSwReg =
        Boolean(activeReg) &&
        (hasNewerRemote || now - lastSwRegUpdateAt >= SW_REG_UPDATE_INTERVAL_MS);

      if (shouldPollSwReg && activeReg) {
        lastSwRegUpdateAt = now;
        await activeReg.update().catch(() => undefined);
        if (isDisposed) return;
      }

      if (hasServiceWorker && activeReg?.waiting && navigator.serviceWorker.controller) {
        void handleWaitingWorker(activeReg.waiting);
        return;
      }
      if (hasNewerRemote) {
        try {
          updateChannel?.postMessage({ type: 'UPDATE_AVAILABLE', buildId: remoteBuildId });
        } catch (err) { logRecoveredError('App', err); }
        showUpdateToast(() => {
          void applyCleanUpdate(activeReg?.waiting ?? null);
        }, remoteBuildId);
      }
    });

    if (updateChannel) {
      updateChannel.onmessage = (event: MessageEvent<{ type?: string; buildId?: string }>) => {
        if (isDisposed || event.data?.type !== 'UPDATE_AVAILABLE') return;
        if (isNewerBuildAvailable(appBuildId, event.data.buildId ?? null)) {
          void checkForUpdates(true);
        }
      };
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates();
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted || document.visibilityState === 'visible') {
        void checkForUpdates(true);
      }
    };

    const handleFocus = () => {
      void checkForUpdates();
    };

    const handleOnline = () => {
      void checkForUpdates(true);
    };

    const startUpdateListeners = () => {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('pageshow', handlePageShow);
      window.addEventListener('focus', handleFocus);
      window.addEventListener('online', handleOnline);
      pollTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void checkForUpdates();
        }
      }, SW_UPDATE_POLL_INTERVAL_MS);
    };

    const registerSw = async () => {
      startUpdateListeners();
      // Kick off immediate /version.json check in parallel with SW registration for fastest detection
      void checkForUpdates(true);
      if (!hasServiceWorker) {
        return;
      }
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
        if (isDisposed) return;
        activeReg = reg;
        reg.addEventListener('updatefound', handleUpdateFound);
        if (reg.waiting && navigator.serviceWorker.controller) {
          void handleWaitingWorker(reg.waiting);
        } else if (reg.installing) {
          watchInstallingWorker(reg.installing);
        } else {
          void reg.update().catch(() => undefined);
        }
      } catch {
        // /version.json polling remains active even if SW registration fails
      }
    };

    void registerSw();

    return () => {
      isDisposed = true;
      if (reloadFallbackTimer !== null) {
        window.clearTimeout(reloadFallbackTimer);
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
      if (activeReg) {
        activeReg.removeEventListener('updatefound', handleUpdateFound);
      }
      if (activeInstallingWorker) {
        activeInstallingWorker.removeEventListener('statechange', handleStateChange);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      if (hasServiceWorker) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
      if (updateChannel) {
        updateChannel.onmessage = null;
        updateChannel.close();
      }
    };
  }, []);

  return null;
}

const MAX_VISIBLE_TOASTS = 2;

// Own the react-hot-toast renderer so independent pause reasons (hover and
// fullscreen ownership) cannot resume one another's timer. Slot positions
// still use the library's measured offsets and existing enter/exit tokens.
function WorkspaceToastSlot({toastItem, position, offset, updateHeight, children}: {
  toastItem: Toast; position: ToastPosition; offset: number;
  updateHeight:(id:string,height:number)=>void; children:React.ReactNode;
}) {
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const el=ref.current;if(!el)return;
    let height=-1;
    const measure=()=>{const next=el.getBoundingClientRect().height;if(next!==height){height=next;updateHeight(toastItem.id,next);}};
    measure();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    observer?.observe(el);return()=>observer?.disconnect();
  },[toastItem.id,updateHeight]);
  const top=position.startsWith('top');
  return <div ref={ref} style={{position:'absolute',left:0,right:0,top:top?0:undefined,bottom:top?undefined:0,
    display:'flex',justifyContent:position.endsWith('center')?'center':position.endsWith('right')?'flex-end':'flex-start',
    transform:`translateY(${offset*(top?1:-1)}px)`,transition:'transform var(--motion-duration-popover) var(--motion-ease-fluid)',
    zIndex:toastItem.visible?9999:undefined,pointerEvents:'none'}}>{children}</div>;
}
const WORKSPACE_TOAST_OPTIONS={duration:2200,success:{duration:1800},error:{duration:4200}};

function WorkspaceToaster() {
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false
  );
  const { toasts, handlers } = useToaster(WORKSPACE_TOAST_OPTIONS);
  const exclusive = useSyncExternalStore(subscribeExclusiveToastGate,isExclusiveToastGateHeld,()=>false);
  const [hoveredId,setHoveredId]=useState<string|null>(null);
  const pausedRef=useRef(false);
  const endPauseRef=useRef(handlers.endPause);endPauseRef.current=handlers.endPause;
  useEffect(()=>()=>{if(pausedRef.current){pausedRef.current=false;endPauseRef.current();}},[]);
  const hoverActive=hoveredId!==null&&toasts.some(t=>t.visible&&t.id===hoveredId);
  // An exclusive viewport is invisible/inert to the HUD, but the original
  // notification remains in the same store and its timer is paused.
  useLayoutEffect(()=>{
    if(exclusive&&hoveredId!==null)setHoveredId(null);
    const pause=exclusive||hoverActive;
    if(pause===pausedRef.current)return;
    pausedRef.current=pause;
    if(pause)handlers.startPause();else handlers.endPause();
  },[exclusive,hoverActive,hoveredId,handlers.startPause,handlers.endPause]);
  const isLocked = useSecurityStore((s) => s.isLocked);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  // Security: clear non-system toasts immediately whenever screen lock activates
  useEffect(() => {
    if (!isLocked) return;
    toasts
      .filter((t) => t.visible && t.id !== 'sw-update-available')
      .forEach((t) => toast.dismiss(t.id));
  }, [isLocked, toasts]);

  // Prevent toast flooding: keep at most MAX_VISIBLE_TOASTS normal toasts visible (never evict update toast)
  useEffect(() => {
    toasts
      .filter((t) => t.visible && t.id !== 'sw-update-available')
      .filter((_, idx) => idx >= MAX_VISIBLE_TOASTS)
      .forEach((t) => toast.dismiss(t.id));
  }, [toasts]);

  // A toast is a global viewport HUD, not part of the scrolling main pane.
  // Symmetric safe-area insets keep it centered when sidebars or dialogs move.
  const desktopInset = 'max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px))';
  const mobileInset = 'max(12px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px))';

  return (
    <div
      data-rht-toaster=""
      data-toast-exclusive={exclusive}
      inert={exclusive || undefined}
      aria-hidden={exclusive || undefined}
      className="apple-toaster-container pointer-events-none"
      style={{
        ...(isMobileViewport
          ? {
              bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)',
              left: mobileInset,
              right: mobileInset,
            }
          : {
              top: 'calc(env(safe-area-inset-top, 0px) + 10px)',
              left: desktopInset,
              right: desktopInset,
            }),
        zIndex:zIndexTokens.toast,
        pointerEvents: 'none',
        visibility:exclusive?'hidden':undefined,
      }}
    >
      {toasts.map((t) => {
        const isSuccess = t.type === 'success';
        const isError = t.type === 'error';
        const isLoading = t.type === 'loading';
        const resolvedMsg = resolveValue(t.message, t);
        const isCustomReactNode = typeof resolvedMsg !== 'string' && typeof resolvedMsg !== 'number';
        const isUpdateToast = t.id === 'sw-update-available';
        const isActionPillToast = Boolean(t.className?.includes('toast-action-pill'));
        // Passive status messages must never intercept the underlying control.
        // react-hot-toast pauses timers on hover, so a toast over a toolbar
        // could otherwise keep blocking the very button the user is targeting.
        // Rich actions (undo, relink, update, reminders) remain interactive.
        const interactiveToast = isCustomReactNode || isUpdateToast || isActionPillToast;
        const variantClass = isUpdateToast
          ? 'toast-update'
          : isActionPillToast
          ? 'toast-action-pill'
          : isCustomReactNode
          ? 'toast-rich'
          : '';
        const extraClassName = t.className
          ? t.className
              .split(/\s+/)
              .filter((cls) => cls && cls !== 'toast-action-pill' && cls !== 'toast-rich' && cls !== 'toast-update')
              .join(' ')
          : '';

        const defaultPosition:ToastPosition=isMobileViewport ? 'bottom-center' : 'top-center';
        const position=t.position||defaultPosition;
        return (
          <WorkspaceToastSlot key={t.id} toastItem={t} position={position} offset={handlers.calculateOffset(t,{gutter:8,defaultPosition})} updateHeight={handlers.updateHeight}>
          <div
            role={isError ? 'alert' : 'status'}
            aria-live={isError ? 'assertive' : 'polite'}
            data-toast-interactive={interactiveToast}
            style={{ pointerEvents: t.visible && interactiveToast && !exclusive ? 'auto' : 'none' }}
            onPointerEnter={interactiveToast&&!exclusive?e=>{if(e.pointerType==='mouse')setHoveredId(t.id);}:undefined}
            onPointerLeave={interactiveToast?()=>setHoveredId(id=>id===t.id?null:id):undefined}
            onClick={interactiveToast && !isUpdateToast ? () => toast.dismiss(t.id) : undefined}
            className={`liquid-glass-macos27-toast ${variantClass} ${extraClassName} group ${
              isUpdateToast || !interactiveToast ? 'cursor-default' : 'cursor-pointer'
            } select-none ${
              t.visible ? 'apple-toast-enter' : 'apple-toast-exit pointer-events-none'
            }`}
          >
            {isCustomReactNode ? (
              // Custom Rich Notification or Compact Action Pill
              <div className={`z-10 ${isActionPillToast || isUpdateToast ? 'w-fit' : 'w-full'} min-w-0`}>
                {resolvedMsg}
              </div>
            ) : (
              // Standard Apple HIG Solid-Surface HUD Toast
              <>
                <div
                  aria-hidden="true"
                  className={`shrink-0 flex items-center justify-center w-6 h-6 rounded-full text-white transition-transform duration-popover group-hover:scale-105 ${
                    isSuccess
                      ? 'bg-[#34c759]'
                      : isError
                      ? 'bg-[#ff3b30]'
                      : 'bg-[#0071e3]'
                  }`}
                >
                  {isSuccess && <SFCheckmarkCircleFill size={15} />}
                  {isError && <SFExclamationmarkCircle size={15} />}
                  {isLoading && (
                    <span className="apple-continuous-spin w-[15px] h-[15px] shrink-0">
                      <SFArrowClockwise size={15} className="block" />
                    </span>
                  )}
                  {!isSuccess && !isError && !isLoading && <SFInfoCircle size={15} />}
                </div>

                {/* Apple Typography Message Label - Balanced Wrap & Optical Alignment */}
                <span className="text-[13px] leading-snug font-medium text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight z-10 min-w-0 break-words whitespace-normal max-w-[380px]">
                  {resolvedMsg}
                </span>
              </>
            )}
          </div>
          </WorkspaceToastSlot>
        );
      })}
    </div>
  );
}

const ANALYTICS_OPT_OUT_KEY = 'buyo_analytics_opt_out';

function readAnalyticsEnabled(): boolean {
  if (import.meta.env.VITE_ENABLE_VERCEL_ANALYTICS !== 'true') return false;
  if (typeof navigator !== 'undefined') {
    const dnt =
      navigator.doNotTrack ||
      (window as unknown as { doNotTrack?: string }).doNotTrack;
    if (dnt === '1' || dnt === 'yes') return false;
  }
  try {
    return window.localStorage.getItem(ANALYTICS_OPT_OUT_KEY) !== '1';
  } catch {
    return true;
  }
}

function ConsentAwareAnalytics() {
  const [enabled, setEnabled] = useState<boolean>(readAnalyticsEnabled);

  useEffect(() => {
    const sync = () => setEnabled(readAnalyticsEnabled());
    window.addEventListener('buyo:analytics-pref-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('buyo:analytics-pref-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return enabled ? <Analytics /> : null;
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeSync />
      <LowPowerSync />
      <WorkspaceDataBootstrap />
      <ServiceWorkerUpdater />
      <ErrorBoundary>
        <Suspense fallback={null}>
          <RoutesConfig />
        </Suspense>
      </ErrorBoundary>
      <ConsentAwareAnalytics />
      <WorkspaceToaster />
    </BrowserRouter>
  );
}
