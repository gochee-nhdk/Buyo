import { flushSync } from 'react-dom';
import { resolveTheme, useUiStore, type Theme } from '@/stores/ui-store';
import { motionTokens } from '@/lib/motion';
import { getEffectiveReducedMotion, subscribeEffectiveReducedMotion } from '@/lib/reducedMotion';

let settleActive: (() => void) | null = null;
let nativeHitTestingFailed = false;

function applyThemeNow(target: Theme) {
  document.documentElement.classList.toggle('dark', resolveTheme(target) === 'dark');
  if (useUiStore.getState().theme !== target) useUiStore.getState().setTheme(target);
}

function findOrigin(event?: React.MouseEvent | MouseEvent) {
  const candidate = (event?.currentTarget || event?.target) as HTMLElement | null;
  const element = candidate?.getBoundingClientRect ? candidate : document.querySelector<HTMLElement>('[data-theme-toggle]');
  const rect = element?.getBoundingClientRect();
  const x = Math.max(0, Math.min(window.innerWidth, rect && rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth - 60));
  const y = Math.max(0, Math.min(window.innerHeight, rect && rect.height > 0 ? rect.top + rect.height / 2 : 30));
  return { x, y, element };
}

/** Never replay arbitrary controls. Only recover a genuine primary gesture on
 * the exact visible theme switch when Chromium temporarily targets the root
 * while capturing the old frame. The normal click always wins if delivered. */
export function isThemeGestureAt(rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>, x: number, y: number) {
  return Number.isFinite(x) && Number.isFinite(y) && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function recoverCaptureToggle(button: HTMLElement, down: PointerEvent) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('pointerdown', cleanup, true);
    document.removeEventListener('pointercancel', cleanup, true);
    document.removeEventListener('wheel', cleanup, true);
    document.removeEventListener('keydown', cleanup, true);
    document.removeEventListener('visibilitychange', cleanup);
  };
  const onClick = (click: MouseEvent) => {
    cleanup();
    if (!click.isTrusted || !button.isConnected || button.contains(click.target as Node) ||
        (click.target !== document.documentElement && click.target !== document.body) ||
        click.detail < 1 || Math.hypot(click.clientX - down.clientX, click.clientY - down.clientY) > 14 ||
        !isThemeGestureAt(button.getBoundingClientRect(), click.clientX, click.clientY)) return;
    // Recheck the actual live hit target after skipTransition. A newly opened
    // dialog or moving layout must not activate a covered/obsolete button.
    const hit = document.elementFromPoint(click.clientX, click.clientY);
    if (!hit || !button.contains(hit)) return;
    click.stopPropagation();
    toggleThemeWithIris();
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('pointerdown', cleanup, true);
  document.addEventListener('pointercancel', cleanup, true);
  document.addEventListener('wheel', cleanup, true);
  document.addEventListener('keydown', cleanup, true);
  document.addEventListener('visibilitychange', cleanup);
  timer = setTimeout(cleanup, 700);
}

/** An even-odd viewport path with a circular hole. Matching arc commands
 * interpolate the radius, not the DOM. Coordinates are in CSS pixels. */
export function irisHolePath(x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0.01, radius);
  return `path(evenodd, "M -2 -2 H ${width + 2} V ${height + 2} H -2 Z M ${x + r} ${y} A ${r} ${r} 0 1 0 ${x - r} ${y} A ${r} ${r} 0 1 0 ${x + r} ${y} Z")`;
}

/**
 * Capture ONLY the old palette. Remove the live root's transition name
 * inside the update callback, so the new palette remains the real document,
 * not a second snapshot. The previous frame reveals it through a growing
 * circular hole (dark) or shrinks into the control (light).
 *
 * If a browser still suppresses input or rejects the capture, keep the
 * already-committed live theme and use a translucent circular lens. Never
 * show an opaque empty curtain, revert the theme, or replay a stale callback.
 */
