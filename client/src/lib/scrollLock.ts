/**
 * Reference-counted body scroll lock to prevent nested dialogs, drawers,
 * and overlays from clobbering `document.body.style.overflow` on unmount.
 */
let lockCount = 0;
let savedBodyOverflow = '';
let savedHtmlOverflow = '';
let savedOverscroll = '';

export function acquireBodyScrollLock(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }
  if (lockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedHtmlOverflow = document.documentElement.style.overflow;
    savedOverscroll = document.documentElement.style.overscrollBehavior;
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    document.body.style.overflow = 'hidden';
  }
  lockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0 && typeof document !== 'undefined') {
      document.body.style.overflow = savedBodyOverflow;
      document.documentElement.style.overflow = savedHtmlOverflow;
      document.documentElement.style.overscrollBehavior = savedOverscroll;
      if (typeof window !== 'undefined' && window.scrollY > 0) {
        window.scrollTo(0, 0);
      }
    }
  };
}
