import { useEffect, useRef, useState } from 'react';

export interface MobileVisualViewportState {
  top: number;
  height: number;
  isKeyboardOpen: boolean;
}

const MOBILE_BREAKPOINT_PX = 768;
const KEYBOARD_OPEN_THRESHOLD_PX = 120;

export function computeMobileVisualViewport(
  innerWidth: number,
  innerHeight: number,
  visualViewport: { offsetTop: number; height: number; scale?: number } | null | undefined,
  coarsePointer = false
): MobileVisualViewportState | null {
  if ((!coarsePointer && innerWidth >= MOBILE_BREAKPOINT_PX) || !visualViewport ||
      !Number.isFinite(visualViewport.height) || visualViewport.height <= 0 ||
      !Number.isFinite(visualViewport.offsetTop) ||
      (visualViewport.scale !== undefined && (!Number.isFinite(visualViewport.scale) || Math.abs(visualViewport.scale - 1) > 0.03))) {
    // A pinch-zoomed visualViewport is not a keyboard. Let the native browser
    // pan/zoom instead of resizing or jumping the app underneath the fingers.
    return null;
  }

  const top = Math.max(0, Math.min(Math.round(innerHeight) - 1, Math.round(visualViewport.offsetTop)));
  const height = Math.max(1, Math.min(Math.round(innerHeight) - top, Math.round(visualViewport.height)));
  const isKeyboardOpen = innerHeight - visualViewport.height > KEYBOARD_OPEN_THRESHOLD_PX;

  return { top, height, isKeyboardOpen };
}

/**
 * Tracks the mobile visual viewport on phones and touch-first tablets in a
 * single rAF-coalesced listener. Desktop windows and pinch zoom remain native.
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
        window.visualViewport,
        window.matchMedia?.('(any-pointer: coarse)').matches ?? false,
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

  return enabled ? viewport : null;
}

/** Once the keyboard constrains an open surface, cancel its spatial
 * entrance and don't replay it when the keyboard closes. A fresh opening
 * retains the normal motion; control geometry takes priority during typing. */
export function useKeyboardSafeEntrance(shouldRender:boolean, keyboardOpen:boolean):boolean {
  const interrupted = useRef(false);
  if (!shouldRender) interrupted.current = false;
  else if (keyboardOpen) interrupted.current = true;
  return interrupted.current;
}
