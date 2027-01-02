import { useEffect, useRef } from 'react';
import { acquireBodyScrollLock } from '@/lib/scrollLock';

/**
 * Module-level dialog/popover stack so nested modals & overlays
 * always route Escape and focus trapping strictly to the top-most surface.
 */
const dialogStack: symbol[] = [];

function isTopMostDialog(id: symbol): boolean {
  return dialogStack.length > 0 && dialogStack[dialogStack.length - 1] === id;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ');

function getVisibleFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    return el.getClientRects().length > 0;
  });
}

export interface UseDialogA11yOptions {
  /** Whether the dialog/overlay is mounted in the DOM (typically `shouldRender` or `isOpen`). */
  active: boolean;
  /** True during close animation; blocks duplicate Escape/Tab handling and pops stack early. */
  isExiting?: boolean;
  /** Ref to the dialog panel container element. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Called when Escape is pressed while this dialog is top-most in the stack. */
  onEscape?: () => void;
  /** Enable Escape key dismissal (default: true). */
  closeOnEsc?: boolean;
  /** Lock document.body scroll via reference-counted lock while active (default: true). */
  lockScroll?: boolean;
  /** Trap Tab / Shift+Tab inside containerRef while top-most (default: true). */
  trapFocus?: boolean;
  /** Move initial focus into containerRef on open if focus is outside (default: true). */
  initialFocus?: boolean;
  /** Restore focus to previously active element on close (default: true). */
  restoreFocus?: boolean;
  /** Defer Escape if an open [role="listbox"] popover is mounted above this dialog. */
  ignoreEscWhenListboxOpen?: boolean;
}

/**
 * Unified WCAG 2.2 AA dialog accessibility hook:
 * - Stack-aware Escape key handling (nested child closes before parent)
 * - Focus trap (handles position:fixed elements cleanly without offsetParent bugs)
 * - Focus save & restore on close
 * - Reference-counted body scroll lock
 */
export function useDialogA11y({
  active,
  isExiting = false,
  containerRef,
  onEscape,
  closeOnEsc = true,
  lockScroll = true,
  trapFocus = true,
  initialFocus = true,
  restoreFocus = true,
  ignoreEscWhenListboxOpen = false,
}: UseDialogA11yOptions): void {
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) {
    idRef.current = Symbol('buyo-dialog');
  }

  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const previousFocusRef = useRef<HTMLElement | null>(null);

  const initiallyFocusedPanelRef = useRef<HTMLElement | null>(null);

  // Preserve the opener across the entire dialog lifetime. Scroll locking can
  // change independently (e.g. anchored calendar switches to a mobile sheet).
  useEffect(() => {
    if (!active) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (restoreFocus) {
        const prevEl = previousFocusRef.current;
        if (prevEl && prevEl.isConnected) {
          prevEl.focus({ preventScroll: true });
        }
      }
      previousFocusRef.current = null;
      initiallyFocusedPanelRef.current = null;
    };
  }, [active, restoreFocus, containerRef]);

  useEffect(() => {
    if (!active || !lockScroll) return;
    return acquireBodyScrollLock();
  }, [active, lockScroll]);

  // A portal may not exist on the first active commit: anchored positioning
  // must first resolve its coordinates. Reconcile the actual panel on React
  // commits, but focus only once per DOM panel, not on every rerender or frame.
  useEffect(() => {
    if (!active || isExiting || !initialFocus) return;
    const panel = containerRef.current;
    if (!panel || panel === initiallyFocusedPanelRef.current) return;
    initiallyFocusedPanelRef.current = panel;
    if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
  });

  // Register on top-most dialog stack while open & not exiting, and bind Escape + Tab trap
  useEffect(() => {
    if (!active || isExiting) return;

    const dialogId = idRef.current!;
    const existingIdx = dialogStack.indexOf(dialogId);
    if (existingIdx !== -1) {
      dialogStack.splice(existingIdx, 1);
    }
    dialogStack.push(dialogId);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopMostDialog(dialogId)) return;

      if (e.key === 'Escape' && closeOnEsc && onEscapeRef.current) {
        if (ignoreEscWhenListboxOpen && document.querySelector('[role="listbox"]')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onEscapeRef.current();
        return;
      }

      if (e.key === 'Tab' && trapFocus && containerRef.current) {
        const panel = containerRef.current;
        const focusable = getVisibleFocusableElements(panel);
        if (focusable.length === 0) {
          e.preventDefault();
          panel.focus({ preventScroll: true });
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const activeEl = document.activeElement as HTMLElement | null;
        const insidePanel = activeEl ? panel.contains(activeEl) : false;

        if (!insidePanel) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }

        if (e.shiftKey && (activeEl === first || activeEl === panel)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && activeEl === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      const idx = dialogStack.indexOf(dialogId);
      if (idx !== -1) {
        dialogStack.splice(idx, 1);
      }
    };
  }, [active, isExiting, closeOnEsc, trapFocus, ignoreEscWhenListboxOpen, containerRef]);
}
