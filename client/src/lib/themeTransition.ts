import { flushSync } from 'react-dom';
import { resolveTheme, useUiStore, Theme } from '@/stores/ui-store';
import { motionTokens } from '@/lib/motion';
import { getEffectiveReducedMotion, subscribeEffectiveReducedMotion } from '@/lib/reducedMotion';

/** Guard & cancellation handles for rapid theme switching */
let isTransitioning = false;
let activeViewTransition: { skipTransition?: () => void } | null = null;
let activeCleanupFn: (() => void) | null = null;
let activePulse: Animation | null = null;
let latestRequest = 0;
let requestedTheme: Theme | null = null;

function applyThemeNow(target: Theme) {
  document.documentElement.classList.toggle('dark', resolveTheme(target) === 'dark');
  if (useUiStore.getState().theme !== target) useUiStore.getState().setTheme(target);
}

/** Snapshot layers must never swallow the next real input. End a running iris
 * immediately when the user starts a different action, without consuming it. */
function settleOnInteraction(settle: () => void) {
  document.addEventListener('pointerdown', settle, true);
  document.addEventListener('keydown', settle, true);
  return () => {
    document.removeEventListener('pointerdown', settle, true);
    document.removeEventListener('keydown', settle, true);
  };
}

/**
 * Executes a hardware-accelerated circular iris theme transition originating
 * directly from the clicked button coordinates; actual frame rate depends on device/browser.
 *
 * - Sáng -> Tối: Vùng tối nở to từ nút bấm lan ra toàn màn hình (circle(0px) -> circle(maxRadius)).
 * - Tối -> Sáng: Bóng tối thu nhỏ dần về lại nút bấm để lộ giao diện sáng (circle(maxRadius) -> circle(0px)).
 *
 * Built on Native View Transitions API with synchronous React DOM flush (flushSync)
 * to apply the requested theme before the browser captures its new snapshot.
 */
export const toggleThemeWithIris = (
  targetTheme?: Theme,
  event?: React.MouseEvent | MouseEvent
) => {
  const { theme } = useUiStore.getState();
  // A second click can arrive before the first native snapshot callback.
  // Toggle relative to the last requested theme, not stale persisted state.
  const previousTarget = requestedTheme ?? theme;
  const currentResolved = resolveTheme(theme);
  const nextTarget: Theme = targetTheme || (resolveTheme(previousTarget) === 'dark' ? 'light' : 'dark');
  const nextResolved = resolveTheme(nextTarget);
  const interrupted = isTransitioning;
  const request = ++latestRequest;

  if (interrupted) {
    try { activeViewTransition?.skipTransition?.(); } catch { /* optional browser API */ }
    activeViewTransition = null;
    activeCleanupFn?.();
  }
  activePulse?.cancel();
  activePulse = null;
  requestedTheme = nextTarget;
  // Do not start another snapshot animation over a partially captured frame.
  // The final theme is committed immediately when interrupted or motion is reduced.
  if (getEffectiveReducedMotion()) {
    applyThemeNow(nextTarget);
    requestedTheme = null;
    return;
  }
  if (interrupted || currentResolved === nextResolved) {
    applyThemeNow(nextTarget);
    requestedTheme = null;
    return;
  }

  const isGoingDark = nextResolved === 'dark';

  // Determine button origin coordinates (x, y) and trigger tactile spring pulse on button
  let x = window.innerWidth - 60;
  let y = 30;
  let originEl: HTMLElement | null = null;

  if (event) {
    const currentTarget = (event.currentTarget || event.target) as HTMLElement | null;
    if (currentTarget && typeof currentTarget.getBoundingClientRect === 'function') {
      originEl = currentTarget;
      const rect = currentTarget.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
    } else if ('clientX' in event && typeof event.clientX === 'number' && event.clientX > 0) {
      x = event.clientX;
      y = event.clientY;
    }
  } else {
    const btn = (
      document.querySelector('[data-theme-toggle]') ||
      document.querySelector('button[aria-label*="Sáng / Tối"]') ||
      document.querySelector('button[aria-label*="Chủ đề"]')
    ) as HTMLElement | null;
    if (btn) {
      originEl = btn;
      const rect = btn.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
    }
  }

  if (originEl && typeof originEl.animate === 'function') {
    try {
      const pulse = originEl.animate(
        [
          { transform: 'scale(1)' },
          { transform: 'scale(0.86)' },
          { transform: 'scale(1.06)' },
          { transform: 'scale(1)' },
        ],
        { duration: 360, easing: motionTokens.easing.spring }
      );
      activePulse = pulse;
      const stopWatching = subscribeEffectiveReducedMotion(() => {
        if (getEffectiveReducedMotion()) pulse.cancel();
      });
      const finishPulse = () => {
        stopWatching();
        if (activePulse === pulse) activePulse = null;
      };
      void pulse.finished.then(finishPulse, finishPulse);
    } catch {
      // ignore if animations unsupported
    }
  }

  // Calculate distance from (x, y) to the farthest corner of the viewport (+ 36px subpixel pad)
  const endRadius =
    Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    ) + 36;

  if (typeof document.startViewTransition === 'function') {
    runViewTransition(x, y, endRadius, isGoingDark, nextTarget, request);
  } else {
    runGpuOverlayFallback(x, y, endRadius, isGoingDark, nextTarget, request);
  }
};

