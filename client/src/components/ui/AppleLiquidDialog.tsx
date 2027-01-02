import { holdExclusiveToastGate } from '@/lib/exclusiveToastGate';
import React, { useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { motionTokens, useReducedMotion } from '@/lib/motion';
import { readInterruptedFlipRect, type FlipGeometry } from '@/lib/interruptibleFlip';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { useKeyboardSafeEntrance, useMobileVisualViewport } from '@/hooks/useMobileVisualViewport';
import { zIndexTokens } from '@/lib/designTokens';

export interface AppleLiquidDialogProps {
  isOpen: boolean;
  onClose: () => void;
  zIndex?: number;
  backdropClassName?: string;
  overlayClassName?: string;
  containerClassName?: string;
  contentClassName?: string;
  children: React.ReactNode | ((props: { handleClose: () => void; isClosing: boolean }) => React.ReactNode);
  title?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  closeOnEsc?: boolean;
  closeOnBackdropClick?: boolean;
  exitDurationMs?: number;
  fullscreen?: boolean;
  /** Defer global notifications until exclusive fullscreen work ends. */
  suspendGlobalToasts?: boolean;
  enterClassName?: string;
  exitClassName?: string;
}

/**
 * AppleLiquidDialog - Solid-Surface Apple HIG Modal Container
 * Driven by `useAnimatedPresence` and `useDialogA11y` (stack-aware Escape,
 * focus trap, focus restore, and reference-counted scroll lock), with a
 * 60-120 FPS GPU-composited WAAPI FLIP morph on `fullscreen` toggles.
 */
export const AppleLiquidDialog: React.FC<AppleLiquidDialogProps> = ({
  isOpen,
  onClose,
  zIndex = zIndexTokens.modal,
  backdropClassName,
  overlayClassName,
  containerClassName,
  contentClassName,
  children,
  title,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  closeOnEsc = true,
  closeOnBackdropClick = true,
  exitDurationMs,
  fullscreen = false,
  suspendGlobalToasts = false,
  enterClassName = 'apple-modal-enter',
  exitClassName = 'apple-modal-exit',
}) => {
  const reducedMotion = useReducedMotion();
  const resolvedExitMs = typeof exitDurationMs === 'number' ? exitDurationMs : motionTokens.duration.exit;
  const { shouldRender, isExiting, isEntered } = useAnimatedPresence(isOpen, resolvedExitMs + 10);
  const lastChildrenRef = useRef<React.ReactNode | null>(null);
  const lastFullscreenRef = useRef(fullscreen);
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const lastPanelRectRef = useRef<DOMRect | null>(null);
  const flipAnimRef = useRef<Animation | null>(null);
  const flipGeometryRef = useRef<FlipGeometry | null>(null);

  const mobileViewport = useMobileVisualViewport(shouldRender);
  const keyboardInterruptedEntrance = useKeyboardSafeEntrance(shouldRender, Boolean(mobileViewport?.isKeyboardOpen));

  const handleClose = useCallback(() => {
    if (isExiting) return;
    onClose();
  }, [isExiting, onClose]);

  // Keep last non-null children and fullscreen layout frozen during the exit animation
  if (isOpen && children) {
    lastChildrenRef.current = typeof children === 'function' ? children({ handleClose, isClosing: false }) : children;
  }
  if (isOpen) {
    lastFullscreenRef.current = fullscreen;
  }
  const effectiveFullscreen = isExiting ? lastFullscreenRef.current : fullscreen;
  const prevFullscreenRef = useRef(effectiveFullscreen);

  // Track the settled panel bounding rect so fullscreen FLIP starts from exact geometry
  useEffect(() => {
    if (typeof window === 'undefined' || !shouldRender || !isEntered || isExiting) return;
    const panel = dialogPanelRef.current;
    if (!panel) return;

    const captureSnapshot = () => {
      if (flipAnimRef.current) return;
      const rect = panel.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        lastPanelRectRef.current = rect;
      }
    };

    captureSnapshot();
    panel.addEventListener('animationend', captureSnapshot);

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            captureSnapshot();
          })
        : null;
    observer?.observe(panel);

    return () => {
      panel.removeEventListener('animationend', captureSnapshot);
      observer?.disconnect();
    };
  }, [shouldRender, isEntered, isExiting]);

  // Execute a 100% compositor-thread 60-120 FPS WAAPI FLIP morph whenever `fullscreen` toggles while open
  useLayoutEffect(() => {
    if (!isOpen) {
      prevFullscreenRef.current = effectiveFullscreen;
      if (flipAnimRef.current) {
        flipAnimRef.current.cancel();
        flipAnimRef.current = null;
      }
      flipGeometryRef.current = null;
      const currentPanel = dialogPanelRef.current;
      if (currentPanel) {
        currentPanel.removeAttribute('data-dialog-flipping');
        currentPanel.style.willChange = '';
      }
      lastPanelRectRef.current = null;
      return;
    }

    if (typeof window === 'undefined' || !isEntered || isExiting) {
      return;
    }

    if (reducedMotion || mobileViewport?.isKeyboardOpen) {
      prevFullscreenRef.current = effectiveFullscreen;
      flipAnimRef.current?.cancel();
      flipAnimRef.current = null;
      flipGeometryRef.current = null;
      const currentPanel = dialogPanelRef.current;
      if (currentPanel) {
        currentPanel.removeAttribute('data-dialog-flipping');
        currentPanel.style.willChange = '';
        lastPanelRectRef.current = currentPanel.getBoundingClientRect();
      }
      return;
    }

    if (prevFullscreenRef.current === effectiveFullscreen) {
      return;
    }
    prevFullscreenRef.current = effectiveFullscreen;

    const panel = dialogPanelRef.current;
    if (!panel) return;

    // The new layout has already committed. Reading its transformed bounds
    // here would apply the old transform to NEW dimensions, while the saved
    // rect is the old target, not the currently visible rectangle. Recover the
    // actual prior interpolated geometry from the running WAAPI effect before
    // cancelling it, so an interrupted morph reverses without a size/position jump.
    let prevRect = lastPanelRectRef.current;
    const previousAnimation = flipAnimRef.current;
    const previousGeometry = flipGeometryRef.current;
    if (previousAnimation) {
      if (previousGeometry) {
        prevRect = readInterruptedFlipRect(previousAnimation, previousGeometry);
      }
      previousAnimation.cancel();
      flipAnimRef.current = null;
      flipGeometryRef.current = null;
      panel.removeAttribute('data-dialog-flipping');
      panel.style.willChange = '';
    }

    const nextRect = panel.getBoundingClientRect();
    lastPanelRectRef.current = nextRect;

    if (!prevRect || nextRect.width <= 0 || nextRect.height <= 0 || typeof panel.animate !== 'function') {
      return;
    }

    const dx = prevRect.left - nextRect.left + (prevRect.width - nextRect.width) / 2;
    const dy = prevRect.top - nextRect.top + (prevRect.height - nextRect.height) / 2;
    const sx = prevRect.width / nextRect.width;
    const sy = prevRect.height / nextRect.height;

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) {
      return;
    }

    panel.style.willChange = 'transform';
    panel.setAttribute('data-dialog-flipping', 'true');

    const anim = panel.animate(
      [
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
        },
      ],
      {
        duration: motionTokens.duration.spatial,
        easing: motionTokens.easing.spring,
        fill: 'none',
      }
    );
    flipAnimRef.current = anim;
    flipGeometryRef.current = { from: prevRect, to: nextRect };

    const handleSettled = () => {
      // A cancellation event from an older FLIP must not clear a newer one.
      if (flipAnimRef.current !== anim) return;
      flipAnimRef.current = null;
      flipGeometryRef.current = null;
      const currentPanel = dialogPanelRef.current;
      if (currentPanel) {
        currentPanel.removeAttribute('data-dialog-flipping');
        currentPanel.style.willChange = '';
        if (typeof window !== 'undefined') {
          const settledRect = currentPanel.getBoundingClientRect();
          if (settledRect.width > 0 && settledRect.height > 0) {
            lastPanelRectRef.current = settledRect;
          }
        }
      }
    };

    anim.onfinish = handleSettled;
    anim.oncancel = handleSettled;
  }, [effectiveFullscreen, isOpen, isEntered, isExiting, reducedMotion, mobileViewport?.isKeyboardOpen]);

  // Cancel any in-flight FLIP animation and release GPU tile memory on unmount
  useEffect(() => {
    const panel = dialogPanelRef.current;
    return () => {
      if (flipAnimRef.current) {
        flipAnimRef.current.cancel();
        flipAnimRef.current = null;
      }
      flipGeometryRef.current = null;
      const activePanel = dialogPanelRef.current || panel;
      if (activePanel) {
        activePanel.removeAttribute('data-dialog-flipping');
        activePanel.style.willChange = '';
      }
    };
  }, []);

  useDialogA11y({
    active: shouldRender,
    isExiting,
    containerRef: dialogPanelRef,
    onEscape: handleClose,
    closeOnEsc,
    lockScroll: true,
    trapFocus: true,
    initialFocus: true,
    restoreFocus: true,
    ignoreEscWhenListboxOpen: true,
  });

  useLayoutEffect(() => {
    if (shouldRender && effectiveFullscreen && suspendGlobalToasts) return holdExclusiveToastGate();
  }, [shouldRender, effectiveFullscreen, suspendGlobalToasts]);

  if (!shouldRender) return null;

  const hasCustomMaxH = /(?:^|\s)(?:[a-z]+:)?max-h-/.test(`${containerClassName || ''} ${contentClassName || ''}`);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabelledBy ? undefined : (ariaLabel || title || 'Cửa sổ')}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      onClick={closeOnBackdropClick && !isExiting ? handleClose : undefined}
      style={{
        zIndex,
        ...(isExiting && exitDurationMs !== undefined ? { animationDuration: `${exitDurationMs}ms` } : {}),
        ...(mobileViewport?.isKeyboardOpen
          ? { top: `${mobileViewport.top}px`, height: `${mobileViewport.height}px`, bottom: 'auto' }
          : {}),
      }}
      className={cn(
        effectiveFullscreen
          ? 'fixed inset-0 flex items-center justify-center p-0 bg-[var(--fm-scrim)] overflow-hidden'
          : [
              'fixed inset-0 flex items-center justify-center pt-[max(0.75rem,env(safe-area-inset-top,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:p-4 bg-[var(--fm-scrim)] overflow-hidden',
              mobileViewport?.isKeyboardOpen ? 'pb-2' : 'pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]',
            ],
        isExiting
          ? 'liquid-backdrop-exit pointer-events-none'
          : isEntered
            ? 'liquid-backdrop-enter pointer-events-auto'
            : 'apple-enter-prepare',
        backdropClassName,
        overlayClassName
      )}
    >
      <div
        ref={dialogPanelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          ...(isExiting && exitDurationMs !== undefined ? { animationDuration: `${exitDurationMs}ms` } : {}),
          // Custom panel max-height classes often use dvh (layout viewport).
          // Clamp to the actual visible overlay when the keyboard occludes it.
          ...(mobileViewport?.isKeyboardOpen ? { maxHeight: '100%' } : {}),
        }}
        className={cn(
          effectiveFullscreen
            ? [
                'outline-none overscroll-contain w-full h-full max-w-none',
                !hasCustomMaxH && 'max-h-none sm:max-h-none',
              ]
            : 'outline-none overscroll-contain max-h-[calc(100%-env(safe-area-inset-top,0px)-12px)] sm:max-h-[90dvh]',
          isExiting
            ? `${mobileViewport?.isKeyboardOpen ? 'liquid-backdrop-exit' : exitClassName} pointer-events-none`
            : isEntered
              ? (keyboardInterruptedEntrance ? 'pointer-events-auto' : `${enterClassName} pointer-events-auto`)
              : 'apple-enter-prepare',
          containerClassName,
          contentClassName
        )}
      >
        {isExiting && lastChildrenRef.current
          ? lastChildrenRef.current
          : typeof children === 'function'
            ? children({ handleClose, isClosing: isExiting })
            : children}
      </div>
    </div>,
    document.body
  );
};
