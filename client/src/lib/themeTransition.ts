import { resolveTheme, useUiStore, type Theme } from '@/stores/ui-store';
import { motionTokens } from '@/lib/motion';
import { getEffectiveReducedMotion, subscribeEffectiveReducedMotion } from '@/lib/reducedMotion';

let activeFeedbackCleanup: (() => void) | null = null;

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
  const x = rect && rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth - 60;
  const y = rect && rect.height > 0 ? rect.top + rect.height / 2 : 30;
  return { x, y, element };
}

/**
 * Interactive theme change. A document-level View Transition snapshot makes
 * Chrome hit-test the root during the animation (even with pointer-events:none
 * on its pseudo element). Never use that snapshot for a frequent user control.
 *
 * Commit the new palette synchronously. Animate a short, noninteractive radial
 * wash and the glyph only, so a subsequent click, drag, scroll or keyboard
 * action reaches the live controls on every frame. Repeated toggles cancel just
 * the previous decorative feedback; they never defer or replay a theme change.
 */
export const toggleThemeWithIris = (targetTheme?: Theme, event?: React.MouseEvent | MouseEvent) => {
  const previous = resolveTheme(useUiStore.getState().theme);
  const next: Theme = targetTheme || (previous === 'dark' ? 'light' : 'dark');
  const resolved = resolveTheme(next);

  activeFeedbackCleanup?.();

  if (getEffectiveReducedMotion()) {
    applyThemeNow(next);
    return;
  }
  if (previous === resolved) {
    applyThemeNow(next);
    return;
  }

  const root = document.documentElement;
  const { x, y, element } = findOrigin(event);
  const goingDark = resolved === 'dark';
  const duration = goingDark ? motionTokens.duration.themeIris : motionTokens.duration.themeIrisClose;
  const easing = goingDark ? motionTokens.easing.iris : motionTokens.easing.irisClose;

  // No screenshot layer, inert DOM, delayed update callback or global
  // animation freeze. The active theme always matches the latest click.
  root.classList.remove('theme-transition');
  root.dataset.themeTransition = 'interactive';
  applyThemeNow(next);

  const wash = document.createElement('div');
  wash.id = 'theme-iris-orb';
  wash.className = 'buyo-theme-feedback';
  wash.setAttribute('aria-hidden', 'true');
  wash.style.pointerEvents = 'none';
  wash.style.background = `radial-gradient(circle at ${x.toFixed(1)}px ${y.toFixed(1)}px, ${goingDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)'} 0%, transparent 75%)`;
  wash.style.transformOrigin = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
  wash.style.animation = `buyo-theme-feedback ${duration}ms ${easing} both`;

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe = () => {};
  let pulse: Animation | null = null;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    unsubscribe();
    wash.removeEventListener('animationend', cleanup);
    wash.removeEventListener('animationcancel', cleanup);
    wash.remove();
    pulse?.cancel();
    if (activeFeedbackCleanup === cleanup) {
      activeFeedbackCleanup = null;
      delete root.dataset.themeTransition;
    }
  };
  activeFeedbackCleanup = cleanup;

  // Only the glyph moves. Keep the button's hit rectangle stable.
  const glyph = element?.querySelector('svg');
  if (glyph && typeof glyph.animate === 'function') {
    try {
      pulse = glyph.animate([
        { transform: 'scale(0.96)', opacity: 0.8 },
        { transform: 'scale(1.04)', opacity: 1 },
        { transform: 'scale(1)', opacity: 1 },
      ], { duration: motionTokens.duration.modal, easing: motionTokens.easing.spring });
    } catch { /* the CSS wash still supplies feedback */ }
  }
  wash.addEventListener('animationend', cleanup);
  wash.addEventListener('animationcancel', cleanup);
  timer = setTimeout(cleanup, duration + 150);
  unsubscribe = subscribeEffectiveReducedMotion(() => {
    if (getEffectiveReducedMotion()) cleanup();
  });
  document.body.appendChild(wash);
};
