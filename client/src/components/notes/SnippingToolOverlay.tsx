import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  SFCheckmark,
  SFArrowCounterclockwise,
  SFViewfinder,
  SFXmark,
  SFCrop,
} from 'sf-symbols-lib';
import { cn } from '../../lib/utils';
import { motionTokens } from '../../lib/motion';
import { shouldReduceMotion } from '../../services/motionGuardian';

interface SnippingToolOverlayProps {
  snapshotDataUrl: string;
  onCropComplete: (croppedDataUrl: string, name?: string, size?: number) => void;
  onCancel: () => void;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ImageBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
}

type DragMode =
  | 'draw'
  | 'move'
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w';

interface DragSession {
  mode: DragMode;
  pointerId: number;
  startX: number;
  startY: number;
  originRect: Rect;
  bounds: ImageBounds;
  latestClientX: number;
  latestClientY: number;
}

const MIN_SELECTION_PX = 12;
const SCRIM_BG = 'rgba(0, 0, 0, 0.56)';

const clamp = (val: number, min: number, max: number) =>
  Math.min(max, Math.max(min, val));

function computeDragRect(
  session: DragSession,
  clientX: number,
  clientY: number
): Rect {
  const activeBounds = session.bounds;
  const cx = clamp(clientX, activeBounds.left, activeBounds.right);
  const cy = clamp(clientY, activeBounds.top, activeBounds.bottom);
  const dx = cx - session.startX;
  const dy = cy - session.startY;
  const orig = session.originRect;

  if (session.mode === 'draw') {
    return {
      x: Math.min(session.startX, cx),
      y: Math.min(session.startY, cy),
      w: Math.abs(cx - session.startX),
      h: Math.abs(cy - session.startY),
    };
  }

  if (session.mode === 'move') {
    const nextX = clamp(orig.x + dx, activeBounds.left, activeBounds.right - orig.w);
    const nextY = clamp(orig.y + dy, activeBounds.top, activeBounds.bottom - orig.h);
    return { x: nextX, y: nextY, w: orig.w, h: orig.h };
  }

  // 8-direction resize strictly clamped within imageBounds
  let left = orig.x;
  let top = orig.y;
  let right = orig.x + orig.w;
  let bottom = orig.y + orig.h;

  if (session.mode.includes('w')) {
    left = clamp(orig.x + dx, activeBounds.left, right - MIN_SELECTION_PX);
  }
  if (session.mode.includes('e')) {
    right = clamp(orig.x + orig.w + dx, left + MIN_SELECTION_PX, activeBounds.right);
  }
  if (session.mode.includes('n')) {
    top = clamp(orig.y + dy, activeBounds.top, bottom - MIN_SELECTION_PX);
  }
  if (session.mode.includes('s')) {
    bottom = clamp(orig.y + orig.h + dy, top + MIN_SELECTION_PX, activeBounds.bottom);
  }

  return {
    x: left,
    y: top,
    w: Math.max(MIN_SELECTION_PX, right - left),
    h: Math.max(MIN_SELECTION_PX, bottom - top),
  };
}

