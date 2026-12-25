import { useEffect, useState } from 'react';

export interface MobileVisualViewportState {
  top: number;
  height: number;
  isKeyboardOpen: boolean;
}

const MOBILE_BREAKPOINT_PX = 640;
const KEYBOARD_OPEN_THRESHOLD_PX = 120;

export function computeMobileVisualViewport(
  innerWidth: number,
  innerHeight: number,
  visualViewport: { offsetTop: number; height: number } | null | undefined
): MobileVisualViewportState | null {
  if (innerWidth >= MOBILE_BREAKPOINT_PX || !visualViewport) {
    return null;
  }

  const top = Math.max(0, Math.round(visualViewport.offsetTop));
  const height = Math.max(1, Math.round(visualViewport.height));
  const isKeyboardOpen = innerHeight - visualViewport.height > KEYBOARD_OPEN_THRESHOLD_PX;

  return { top, height, isKeyboardOpen };
}

/**
 * Tracks `window.visualViewport` on mobile viewports (< 640px) via rAF throttling.
 * Returns `null` on desktop (>= 640px) or when disabled so desktop layouts remain untouched.
 */
export function useMobileVisualViewport(enabled: boolean): MobileVisualViewportState | null {
  const [viewport, setViewport] = useState<MobileVisualViewportState | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setViewport(null);
      return;
    }

    let rafId = 0;

    const readViewport = () => {
      rafId = 0;
      const next = computeMobileVisualViewport(
        window.innerWidth,
        window.innerHeight,
        window.visualViewport
      );

      setViewport((prev) => {
        if (prev === null && next === null) return prev;
        if (
          prev &&
          next &&
          prev.top === next.top &&
          prev.height === next.height &&
          prev.isKeyboardOpen === next.isKeyboardOpen
        ) {
          return prev;
        }
        return next;
      });
    };

    const scheduleSync = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(readViewport);
    };

    readViewport();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleSync);
    vv?.addEventListener('scroll', scheduleSync);
    window.addEventListener('resize', scheduleSync);

    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      vv?.removeEventListener('resize', scheduleSync);
      vv?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
    };
  }, [enabled]);

  return viewport;
}