/**
 * Native View Transitions implementation with bounded cleanup
 */
function runViewTransition(
  x: number,
  y: number,
  endRadius: number,
  isGoingDark: boolean,
  nextTarget: Theme,
  request: number
) {
  isTransitioning = true;
  const root = document.documentElement;

  // Clear any leftover passive crossfade class so it cannot fight the View Transition snapshot
  root.classList.remove('theme-transition');

  // Set CSS Custom Properties before startViewTransition so the compositor applies clip-path from Frame 0
  const durationMs = isGoingDark
    ? motionTokens.duration.themeIris
    : motionTokens.duration.themeIrisClose;
  const easing = isGoingDark
    ? motionTokens.easing.iris
    : motionTokens.easing.irisClose;

  root.style.setProperty('--iris-x', `${x.toFixed(1)}px`);
  root.style.setProperty('--iris-y', `${y.toFixed(1)}px`);
  root.style.setProperty('--iris-r', `${endRadius.toFixed(1)}px`);
  root.style.setProperty('--iris-duration', `${durationMs}ms`);
  root.style.setProperty('--iris-easing', easing);

  // Signal CSS whether this transition is to-dark or to-light for z-index layering and declarative CSS animation
  root.dataset.themeTransition = isGoingDark ? 'to-dark' : 'to-light';
  root.dataset.themeCapturing = 'true';

  let hasCleanedUp = false;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatching = () => {};
  let stopInteraction = () => {};
  const cleanup = () => {
    if (hasCleanedUp) return;
    hasCleanedUp = true;
    stopWatching();
    stopInteraction();
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (activeCleanupFn === cleanup) {
      activeCleanupFn = null;
    }
    delete root.dataset.themeTransition;
    delete root.dataset.themeCapturing;
    root.style.removeProperty('--iris-x');
    root.style.removeProperty('--iris-y');
    root.style.removeProperty('--iris-r');
    root.style.removeProperty('--iris-duration');
    root.style.removeProperty('--iris-easing');
    isTransitioning = false;
    if (latestRequest === request) requestedTheme = null;
  };
  activeCleanupFn = cleanup;

  // Fail-safe guard: guaranteed cleanup within duration + buffer
  const settle = () => {
    if (hasCleanedUp || latestRequest !== request) return;
    try { activeViewTransition?.skipTransition?.(); } catch { /* optional browser API */ }
    applyThemeNow(nextTarget);
    cleanup();
  };
  safetyTimer = setTimeout(settle, durationMs + 600);

  try {
    const transition = document.startViewTransition(() => {
      if (latestRequest !== request || hasCleanedUp) return;
      // Flush the requested theme before the browser captures its new snapshot.
      flushSync(() => applyThemeNow(nextTarget));
    });
    activeViewTransition = transition;
    stopInteraction = settleOnInteraction(settle);
    stopWatching = subscribeEffectiveReducedMotion(() => {
      if (getEffectiveReducedMotion()) settle();
    });
    // Freeze nested transitions only during capture, not the entire iris.
    void Promise.resolve(transition.ready).then(() => {
      if (latestRequest === request && !hasCleanedUp) delete root.dataset.themeCapturing;
    }, () => {});

    Promise.resolve(transition.finished)
      .catch(() => {})
      .finally(() => {
        if (activeViewTransition === transition) {
          activeViewTransition = null;
        }
        if (!hasCleanedUp && latestRequest === request) applyThemeNow(nextTarget);
        cleanup();
      });
  } catch {
    activeViewTransition = null;
    cleanup();
    if (latestRequest !== request) return;
    requestedTheme = nextTarget;
    runGpuOverlayFallback(x, y, endRadius, isGoingDark, nextTarget, request);
  }
}

