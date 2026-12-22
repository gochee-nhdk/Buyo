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
  /** Called if the anchor element disconnects or scrolls completely out of the viewport. */
  onAnchorHidden?: () => void;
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

    let rafId = 0;
    let lastSig = '';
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
        if (lastSig !== 'disabled') {
          lastSig = 'disabled';
          setCoords(null);
        }
        return;
      }

      const rect = el.getBoundingClientRect();
      const widthVal =
        typeof popoverWidthRef.current === 'function'
          ? popoverWidthRef.current(rect.width)
          : popoverWidthRef.current;

      const sig = `${Math.round(rect.top)}:${Math.round(rect.bottom)}:${Math.round(rect.left)}:${Math.round(rect.right)}:${viewportW}:${viewportH}:${Math.round(widthVal)}:${preferredHeight}:${align}:${gap}:${margin}`;
      if (sig === lastSig) return;
      lastSig = sig;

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
      setCoords(next);
    };

    const tick = () => {
      measure();
      rafId = requestAnimationFrame(tick);
    };

    measure();
    rafId = requestAnimationFrame(tick);
    window.addEventListener('resize', measure, { passive: true });
    window.addEventListener('scroll', measure, { capture: true, passive: true });

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [active, anchorEl, preferredHeight, align, gap, margin]);

  return coords;
}
