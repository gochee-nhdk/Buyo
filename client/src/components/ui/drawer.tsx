import React, { useId, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { CloseButton } from '@/components/ui/close-button';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { useKeyboardSafeEntrance, useMobileVisualViewport } from '@/hooks/useMobileVisualViewport';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  width?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  width = 'md'
}) => {
  const { shouldRender, isExiting, isEntered } = useAnimatedPresence(isOpen, motionTokens.duration.exit + 10);
  const mobileViewport = useMobileVisualViewport(shouldRender);
  const keyboardInterruptedEntrance = useKeyboardSafeEntrance(shouldRender, Boolean(mobileViewport?.isKeyboardOpen));
  const lastChildrenRef = useRef<React.ReactNode | null>(null);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  // Preserve non-null children during the exit animation so forms don't flash blank
  if (isOpen && children) {
    lastChildrenRef.current = children;
  }

  // Ensure form scroll container starts cleanly at the top on open
  useEffect(() => {
    if (!isOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      if (bodyScrollRef.current) {
        bodyScrollRef.current.scrollTop = 0;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isOpen]);

  const handleClose = useCallback(() => {
    if (isExiting) return;
    onClose();
  }, [isExiting, onClose]);

  useDialogA11y({
    active: shouldRender,
    isExiting,
    containerRef: drawerPanelRef,
    onEscape: handleClose,
    closeOnEsc: true,
    lockScroll: true,
    trapFocus: true,
    initialFocus: true,
    restoreFocus: true,
    ignoreEscWhenListboxOpen: true,
  });

  if (!shouldRender) return null;

  const widths = {
    sm: 'max-w-md',
    md: 'max-w-[540px]',
    lg: 'max-w-2xl',
    xl: 'max-w-3xl',
    '2xl': 'max-w-6xl',
    full: 'max-w-[94vw]'
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      aria-label={title ? undefined : 'Bảng chức năng'}
      aria-describedby={description ? descriptionId : undefined}
      style={
        mobileViewport?.isKeyboardOpen
          ? { top: `${mobileViewport.top}px`, height: `${mobileViewport.height}px`, bottom: 'auto' }
          : undefined
      }
      className="fixed inset-0 z-drawer overflow-hidden flex items-end sm:items-center justify-center pt-[env(safe-area-inset-top,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] pb-0 sm:p-6"
    >
      {/* Solid scrim backdrop (zero blur) */}
      <div
        className={cn(
          'fixed inset-0 bg-[var(--fm-scrim)]',
          isExiting
            ? 'liquid-backdrop-exit pointer-events-none'
            : isEntered
              ? 'liquid-backdrop-enter pointer-events-auto'
              : 'apple-enter-prepare'
        )}
        onClick={handleClose}
      />
      {/* Centered Solid-Surface Dialog on Desktop / Flush Bottom Sheet on Mobile */}
      <div
        ref={drawerPanelRef}
        tabIndex={-1}
        style={mobileViewport?.isKeyboardOpen ? { maxHeight: '100%' } : undefined}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative w-full bg-[var(--fm-surface-modal)] shadow-fm-modal border-t sm:border border-black/[0.08] dark:border-white/[0.12] rounded-t-[24px] sm:rounded-modal rounded-b-none sm:rounded-b-modal flex flex-col max-h-[calc(100dvh-env(safe-area-inset-top,0px)-12px)] sm:max-h-[90dvh] overflow-hidden z-10 outline-none',
          mobileViewport?.isKeyboardOpen ? 'pb-0' : 'pb-[env(safe-area-inset-bottom,0px)]',
          widths[width],
          isExiting
            ? (mobileViewport?.isKeyboardOpen ? 'liquid-backdrop-exit pointer-events-none' : 'apple-drawer-surface-exit pointer-events-none')
            : isEntered
              ? (keyboardInterruptedEntrance ? 'pointer-events-auto' : 'apple-drawer-surface-enter pointer-events-auto')
              : 'apple-enter-prepare'
        )}
      >
        {/* Unified Header + Mobile Sheet Drag Indicator Handle (zero seam, zero negative margin) */}
        <div className="shrink-0 bg-[var(--fm-surface-chrome)] rounded-t-[24px] sm:rounded-t-none border-b border-black/[0.06] dark:border-white/10">
          <div aria-hidden="true" className="sm:hidden flex justify-center pt-2.5 pb-1 select-none">
            <div className="w-10 h-1.5 rounded-pill bg-black/20 dark:bg-white/20" />
          </div>
          <div className="px-4 sm:px-6 pt-2 pb-3.5 sm:py-5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              {title && (
                <h2 id={titleId} className="text-[17px] sm:text-[19px] font-bold text-fm-textPrimary tracking-tight truncate">
                  {title}
                </h2>
              )}
              {description && (
                <p id={descriptionId} className="text-[12.5px] sm:text-[13px] text-fm-textSecondary mt-0.5 leading-normal">
                  {description}
                </p>
              )}
            </div>
            <CloseButton onClick={handleClose} size="md" className="shrink-0" />
          </div>
        </div>
        <div ref={bodyScrollRef} className="p-4 sm:p-6 overflow-y-auto overscroll-contain min-h-0 flex-1 apple-thin-scrollbar">
          {isExiting && lastChildrenRef.current ? lastChildrenRef.current : children}
        </div>
      </div>
    </div>,
    document.body
  );
};