/**
 * GPU-accelerated Iris Overlay fallback for environments without View Transitions
 */
function runGpuOverlayFallback(
  x: number,
  y: number,
  endRadius: number,
  isGoingDark: boolean,
  nextTarget: Theme,
  request: number
) {
  isTransitioning = true;
  const overlay = document.createElement('div');
  overlay.id = 'theme-iris-overlay';
  overlay.style.position = 'fixed';
  overlay.style.inset = '0';
  overlay.style.zIndex = '9999999';
  overlay.style.pointerEvents = 'none';
  overlay.style.backgroundColor = '#0f0f13';
  overlay.style.willChange = 'clip-path';

  const clipPath = [
    `circle(0px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`,
    `circle(${endRadius.toFixed(1)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`,
  ];

  let animation: Animation | null = null;
  let frameId: number | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let removed = false;
  let stopWatching = () => {};
  let stopInteraction = () => {};
  const applyTheme = () => {
    if (!removed && latestRequest === request) applyThemeNow(nextTarget);
  };
  const removeOverlay = () => {
    if (removed) return;
    removed = true;
    stopWatching();
    stopInteraction();
    if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    if (frameId !== null) cancelAnimationFrame(frameId);
    animation?.cancel();
    animation = null;
    overlay.remove();
    if (activeCleanupFn === removeOverlay) {
      activeCleanupFn = null;
      isTransitioning = false;
      if (latestRequest === request) requestedTheme = null;
    }
  };
  activeCleanupFn = removeOverlay;
  const settle = () => {
    applyTheme();
    removeOverlay();
  };
  fallbackTimer = setTimeout(settle, 1100);
  stopInteraction = settleOnInteraction(settle);
  stopWatching = subscribeEffectiveReducedMotion(() => {
    if (getEffectiveReducedMotion()) settle();
  });

  const play = (frames: string[], duration: number, easing: string, onFinish: () => void) => {
    if (removed) return;
    try {
      animation = overlay.animate({ clipPath: frames }, {
        duration, easing, fill: 'forwards',
      });
      animation.onfinish = () => {
        if (!removed) onFinish();
      };
      animation.oncancel = removeOverlay;
    } catch {
      applyTheme();
      removeOverlay();
    }
  };

  if (isGoingDark) {
    // Cover the old light DOM before applying the dark theme.
    overlay.style.clipPath = clipPath[0];
    document.body.appendChild(overlay);
    play(clipPath, motionTokens.duration.themeIris, motionTokens.easing.iris, () => {
      applyTheme();
      frameId = requestAnimationFrame(() => {
        if (!removed) frameId = requestAnimationFrame(removeOverlay);
      });
    });
  } else {
    // Reveal the new light DOM by shrinking the dark overlay.
    overlay.style.clipPath = clipPath[1];
    document.body.appendChild(overlay);
    applyTheme();
    frameId = requestAnimationFrame(() => {
      play([clipPath[1], clipPath[0]], motionTokens.duration.themeIrisClose,
        motionTokens.easing.irisClose, removeOverlay);
    });
  }
}