export const SnippingToolOverlay: React.FC<SnippingToolOverlayProps> = ({
  snapshotDataUrl,
  onCropComplete,
  onCancel,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragSessionRef = useRef<DragSession | null>(null);

  // Direct DOM refs for 60-120fps zero-re-render drag updates & GPU-light 4-rect scrim
  const scrimTopRef = useRef<HTMLDivElement | null>(null);
  const scrimBottomRef = useRef<HTMLDivElement | null>(null);
  const scrimLeftRef = useRef<HTMLDivElement | null>(null);
  const scrimRightRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const badgeRef = useRef<HTMLDivElement | null>(null);
  const badgeTextRef = useRef<HTMLSpanElement | null>(null);

  const rafIdRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const liveSelectionRef = useRef<Rect | null>(null);

  const [bounds, setBounds] = useState<ImageBounds | null>(null);
  const boundsRef = useRef<ImageBounds | null>(null);
  const [selection, setSelection] = useState<Rect | null>(null);
  const [isInteracting, setIsInteracting] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);

  // Cancel any pending rAF or close timer on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const applySelectionToDom = useCallback(
    (rect: Rect, activeBounds: ImageBounds | null) => {
      if (frameRef.current) {
        frameRef.current.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
        frameRef.current.style.width = `${rect.w}px`;
        frameRef.current.style.height = `${rect.h}px`;
      }
      if (scrimTopRef.current) {
        scrimTopRef.current.style.height = `${rect.y}px`;
      }
      if (scrimBottomRef.current) {
        scrimBottomRef.current.style.top = `${rect.y + rect.h}px`;
      }
      if (scrimLeftRef.current) {
        scrimLeftRef.current.style.top = `${rect.y}px`;
        scrimLeftRef.current.style.height = `${rect.h}px`;
        scrimLeftRef.current.style.width = `${rect.x}px`;
      }
      if (scrimRightRef.current) {
        scrimRightRef.current.style.top = `${rect.y}px`;
        scrimRightRef.current.style.height = `${rect.h}px`;
        scrimRightRef.current.style.left = `${rect.x + rect.w}px`;
      }
      const isValid = rect.w >= MIN_SELECTION_PX && rect.h >= MIN_SELECTION_PX;
      if (badgeRef.current) {
        badgeRef.current.style.opacity = isValid ? '1' : '0';
        badgeRef.current.style.transform = `translate3d(0, ${rect.y < 52 ? 12 : -32}px, 0)`;
      }
      if (badgeTextRef.current && activeBounds && isValid) {
        const natW = Math.max(1, Math.round((rect.w / Math.max(1, activeBounds.width)) * activeBounds.naturalWidth));
        const natH = Math.max(1, Math.round((rect.h / Math.max(1, activeBounds.height)) * activeBounds.naturalHeight));
        badgeTextRef.current.textContent = `${natW} × ${natH} px`;
      }
    },
    []
  );

  // Sync refs & DOM styles whenever React selection state commits (e.g. resize or draw start/end)
  useEffect(() => {
    liveSelectionRef.current = selection;
    if (selection) {
      applySelectionToDom(selection, boundsRef.current);
    }
  }, [selection, bounds, applySelectionToDom]);

  const measureImageBounds = useCallback((): ImageBounds | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const next: ImageBounds = {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      naturalWidth: img.naturalWidth || Math.round(rect.width),
      naturalHeight: img.naturalHeight || Math.round(rect.height),
    };
    boundsRef.current = next;
    setBounds(next);
    return next;
  }, []);

  useEffect(() => {
    const img = imgRef.current;
    const onResize = () => {
      const prevBounds = boundsRef.current;
      const nextBounds = measureImageBounds();
      if (!prevBounds || !nextBounds) return;
      // Preserve relative selection position cleanly across window resize
      setSelection((prev) => {
        if (!prev) return null;
        const rx = (prev.x - prevBounds.left) / Math.max(1, prevBounds.width);
        const ry = (prev.y - prevBounds.top) / Math.max(1, prevBounds.height);
        const rw = prev.w / Math.max(1, prevBounds.width);
        const rh = prev.h / Math.max(1, prevBounds.height);
        return {
          x: nextBounds.left + rx * nextBounds.width,
          y: nextBounds.top + ry * nextBounds.height,
          w: Math.max(MIN_SELECTION_PX, rw * nextBounds.width),
          h: Math.max(MIN_SELECTION_PX, rh * nextBounds.height),
        };
      });
    };

    let resizeRafId: number | null = null;
    const scheduleResize = () => {
      if (resizeRafId !== null) return;
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = null;
        onResize();
      });
    };
    const scheduleMeasure = () => {
      if (resizeRafId !== null) return;
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = null;
        measureImageBounds();
      });
    };

    window.addEventListener('resize', scheduleResize, { passive: true });
    let observer: ResizeObserver | null = null;
    if (img && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleMeasure);
      observer.observe(img);
    }
    return () => {
      if (resizeRafId !== null) window.cancelAnimationFrame(resizeRafId);
      window.removeEventListener('resize', scheduleResize);
      observer?.disconnect();
    };
  }, [measureImageBounds]);

  const handleCloseAnimated = useCallback(
    (afterClose?: () => void) => {
      if (isClosing) return;
      setIsClosing(true);
      const delayMs = shouldReduceMotion() ? 0 : motionTokens.duration.exit;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (delayMs === 0) {
        if (afterClose) afterClose();
        else onCancel();
        return;
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        if (afterClose) afterClose();
        else onCancel();
      }, delayMs);
    },
    [isClosing, onCancel]
  );

  const confirmCrop = useCallback(
    (overrideRect?: Rect) => {
      if (isCapturing) return;
      const img = imgRef.current;
      const activeBounds = measureImageBounds() || boundsRef.current;
      const targetRect = overrideRect || liveSelectionRef.current || selection;
      if (!img || !activeBounds || !targetRect) return;
      if (targetRect.w < MIN_SELECTION_PX || targetRect.h < MIN_SELECTION_PX) return;

      setIsCapturing(true);
      try {
        const scaleX = activeBounds.naturalWidth / Math.max(1, activeBounds.width);
        const scaleY = activeBounds.naturalHeight / Math.max(1, activeBounds.height);

        const clampedLeft = clamp(targetRect.x, activeBounds.left, activeBounds.right);
        const clampedTop = clamp(targetRect.y, activeBounds.top, activeBounds.bottom);
        const clampedRight = clamp(targetRect.x + targetRect.w, clampedLeft, activeBounds.right);
        const clampedBottom = clamp(targetRect.y + targetRect.h, clampedTop, activeBounds.bottom);

        const cropX = Math.max(0, Math.round((clampedLeft - activeBounds.left) * scaleX));
        const cropY = Math.max(0, Math.round((clampedTop - activeBounds.top) * scaleY));
        const cropW = Math.min(
          activeBounds.naturalWidth - cropX,
          Math.max(1, Math.round((clampedRight - clampedLeft) * scaleX))
        );
        const cropH = Math.min(
          activeBounds.naturalHeight - cropY,
          Math.max(1, Math.round((clampedBottom - clampedTop) * scaleY))
        );

        const canvas = document.createElement('canvas');
        canvas.width = cropW;
        canvas.height = cropH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setIsCapturing(false);
          return;
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

        const now = new Date();
        const pad2 = (n: number) => String(n).padStart(2, '0');
        const fileName = `Screenshot_${pad2(now.getHours())}-${pad2(now.getMinutes())}-${pad2(now.getSeconds())}.png`;
        const croppedDataUrl = canvas.toDataURL('image/png');
        const approxSize = Math.max(1, Math.round(((croppedDataUrl.length - croppedDataUrl.indexOf(',') - 1) * 3) / 4));
        handleCloseAnimated(() => onCropComplete(croppedDataUrl, fileName, approxSize));
      } catch {
        setIsCapturing(false);
      }
    },
    [handleCloseAnimated, isCapturing, measureImageBounds, onCropComplete, selection]
  );

  const handleCaptureFullScreen = useCallback(() => {
    const activeBounds = measureImageBounds() || boundsRef.current;
    if (!activeBounds) return;
    const fullRect: Rect = {
      x: activeBounds.left,
      y: activeBounds.top,
      w: activeBounds.width,
      h: activeBounds.height,
    };
    liveSelectionRef.current = fullRect;
    setSelection(fullRect);
    confirmCrop(fullRect);
  }, [confirmCrop, measureImageBounds]);

  // Keyboard shortcuts: Escape to cancel, Enter to confirm, Backspace/Delete to redraw
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCloseAnimated();
      } else if (e.key === 'Enter' && selection && selection.w >= MIN_SELECTION_PX && selection.h >= MIN_SELECTION_PX) {
        e.preventDefault();
        confirmCrop();
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && selection && !isInteracting) {
        e.preventDefault();
        liveSelectionRef.current = null;
        setSelection(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmCrop, handleCloseAnimated, isInteracting, selection]);

  const flushDragFrame = useCallback(() => {
    rafIdRef.current = null;
    const session = dragSessionRef.current;
    if (!session) return;
    const nextRect = computeDragRect(session, session.latestClientX, session.latestClientY);
    liveSelectionRef.current = nextRect;
    applySelectionToDom(nextRect, session.bounds);
  }, [applySelectionToDom]);

  const startDragSession = (
    e: React.PointerEvent,
    mode: DragMode,
    originRect: Rect
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const activeBounds = measureImageBounds() || boundsRef.current;
    if (!activeBounds) return;

    e.preventDefault();
    e.stopPropagation();

    const startX = clamp(e.clientX, activeBounds.left, activeBounds.right);
    const startY = clamp(e.clientY, activeBounds.top, activeBounds.bottom);

    dragSessionRef.current = {
      mode,
      pointerId: e.pointerId,
      startX,
      startY,
      originRect,
      bounds: activeBounds,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
    };
    liveSelectionRef.current = originRect;
    setIsInteracting(true);

    try {
      containerRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
  };

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const activeBounds = measureImageBounds() || boundsRef.current;
    if (!activeBounds) return;

    const cx = clamp(e.clientX, activeBounds.left, activeBounds.right);
    const cy = clamp(e.clientY, activeBounds.top, activeBounds.bottom);
    const initialRect: Rect = { x: cx, y: cy, w: 0, h: 0 };
    liveSelectionRef.current = initialRect;
    setSelection(initialRect);
    startDragSession(e, 'draw', initialRect);
  };

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    session.latestClientX = e.clientX;
    session.latestClientY = e.clientY;
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(flushDragFrame);
    }
  };

  const finishDragSession = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    const finalRect = computeDragRect(session, e.clientX, e.clientY);
    dragSessionRef.current = null;
    setIsInteracting(false);

    try {
      if (containerRef.current?.hasPointerCapture(e.pointerId)) {
        containerRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (finalRect.w < MIN_SELECTION_PX || finalRect.h < MIN_SELECTION_PX) {
      liveSelectionRef.current = null;
      setSelection(null);
      return;
    }

    liveSelectionRef.current = finalRect;
    applySelectionToDom(finalRect, session.bounds);
    setSelection(finalRect);
  };

  const hasValidSelection = Boolean(
    selection && selection.w >= MIN_SELECTION_PX && selection.h >= MIN_SELECTION_PX
  );

  // True natural cropped pixel dimensions
  const naturalDims =
    hasValidSelection && selection && bounds
      ? {
          w: Math.max(1, Math.round((selection.w / Math.max(1, bounds.width)) * bounds.naturalWidth)),
          h: Math.max(1, Math.round((selection.h / Math.max(1, bounds.height)) * bounds.naturalHeight)),
        }
      : null;

  // Stop pointerdown propagation on all floating controls so clicking HUD buttons never triggers backdrop draw
  const stopControlPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
  };

  const renderCornerHandle = (
    mode: 'nw' | 'ne' | 'sw' | 'se',
    posClass: string,
    cursorClass: string
  ) => (
    <div
      key={mode}
      role="presentation"
      onPointerDown={(e) => {
        const current = liveSelectionRef.current || selection;
        if (current) startDragSession(e, mode, current);
      }}
      className={cn(
        'absolute w-6 h-6 flex items-center justify-center z-30 touch-none group/handle',
        posClass,
        cursorClass
      )}
    >
      <span className="w-3 h-3 rounded-full bg-white border-[2px] border-[#0A84FF] shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform duration-150 ease-spring group-hover/handle:scale-125 group-active/handle:scale-110" />
    </div>
  );

  const renderEdgeHandle = (
    mode: 'n' | 's' | 'w' | 'e',
    posClass: string,
    barClass: string,
    cursorClass: string
  ) => (
    <div
      key={mode}
      role="presentation"
      onPointerDown={(e) => {
        const current = liveSelectionRef.current || selection;
        if (current) startDragSession(e, mode, current);
      }}
      className={cn(
        'absolute flex items-center justify-center z-20 touch-none group/edge',
        posClass,
        cursorClass
      )}
    >
      <span
        className={cn(
          'rounded-full bg-white/90 shadow-[0_1px_4px_rgba(0,0,0,0.45)] transition-transform duration-150 ease-spring group-hover/edge:scale-115 group-hover/edge:bg-white',
          barClass
        )}
      />
    </div>
  );

  // Place pixel badge cleanly above selection (clearing the NW handle), or tucked inside top-left if near top edge
  const badgeInsideTop = selection ? selection.y < 52 : false;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label="Chụp & cắt vùng ảnh màn hình"
      onPointerDown={handleBackdropPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={finishDragSession}
      onPointerCancel={finishDragSession}
      className={cn(
        'fixed inset-0 z-snipping bg-[#0a0a0c] select-none overflow-hidden flex items-center justify-center touch-none cursor-crosshair',
        isClosing ? 'liquid-backdrop-exit' : 'liquid-backdrop-enter'
      )}
    >
      {/* Fullscreen Screenshot Stage */}
      <img
        ref={imgRef}
        src={snapshotDataUrl}
        alt="Ảnh chụp màn hình để cắt"
        draggable={false}
        onLoad={measureImageBounds}
        className="max-w-full max-h-full object-contain pointer-events-none select-none"
      />

      {/* Dimmed Scrim when no selection yet */}
      {!selection && (
        <div className="absolute inset-0 bg-black/48 pointer-events-none transition-opacity duration-200 ease-spring" />
      )}

      {/* GPU-light 4-rect dark scrim around selection (zero huge box-shadow repaint storms) */}
      {selection && (
        <div
          aria-hidden="true"
          className="absolute inset-0 overflow-hidden pointer-events-none select-none z-10"
        >
          <div
            ref={scrimTopRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: 0,
              left: 0,
              right: 0,
              height: `${selection.y}px`,
            }}
            className="absolute"
          />
          <div
            ref={scrimBottomRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: `${selection.y + selection.h}px`,
              left: 0,
              right: 0,
              bottom: 0,
            }}
            className="absolute"
          />
          <div
            ref={scrimLeftRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: `${selection.y}px`,
              height: `${selection.h}px`,
              left: 0,
              width: `${selection.x}px`,
            }}
            className="absolute"
          />
          <div
            ref={scrimRightRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: `${selection.y}px`,
              height: `${selection.h}px`,
              left: `${selection.x + selection.w}px`,
              right: 0,
            }}
            className="absolute"
          />
        </div>
      )}

      {/* Selection Spotlight Frame + 8 Interactive Resize Handles */}
      {selection && (
        <div
          ref={frameRef}
          onPointerDown={(e) => {
            const current = liveSelectionRef.current || selection;
            if (current) startDragSession(e, 'move', current);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (hasValidSelection) confirmCrop();
          }}
          style={{
            left: 0,
            top: 0,
            transform: `translate3d(${selection.x}px, ${selection.y}px, 0)`,
            width: `${selection.w}px`,
            height: `${selection.h}px`,
          }}
          className="absolute z-20 cursor-move touch-none"
        >
          {/* Crisp Apple Selection Border */}
          <div className="absolute inset-0 border-[1.5px] border-[#0A84FF] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.68)] pointer-events-none" />

          {/* Subtle Rule-of-Thirds Grid (fades in smoothly while dragging/resizing like macOS/iOS Photos) */}
          <div
            className={cn(
              'absolute inset-0 pointer-events-none transition-opacity duration-200 ease-spring',
              isInteracting ? 'opacity-100' : 'opacity-0'
            )}
          >
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/35" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/35" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/35" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/35" />
          </div>

          {/* True Natural Pixel Dimension Pill (GPU-only translate3d + opacity, clear of NW handle) */}
          <div
            ref={badgeRef}
            onPointerDown={stopControlPointerDown}
            style={{
              opacity: hasValidSelection ? 1 : 0,
              transform: `translate3d(0, ${badgeInsideTop ? 12 : -32}px, 0)`,
            }}
            className="absolute top-0 left-3 px-2.5 py-0.5 rounded-full bg-[#1c1c1e]/94 border border-white/14 text-white text-[11px] font-medium tabular-nums tracking-[-0.01em] whitespace-nowrap pointer-events-none shadow-[0_6px_18px_rgba(0,0,0,0.45),inset_0_0.5px_0_rgba(255,255,255,0.14)] transition-[transform,opacity] duration-micro ease-spring"
          >
            <span ref={badgeTextRef}>
              {naturalDims ? `${naturalDims.w} × ${naturalDims.h} px` : ''}
            </span>
          </div>

          {/* 4 Interactive Corner Resize Handles */}
          {hasValidSelection && (
            <>
              {renderCornerHandle('nw', '-top-3 -left-3', 'cursor-nwse-resize')}
              {renderCornerHandle('ne', '-top-3 -right-3', 'cursor-nesw-resize')}
              {renderCornerHandle('sw', '-bottom-3 -left-3', 'cursor-nesw-resize')}
              {renderCornerHandle('se', '-bottom-3 -right-3', 'cursor-nwse-resize')}

              {/* 4 Interactive Edge Resize Handles */}
              {selection.w >= 56 &&
                renderEdgeHandle('n', '-top-2 left-5 right-5 h-4', 'w-7 h-1', 'cursor-ns-resize')}
              {selection.w >= 56 &&
                renderEdgeHandle('s', '-bottom-2 left-5 right-5 h-4', 'w-7 h-1', 'cursor-ns-resize')}
              {selection.h >= 56 &&
                renderEdgeHandle('w', '-left-2 top-5 bottom-5 w-4', 'h-7 w-1', 'cursor-ew-resize')}
              {selection.h >= 56 &&
                renderEdgeHandle('e', '-right-2 top-5 bottom-5 w-4', 'h-7 w-1', 'cursor-ew-resize')}
            </>
          )}
        </div>
      )}

      {/* Apple macOS-Style Floating Bottom Control HUD (Dedicated centering wrapper so spring transform never shifts horizontal alignment) */}
      <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] inset-x-0 z-30 flex justify-center pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] pointer-events-none">
        <div
          onPointerDown={stopControlPointerDown}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'pointer-events-auto flex items-center gap-1 p-1.5 rounded-full bg-[#1c1c1e]/96 border border-white/14 shadow-[0_22px_54px_rgba(0,0,0,0.64),inset_0_0.5px_0_rgba(255,255,255,0.16)] text-white',
            isClosing ? 'apple-modal-exit' : 'apple-modal-enter'
          )}
        >
          {!hasValidSelection ? (
            <div className="flex items-center gap-2 pl-3 pr-2 h-8">
              <SFCrop size={13.5} className="text-[#0A84FF] shrink-0" />
              <span className="text-[12.5px] font-medium text-white/92 tracking-[-0.01em] whitespace-nowrap">
                Kéo chọn vùng ảnh
              </span>
            </div>
          ) : (
            <button
              type="button"
              onPointerDown={stopControlPointerDown}
              onClick={() => confirmCrop()}
              disabled={isCapturing}
              className="h-8 px-3.5 rounded-full fm-primary-pill-surface text-[12.5px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 active:scale-95 transition-[transform,opacity] duration-150 ease-spring cursor-pointer disabled:opacity-60 whitespace-nowrap"
              title="Xác nhận cắt vùng đã chọn (Enter)"
            >
              <SFCheckmark size={12.5} />
              <span>Cắt ảnh</span>
            </button>
          )}

          <span className="w-px h-4 bg-white/14 mx-0.5 shrink-0" />

          {hasValidSelection && (
            <button
              type="button"
              onPointerDown={stopControlPointerDown}
              onClick={() => setSelection(null)}
              className="h-8 px-3 rounded-full text-[12px] font-medium text-white/82 hover:text-white hover:bg-white/10 active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Vẽ lại vùng chọn"
            >
              <SFArrowCounterclockwise size={12.5} />
              <span className="hidden sm:inline">Vẽ lại</span>
            </button>
          )}

          <button
            type="button"
            onPointerDown={stopControlPointerDown}
            onClick={handleCaptureFullScreen}
            disabled={isCapturing}
            className="h-8 px-3 rounded-full text-[12px] font-medium text-[#64D2FF] hover:text-white hover:bg-[#0A84FF]/22 active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            title="Chụp toàn bộ ảnh"
          >
            <SFViewfinder size={13} />
            <span className="hidden sm:inline">Toàn ảnh</span>
          </button>

          <span className="w-px h-4 bg-white/14 mx-0.5 shrink-0" />

          <button
            type="button"
            onPointerDown={stopControlPointerDown}
            onClick={() => handleCloseAnimated()}
            className="w-8 h-8 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0"
            title="Hủy (Esc)"
            aria-label="Hủy chụp vùng ảnh"
          >
            <SFXmark size={12.5} />
          </button>
        </div>
      </div>
    </div>
  );
};
