import { flushSync } from 'react-dom';
import { resolveTheme, useUiStore, type Theme } from '@/stores/ui-store';
import { motionTokens } from '@/lib/motion';
import { getEffectiveReducedMotion, subscribeEffectiveReducedMotion } from '@/lib/reducedMotion';

let settleActive: (() => void) | null = null;
// Some Chromium/WebView versions hit-test the root during native view
// transitions. Don't repeatedly pay for snapshot capture on those engines.
let nativeHitTestingFailed = false;

function applyThemeNow(target: Theme) {
  document.documentElement.classList.toggle('dark', resolveTheme(target) === 'dark');
  if (useUiStore.getState().theme !== target) useUiStore.getState().setTheme(target);
}

function findOrigin(event?: React.MouseEvent | MouseEvent) {
  const candidate = (event?.currentTarget || event?.target) as HTMLElement | null;
  const element = candidate?.getBoundingClientRect
    ? candidate
    : (document.querySelector('[data-theme-toggle]') ||
      document.querySelector('button[aria-label*="Sáng / Tối"]') ||
      document.querySelector('button[aria-label*="Chủ đề"]')) as HTMLElement | null;
  const rect = element?.getBoundingClientRect();
  const x = Math.max(0, Math.min(window.innerWidth, rect && rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth - 60));
  const y = Math.max(0, Math.min(window.innerHeight, rect && rect.height > 0 ? rect.top + rect.height / 2 : 30));
  return { x, y, element };
}

/**
 * Reveal the actual new dark palette from the toggle; withdraw the dark
 * palette back into the toggle on the reverse journey. A native screenshot
 * iris is used only when it preserves live hit-testing. Engines which lack
 * that capability get a real circular surface wipe instead, with a stable
 * hit rectangle and no frame-loop layout work.
 */
export function toggleThemeWithIris(targetTheme?: Theme, event?: React.MouseEvent | MouseEvent) {
  // Settle any previous request before resolving the next toggle.
  settleActive?.();
  const previousTarget = useUiStore.getState().theme;
  const previous = resolveTheme(previousTarget);
  const next: Theme = targetTheme || (previous === 'dark' ? 'light' : 'dark');
  const goingDark = resolveTheme(next) === 'dark';
  if (getEffectiveReducedMotion() || previous === resolveTheme(next)) {
    applyThemeNow(next);
    return;
  }

  const root = document.documentElement;
  const { x, y, element } = findOrigin(event);
  const radius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))) + 2;
  const duration = goingDark ? motionTokens.duration.themeIris : motionTokens.duration.themeIrisClose;
  const easing = goingDark ? motionTokens.easing.iris : motionTokens.easing.irisClose;
  root.classList.remove('theme-transition');
  root.dataset.themeTransition = goingDark ? 'to-dark' : 'to-light';
  for (const [name, value] of Object.entries({
    '--iris-x': `${x}px`, '--iris-y': `${y}px`, '--iris-radius': `${radius}px`,
    '--iris-duration': `${duration}ms`, '--iris-easing': easing,
  })) root.style.setProperty(name, value);

  let stopped = false;
  let phase = 'native';
  let transition: ViewTransition | undefined;
  let overlay: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe = () => {};
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    unsubscribe();
    document.removeEventListener('pointerdown', settle, true);
    document.removeEventListener('keydown', settle, true);
    document.removeEventListener('wheel', settle, true);
    window.removeEventListener('resize', settle);
    overlay?.remove();
    if (settleActive !== settle) return;
    settleActive = null;
    delete root.dataset.themeTransition;
    delete root.dataset.themeCapturing;
    for (const name of ['--iris-x', '--iris-y', '--iris-radius', '--iris-duration', '--iris-easing']) root.style.removeProperty(name);
  };
  const settle = () => {
    if (stopped) return;
    // Mark as settled first so a delayed native update cannot replay an old theme.
    try { transition?.skipTransition(); } catch { /* optional API */ }
    applyThemeNow(next);
    cleanup();
  };
  settleActive = settle;
  document.addEventListener('pointerdown', settle, true);
  document.addEventListener('keydown', settle, true);
  document.addEventListener('wheel', settle, { capture: true, passive: true });
  window.addEventListener('resize', settle);
  unsubscribe = subscribeEffectiveReducedMotion(() => {
    if (getEffectiveReducedMotion()) settle();
  });

  const armTimeout = (ms: number) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(settle, ms);
  };

  const fallback = () => {
    if (stopped) return;
    phase = 'fallback';
    delete root.dataset.themeCapturing;
    // Preserve the old live light palette while the dark surface expands;
    // on withdrawal the dark surface covers the immediately updated palette.
    if (goingDark && useUiStore.getState().theme !== previousTarget) applyThemeNow(previousTarget);
    overlay = document.createElement('div');
    overlay.className = 'buyo-theme-iris-surface';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.pointerEvents = 'none';
    overlay.addEventListener('animationend', settle, { once: true });
    overlay.addEventListener('animationcancel', settle, { once: true });
    document.body.appendChild(overlay);
    if (!goingDark) applyThemeNow(next);
    armTimeout(duration + 150);
  };

  if (typeof document.startViewTransition !== 'function' || nativeHitTestingFailed || !element || !element.isConnected) {
    fallback();
    return;
  }
  // Capture real pixels, not a second React tree, DOM clone or remote screenshot.
  root.dataset.themeCapturing = 'true';
  armTimeout(duration + 450);
  try {
    transition = document.startViewTransition(() => {
      if (!stopped && phase === 'native') flushSync(() => applyThemeNow(next));
    });
    // A skipped transition rejects ready; always handle it, along with a
    // failed update callback (avoids unhandled promise rejection).
    void transition.updateCallbackDone.catch(() => {});
    void transition.ready.then(() => {
      if (stopped || phase !== 'native') return;
      delete root.dataset.themeCapturing;
      const hit = document.elementFromPoint(x, y);
      if (element.isConnected && (!hit || !element.contains(hit))) {
        nativeHitTestingFailed = true;
        transition?.skipTransition();
        fallback();
      }
    }, fallback);
    void transition.finished.then(() => {
      if (phase === 'native') settle();
    }, () => {
      if (phase === 'native') fallback();
    });
  } catch {
    fallback();
  }
}