export function toggleThemeWithIris(targetTheme?: Theme, event?: React.MouseEvent | MouseEvent) {
  settleActive?.();
  const previous = resolveTheme(useUiStore.getState().theme);
  const next: Theme = targetTheme || (previous === 'dark' ? 'light' : 'dark');
  const goingDark = resolveTheme(next) === 'dark';
  if (getEffectiveReducedMotion() || document.hidden || previous === resolveTheme(next)) {
    applyThemeNow(next);
    return;
  }

  const root = document.documentElement;
  const { x, y, element } = findOrigin(event);
  const width = window.innerWidth, height = window.innerHeight;
  if (!(width > 0 && height > 0)) { applyThemeNow(next); return; }
  const radius = Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y))) + 4;
  const duration = goingDark ? motionTokens.duration.themeIris : motionTokens.duration.themeIrisClose;
  const easing = goingDark ? motionTokens.easing.iris : motionTokens.easing.irisClose;
  const holeStart = irisHolePath(x, y, width, height, 0.01);
  const holeEnd = irisHolePath(x, y, width, height, radius);
  const variables = {
    '--iris-x': `${x}px`, '--iris-y': `${y}px`, '--iris-radius': `${radius}px`,
    '--iris-duration': `${duration}ms`, '--iris-easing': easing,
    '--iris-hole-start': holeStart, '--iris-hole-end': holeEnd,
  };
  root.classList.remove('theme-transition');
  root.dataset.themeTransition = goingDark ? 'to-dark' : 'to-light';
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);

  let stopped = false;
  let committed = false;
  let phase: 'native' | 'fallback' = 'native';
  let transition: ViewTransition | undefined;
  let overlay: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe = () => {};
  const commit = () => {
    if (committed) return;
    committed = true;
    applyThemeNow(next);
  };
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    unsubscribe();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', settle, true);
    document.removeEventListener('wheel', settle, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('resize', settle);
    window.visualViewport?.removeEventListener('resize', settle);
    overlay?.remove();
    if (settleActive !== settle) return;
    settleActive = null;
    delete root.dataset.themeTransition;
    delete root.dataset.themeCapturing;
    delete root.dataset.themeLive;
    for (const name of Object.keys(variables)) root.style.removeProperty(name);
  };
  const settle = () => {
    if (stopped) return;
    // Skip before modifying CSS and never let a delayed native callback run.
    try { transition?.skipTransition(); } catch { /* optional API */ }
    commit();
    cleanup();
  };
  const onPointerDown = (pointer: PointerEvent) => {
    const toggle = document.querySelector<HTMLElement>('[data-theme-toggle]');
    const lostTarget = phase === 'native' && root.dataset.themeCapturing === 'true' &&
      pointer.isTrusted && pointer.button === 0 && pointer.target === root &&
      toggle?.isConnected && isThemeGestureAt(toggle.getBoundingClientRect(), pointer.clientX, pointer.clientY);
    settle();
    if (lostTarget && toggle) recoverCaptureToggle(toggle, pointer);
  };
  const onVisibility = () => { if (document.hidden) settle(); };
  settleActive = settle;
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', settle, true);
  document.addEventListener('wheel', settle, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('resize', settle);
  window.visualViewport?.addEventListener('resize', settle);
  unsubscribe = subscribeEffectiveReducedMotion(() => { if (getEffectiveReducedMotion()) settle(); });

  const armTimeout = (ms: number) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(settle, ms);
  };
  const fallback = () => {
    if (stopped || phase === 'fallback') return;
    phase = 'fallback';
    delete root.dataset.themeCapturing;
    delete root.dataset.themeLive;
    commit();
    if (getEffectiveReducedMotion() || document.hidden) { cleanup(); return; }
    overlay = document.createElement('div');
    overlay.className = 'buyo-theme-iris-lens';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.pointerEvents = 'none';
    overlay.addEventListener('animationend', settle, { once: true });
    overlay.addEventListener('animationcancel', settle, { once: true });
    document.body.appendChild(overlay);
    armTimeout(duration + 100);
  };

  const zoomed = window.visualViewport && Math.abs(window.visualViewport.scale - 1) > 0.03;
  if (typeof document.startViewTransition !== 'function' || nativeHitTestingFailed || zoomed ||
      !element?.isConnected || (goingDark && !globalThis.CSS?.supports?.('clip-path', holeStart))) {
    fallback();
    return;
  }
  root.dataset.themeCapturing = 'true';
  armTimeout(duration + 350);
  try {
    transition = document.startViewTransition(() => {
      if (!stopped && phase === 'native') {
        // Only the old named root is captured. Unname the NEW root before its
        // capture so the underlying functional UI is rendered normally.
        root.dataset.themeLive = 'true';
        flushSync(commit);
      }
    });
    void transition.updateCallbackDone.catch(() => {});
    void transition.ready.then(() => {
      if (stopped || phase !== 'native') return;
      delete root.dataset.themeCapturing;
      const hit = document.elementFromPoint(x, y);
      if (element.isConnected && (!hit || !element.contains(hit))) {
        nativeHitTestingFailed = true;
        try { transition?.skipTransition(); } catch { /* optional API */ }
        // The rejected snapshot is skipped before the safe lens starts;
        // never roll back or obscure the committed live theme.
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
