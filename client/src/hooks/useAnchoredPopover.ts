import { useLayoutEffect, useRef, useState } from 'react';

export type PopoverHorizontalAlign = 'start' | 'end' | 'center';

export interface AnchoredPopoverCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
  originX: string;
  originY: 'top' | 'bottom';
  isHidden: boolean;
}

export interface ComputeAnchoredPositionInput {
  anchorRect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  viewportW: number;
  viewportH: number;
  popoverWidth: number;
  preferredHeight: number;
  align?: PopoverHorizontalAlign;
  gap?: number;
  margin?: number;
}

export function computeAnchoredPopoverPosition({
  anchorRect,
  viewportW,
  viewportH,
  popoverWidth,
  preferredHeight,
  align = 'start',
  gap = 6,
  margin = 12,
}: ComputeAnchoredPositionInput): AnchoredPopoverCoords {
  const isHidden =
    (anchorRect.width === 0 && anchorRect.height === 0) ||
    anchorRect.bottom < 0 ||
    anchorRect.top > viewportH ||
    anchorRect.right < 0 ||
    anchorRect.left > viewportW;

  const clampedWidth = Math.min(popoverWidth, Math.max(160, viewportW - margin * 2));

  let rawLeft: number;
  if (align === 'end') {
    rawLeft = anchorRect.right - clampedWidth;
  } else if (align === 'center') {
    rawLeft = anchorRect.left + (anchorRect.width - clampedWidth) / 2;
  } else {
    rawLeft = anchorRect.left;
  }

  const left = Math.round(
    Math.max(margin, Math.min(rawLeft, viewportW - clampedWidth - margin))
  );

  const spaceBelow = viewportH - anchorRect.bottom - gap - margin;
  const spaceAbove = anchorRect.top - gap - margin;

  // Prefer below when it fits, or when below has at least as much room as above
  const placement: 'bottom' | 'top' =
    spaceBelow >= preferredHeight || spaceBelow >= spaceAbove ? 'bottom' : 'top';

  const anchorCenterX = anchorRect.left + anchorRect.width / 2;
  const originPx = Math.max(
    18,
    Math.min(clampedWidth - 18, Math.round(anchorCenterX - left))
  );

  if (placement === 'bottom') {
    const top = Math.round(Math.max(margin, anchorRect.bottom + gap));
    const maxHeight = Math.max(140, Math.floor(viewportH - top - margin));
    return {
      top,
      bottom: undefined,
      left,
      width: clampedWidth,
      maxHeight,
      placement: 'bottom',
      originX: `${originPx}px`,
      originY: 'top',
      isHidden,
    };
  }

  const bottom = Math.round(Math.max(margin, viewportH - anchorRect.top + gap));
  const maxHeight = Math.max(140, Math.floor(viewportH - bottom - margin));
  return {
    top: undefined,
    bottom,
    left,
    width: clampedWidth,
    maxHeight,
    placement: 'top',
    originX: `${originPx}px`,
    originY: 'bottom',
    isHidden,
  };
}

export interface UseAnchoredPopoverOptions {
  active: boolean;
  anchorEl: HTMLElement | null;
  popoverWidth: number | ((anchorWidth: number) => number);
  preferredHeight: number;
  align?: PopoverHorizontalAlign;
  gap?: number;
  margin?: number;
  /** Return true to disable anchored positioning (e.g. centered mobile modal fallback). */
  disableWhen?: (viewportW: number, viewportH: number) => boolean;
  /** When true, fall back to centered viewport mode (returns null) if neither below nor above fits preferredHeight. */
  centerWhenTight?: boolean;
  /** Called if the anchor element disconnects or scrolls completely out of the viewport. */
  onAnchorHidden?: () => void;
}

export interface AnchoredPopoverTrackerOptions {
  anchorEl: HTMLElement;
  onMeasure: () => void;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener' | 'requestAnimationFrame' | 'cancelAnimationFrame' | 'visualViewport'>;
  doc?: Pick<Document, 'documentElement'>;
  ResizeObserverCtor?: typeof ResizeObserver;
}

/**
 * Event-driven anchor position tracker:
 * - Measures synchronously on start (frame 0) and once on next animation frame for initial layout settlement.
 * - Reacts only to ResizeObserver (anchor, parent container, documentElement), window resize/scroll, and visualViewport.
 * - Coalesces bursts into a single requestAnimationFrame with ZERO idle polling loop.
 * - Cancels any pending rAF and disconnects all observers/listeners cleanly on dispose.
 */
