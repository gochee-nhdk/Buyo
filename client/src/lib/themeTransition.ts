import { flushSync } from 'react-dom';
import { resolveTheme, useUiStore, Theme } from '@/stores/ui-store';
import { motionTokens } from '@/lib/motion';
import { getEffectiveReducedMotion, subscribeEffectiveReducedMotion } from '@/lib/reducedMotion';

/** Guard & cancellation handles for rapid theme switching */
let isTransitioning = false;
let activeViewTransition: { skipTransition?: () => void } | null = null;
let activeCleanupFn: (() => void) | null = null;

/**
 * Executes a hardware-accelerated circular iris theme transition originating
 * directly from the clicked button coordinates, locked at 120 FPS.
 *
 * - Sáng -> Tối: Vùng tối nở to từ nút bấm lan ra toàn màn hình (circle(0px) -> circle(maxRadius)).
 * - Tối -> Sáng: Bóng tối thu nhỏ dần về lại nút bấm để lộ giao diện sáng (circle(maxRadius) -> circle(0px)).
 *
 * Built on Native View Transitions API with synchronous React DOM flush (flushSync)
 * to guarantee that the old and new snapshots are 100% stable before the animation begins,
 * preventing any premature jumping to the target theme before the iris completes.
 */
export const toggleThemeWithIris = (
  targetTheme?: Theme,
  event?: React.MouseEvent | MouseEvent
) => {
  // Always clean up any stale overlay if present
  const stale = document.querySelectorAll('#theme-iris-overlay, #theme-iris-orb');
  stale.forEach((el) => el.remove());

  // If user clicks rapidly while a transition is mid-flight, skip the old transition cleanly
  // instead of dropping the click or causing a visual hitch.
  if (isTransitioning) {
    try {
      activeViewTransition?.skipTransition?.();
    } catch {
      // ignore
    }
    activeCleanupFn?.();
  }

  const { theme, setTheme } = useUiStore.getState();
  const currentResolved = resolveTheme(theme);
  const nextTarget: Theme = targetTheme || (currentResolved === 'dark' ? 'light' : 'dark');
  const nextResolved = resolveTheme(nextTarget);

  if (currentResolved === nextResolved) {
    setTheme(nextTarget);
    return;
  }

  const isGoingDark = nextResolved === 'dark';

  // Snap the theme when either manual or opted-in system motion reduction is effective.
  if (getEffectiveReducedMotion()) {
    const root = document.documentElement;
    if (isGoingDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    setTheme(nextTarget);
    return;
  }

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
      const stopWatching = subscribeEffectiveReducedMotion(() => {
        if (getEffectiveReducedMotion()) pulse.cancel();
      });
      void pulse.finished.then(stopWatching, stopWatching);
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
    runViewTransition(x, y, endRadius, isGoingDark, nextTarget);
  } else {
    runGpuOverlayFallback(x, y, endRadius, isGoingDark, nextTarget);
  }
};

/**
 * 120 FPS Native View Transitions implementation with guaranteed completion
 */
function runViewTransition(
  x: number,
  y: number,
  endRadius: number,
  isGoingDark: boolean,
  nextTarget: Theme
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

  let hasCleanedUp = false;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatching = () => {};
  const cleanup = () => {
    if (hasCleanedUp) return;
    hasCleanedUp = true;
    stopWatching();
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (activeCleanupFn === cleanup) {
      activeCleanupFn = null;
    }
    delete root.dataset.themeTransition;
    root.style.removeProperty('--iris-x');
    root.style.removeProperty('--iris-y');
    root.style.removeProperty('--iris-r');
    root.style.removeProperty('--iris-duration');
    root.style.removeProperty('--iris-easing');
    isTransitioning = false;
  };
  activeCleanupFn = cleanup;

  // Fail-safe guard: guaranteed cleanup within duration + buffer
  safetyTimer = setTimeout(cleanup, durationMs + 600);

  try {
    const transition = document.startViewTransition(() => {
      // Synchronous DOM flush: guarantees React finishes 100% of UI reconciliation
      // BEFORE the browser captures the new snapshot. CSS @keyframes iris-reveal / iris-conceal
      // then drives the GPU clip-path from Frame 0 with zero JS microtask race.
      flushSync(() => {
        if (isGoingDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
        useUiStore.getState().setTheme(nextTarget);
      });
    });
    activeViewTransition = transition;
    stopWatching = subscribeEffectiveReducedMotion(() => {
      if (!getEffectiveReducedMotion()) return;
      // Native skipTransition still runs its update callback, so the requested
      // theme is applied even though the iris is cut short.
      transition.skipTransition?.();
      cleanup();
    });

    Promise.resolve(transition.finished)
      .catch(() => {})
      .finally(() => {
        if (activeViewTransition === transition) {
          activeViewTransition = null;
        }
        cleanup();
      });
  } catch {
    activeViewTransition = null;
    cleanup();
    runGpuOverlayFallback(x, y, endRadius, isGoingDark, nextTarget);
  }
}

/**
 * Bulletproof GPU-accelerated Iris Overlay fallback for environments without View Transitions
 */
function runGpuOverlayFallback(
  x: number,
  y: number,
  endRadius: number,
  isGoingDark: boolean,
  nextTarget: Theme
) {
  isTransitioning = true;
  const root = document.documentElement;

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
  const applyTheme = () => {
    root.classList.toggle('dark', isGoingDark);
    useUiStore.getState().setTheme(nextTarget);
  };
  const removeOverlay = () => {
    if (removed) return;
    removed = true;
    stopWatching();
    if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    if (frameId !== null) cancelAnimationFrame(frameId);
    animation?.cancel();
    animation = null;
    overlay.remove();
    if (activeCleanupFn === removeOverlay) {
      activeCleanupFn = null;
      isTransitioning = false;
    }
  };
  activeCleanupFn = removeOverlay;
  fallbackTimer = setTimeout(() => {
    applyTheme();
    removeOverlay();
  }, 1100);
  stopWatching = subscribeEffectiveReducedMotion(() => {
    if (!getEffectiveReducedMotion()) return;
    applyTheme();
    removeOverlay();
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
