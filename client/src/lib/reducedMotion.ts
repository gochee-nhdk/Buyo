import { useSyncExternalStore } from 'react';
import { useUiStore } from '@/stores/ui-store';

/** Only this module reads the OS motion preference. Components consume the
 * effective policy; no unconditional CSS media rule or component-level bypass. */
const SYSTEM_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
type MotionPreferences = { lowPowerMode: boolean; respectSystemReducedMotion: boolean };

export function resolveReducedMotion(preferences: MotionPreferences, systemPrefersReducedMotion: boolean): boolean {
  return preferences.lowPowerMode || (preferences.respectSystemReducedMotion && systemPrefersReducedMotion);
}

function readMediaQuery(): MediaQueryList | null {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(SYSTEM_MOTION_QUERY)
      : null;
  } catch {
    return null;
  }
}

let sharedMediaQuery: MediaQueryList | null = null;
let cleanupSharedSubscription: (() => void) | null = null;
const listeners = new Set<() => void>();

/** Works for imperative handlers even before the App root synchronizes CSS. */
export function getEffectiveReducedMotion(): boolean {
  const preferences = useUiStore.getState();
  // Do not query the OS when the option is disabled.
  const systemReduced = preferences.respectSystemReducedMotion
    ? Boolean((sharedMediaQuery || readMediaQuery())?.matches)
    : false;
  return resolveReducedMotion(preferences, systemReduced);
}

/** Explicit JS smooth scrolling otherwise bypasses a CSS scroll-behavior override. */
export function getMotionScrollBehavior(): ScrollBehavior {
  return getEffectiveReducedMotion() ? 'auto' : 'smooth';
}

/** Singleton event source: all presence/spring consumers share one native
 * MediaQueryList subscription and one Zustand subscription. */
export function subscribeEffectiveReducedMotion(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    sharedMediaQuery = readMediaQuery();
    let lastValue = getEffectiveReducedMotion();
    const update = () => {
      const nextValue = getEffectiveReducedMotion();
      if (nextValue === lastValue) return;
      lastValue = nextValue;
      for (const notify of [...listeners]) notify();
    };
    const unsubscribeStore = useUiStore.subscribe(update);
    const media = sharedMediaQuery;
    if (media?.addEventListener) media.addEventListener('change', update);
    else media?.addListener?.(update); // Older Safari.
    cleanupSharedSubscription = () => {
      unsubscribeStore();
      if (media?.removeEventListener) media.removeEventListener('change', update);
      else media?.removeListener?.(update);
      sharedMediaQuery = null;
    };
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && cleanupSharedSubscription) {
      cleanupSharedSubscription();
      cleanupSharedSubscription = null;
    }
  };
}

export function useEffectiveReducedMotion(): boolean {
  return useSyncExternalStore(subscribeEffectiveReducedMotion, getEffectiveReducedMotion, () => false);
}