export function attachAnchoredPopoverObservers({
  anchorEl,
  onMeasure,
  win = typeof window !== 'undefined' ? window : undefined,
  doc = typeof document !== 'undefined' ? document : undefined,
  ResizeObserverCtor = typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined,
}: AnchoredPopoverTrackerOptions): () => void {
  let disposed = false;
  let pendingRaf: number | null = null;

  const runMeasure = () => {
    if (disposed) return;
    onMeasure();
  };

  const scheduleMeasure = () => {
    if (disposed || pendingRaf !== null) return;
    if (!win || typeof win.requestAnimationFrame !== 'function') {
      runMeasure();
      return;
    }
    pendingRaf = win.requestAnimationFrame(() => {
      pendingRaf = null;
      runMeasure();
    });
  };

  // Frame-0 synchronous measure + one-shot next-frame settle (zero recursive polling)
  runMeasure();
  scheduleMeasure();

  let ro: ResizeObserver | null = null;
  if (ResizeObserverCtor) {
    ro = new ResizeObserverCtor(scheduleMeasure);
    ro.observe(anchorEl);
    if (anchorEl.parentElement && anchorEl.parentElement !== doc?.documentElement) {
      ro.observe(anchorEl.parentElement);
    }
    if (doc?.documentElement && doc.documentElement !== anchorEl) {
      ro.observe(doc.documentElement);
    }
  }

  win?.addEventListener('resize', scheduleMeasure, { passive: true });
  win?.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true });
  const vv = win?.visualViewport;
  vv?.addEventListener('resize', scheduleMeasure, { passive: true });
  vv?.addEventListener('scroll', scheduleMeasure, { passive: true });

  return () => {
    disposed = true;
    if (pendingRaf !== null && win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
    ro?.disconnect();
    win?.removeEventListener('resize', scheduleMeasure);
    win?.removeEventListener('scroll', scheduleMeasure, true);
    vv?.removeEventListener('resize', scheduleMeasure);
    vv?.removeEventListener('scroll', scheduleMeasure);
  };
}

export function useAnchoredPopover({
  active,
  anchorEl,
  popoverWidth,
  preferredHeight,
  align = 'start',
  gap = 6,
  margin = 12,
  disableWhen,
  centerWhenTight = false,
  onAnchorHidden,
}: UseAnchoredPopoverOptions): AnchoredPopoverCoords | null {
  const [coords, setCoords] = useState<AnchoredPopoverCoords | null>(null);
  const lastAnchorRef = useRef<HTMLElement | null>(null);
  const onAnchorHiddenRef = useRef(onAnchorHidden);
  const disableWhenRef = useRef(disableWhen);
  const popoverWidthRef = useRef(popoverWidth);

  onAnchorHiddenRef.current = onAnchorHidden;
  disableWhenRef.current = disableWhen;
  popoverWidthRef.current = popoverWidth;

  if (anchorEl) {
    lastAnchorRef.current = anchorEl;
  }

  useLayoutEffect(() => {
    if (!active) return;
    const el = anchorEl ?? lastAnchorRef.current;
    if (!el) return;

    let lastCoords: AnchoredPopoverCoords | null = null;
    let lastStateTag: 'none' | 'disabled' | 'centered-tight' | 'anchored' = 'none';
    let hiddenNotified = false;

    const measure = () => {
      if (!el.isConnected) {
        if (!hiddenNotified) {
          hiddenNotified = true;
          onAnchorHiddenRef.current?.();
        }
        return;
      }

      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;

      if (disableWhenRef.current?.(viewportW, viewportH)) {
        if (lastStateTag !== 'disabled') {
          lastStateTag = 'disabled';
          lastCoords = null;
          setCoords(null);
        }
        return;
      }

      const rect = el.getBoundingClientRect();
      const widthVal =
        typeof popoverWidthRef.current === 'function'
          ? popoverWidthRef.current(rect.width)
          : popoverWidthRef.current;

      const spaceBelow = viewportH - rect.bottom - gap - margin;
      const spaceAbove = rect.top - gap - margin;
      if (centerWhenTight && spaceBelow < preferredHeight && spaceAbove < preferredHeight) {
        if (lastStateTag !== 'centered-tight') {
          lastStateTag = 'centered-tight';
          lastCoords = null;
          setCoords(null);
        }
        return;
      }

      const next = computeAnchoredPopoverPosition({
        anchorRect: rect,
        viewportW,
        viewportH,
        popoverWidth: widthVal,
        preferredHeight,
        align,
        gap,
        margin,
      });

      if (next.isHidden) {
        if (!hiddenNotified) {
          hiddenNotified = true;
          onAnchorHiddenRef.current?.();
        }
        return;
      }

      hiddenNotified = false;

      // 120fps anti-thrash guard: ignore sub-pixel / anchor-width-only shifts (e.g. leftward pill glide when align === 'end')
      // so ResizeObserver never triggers redundant React re-renders mid-animation.
      const unchanged =
        lastStateTag === 'anchored' &&
        lastCoords !== null &&
        lastCoords.placement === next.placement &&
        Math.abs((lastCoords.top ?? 0) - (next.top ?? 0)) <= 1 &&
        Math.abs((lastCoords.bottom ?? 0) - (next.bottom ?? 0)) <= 1 &&
        Math.abs(lastCoords.left - next.left) <= 1 &&
        Math.abs(lastCoords.width - next.width) <= 1 &&
        Math.abs(lastCoords.maxHeight - next.maxHeight) <= 1;

      if (unchanged) return;

      lastStateTag = 'anchored';
      lastCoords = next;
      setCoords(next);
    };

    return attachAnchoredPopoverObservers({
      anchorEl: el,
      onMeasure: measure,
    });
  }, [active, anchorEl, preferredHeight, align, gap, margin, centerWhenTight]);

  return coords;
}
