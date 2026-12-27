import React, { useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { useMobileVisualViewport } from '@/hooks/useMobileVisualViewport';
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
  enterClassName?: string;
  exitClassName?: string;
}

/**
 * AppleLiquidDialog - Solid-Surface Apple HIG Modal Container
 * Driven by `useAnimatedPresence` and `useDialogA11y` (stack-aware Escape,
 * focus trap, focus restore, and reference-counted scroll lock).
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
  enterClassName = 'apple-modal-enter',
  exitClassName = 'apple-modal-exit',
}) => {
  const resolvedExitMs = typeof exitDurationMs === 'number' ? exitDurationMs : motionTokens.duration.exit;
  const { shouldRender, isExiting, isEntered } = useAnimatedPresence(isOpen, resolvedExitMs + 10);
  const lastChildrenRef = useRef<React.ReactNode | null>(null);
  const lastFullscreenRef = useRef(fullscreen);
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);

  const mobileViewport = useMobileVisualViewport(shouldRender);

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
        style={isExiting && exitDurationMs !== undefined ? { animationDuration: `${exitDurationMs}ms` } : undefined}
        className={cn(
          effectiveFullscreen
            ? [
                'outline-none overscroll-contain w-full h-full max-w-none',
                !hasCustomMaxH && 'max-h-none sm:max-h-none',
              ]
            : 'outline-none overscroll-contain max-h-[calc(100%-env(safe-area-inset-top,0px)-12px)] sm:max-h-[90dvh]',
          isExiting
            ? `${exitClassName} pointer-events-none`
            : isEntered
              ? `${enterClassName} pointer-events-auto`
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
