import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SFTrash, SFSquareOnSquare, SFArrowUpRightSquare } from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { computeBatchToolbarRegion, formatBatchCount } from '../utils/batchSelection';

interface BatchActionBarProps {
  selectedCount: number;
  /** Number of valid links that the Open action can actually attempt (max 10). */
  openCount?: number;
  onBatchCopy?: () => void;
  onBatchOpenLinks?: () => void;
  onBatchDelete: () => void;
  onClearSelection: () => void;
}

export const BatchActionBar: React.FC<BatchActionBarProps> = React.memo(
  ({ selectedCount, openCount, onBatchCopy, onBatchOpenLinks, onBatchDelete, onClearSelection }) => {
    const isVisible = selectedCount > 0;
    const { shouldRender, isExiting } = useAnimatedPresence(isVisible, motionTokens.duration.exit);
    const toolbarRef = useRef<HTMLDivElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);
    const current = { count: selectedCount, openCount: openCount ?? selectedCount, hasOpen: Boolean(onBatchOpenLinks), hasCopy: Boolean(onBatchCopy) };
    const lastVisibleRef = useRef(current);
    if (isVisible) lastVisibleRef.current = current;
    // Never flash zero or remove an action mid-exit when a tab/selection changes.
    const shown = isVisible ? current : lastVisibleRef.current;

    const readRegion = () => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return { left: 0, right: 0, bottom: 0, width: 0 };
      return computeBatchToolbarRegion(window.innerWidth, window.innerHeight, document.getElementById('main-content')?.getBoundingClientRect() ?? null, window.visualViewport ?? null);
    };
    const [region, setRegion] = useState(readRegion);

    useLayoutEffect(() => {
      if (!shouldRender || typeof window === 'undefined') return;
      let pendingRaf: number | null = null;
      const updateRegion = () => {
        const next = readRegion();
        setRegion((prev) => prev.left === next.left && prev.right === next.right && prev.bottom === next.bottom && prev.width === next.width ? prev : next);
      };
      const scheduleUpdate = () => {
        if (pendingRaf !== null) return;
        pendingRaf = requestAnimationFrame(() => { pendingRaf = null; updateRegion(); });
      };
      updateRegion();
      const main = document.getElementById('main-content');
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleUpdate);
      if (main) observer?.observe(main);
      window.addEventListener('resize', scheduleUpdate, { passive: true });
      window.visualViewport?.addEventListener('resize', scheduleUpdate, { passive: true });
      window.visualViewport?.addEventListener('scroll', scheduleUpdate, { passive: true });
      return () => {
        if (pendingRaf !== null) cancelAnimationFrame(pendingRaf);
        observer?.disconnect();
        window.removeEventListener('resize', scheduleUpdate);
        window.visualViewport?.removeEventListener('resize', scheduleUpdate);
        window.visualViewport?.removeEventListener('scroll', scheduleUpdate);
      };
    }, [shouldRender]);

    useLayoutEffect(() => {
      if (isVisible && document.activeElement instanceof HTMLElement && !toolbarRef.current?.contains(document.activeElement)) {
        previousFocusRef.current = document.activeElement;
      }
    }, [isVisible]);

    const clearSelection = () => {
      if (!isVisible) return;
      if (toolbarRef.current?.contains(document.activeElement)) {
        const previous = previousFocusRef.current;
        if (previous?.isConnected && previous !== document.body) previous.focus({ preventScroll: true });
        else document.getElementById('main-content')?.focus({ preventScroll: true });
      }
      onClearSelection();
    };
    const handleToolbarKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!isVisible) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        clearSelection();
        return;
      }
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0 || !buttons.length) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    };

    if (typeof document === 'undefined' || !shouldRender) return null;

    // A two-row dock is preferable to clipped destructive/close buttons on narrow
    // displays. The breakpoint depends on actual main width, not just the screen.
    const compact = region.width < (shown.hasOpen ? 600 : 485);
    const actionBtnBase = `inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 [@media(pointer:coarse)]:h-11 px-2.5 sm:px-3 rounded-pill text-[13px] font-medium tracking-[-0.01em] select-none cursor-pointer touch-manipulation transform-gpu transition-[transform,background-color,color,opacity] duration-micro ease-spring active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 disabled:opacity-40 disabled:cursor-not-allowed ${compact ? 'flex-1 min-w-0 px-2' : 'shrink-0'}`;
    const countLabel = formatBatchCount(shown.count);

    return createPortal(
      // Keep the geometry and animation on separate elements. Transforming the
      // inner surface can't change its viewport anchor or trigger layout work.
      <div
        style={{ left: region.left, right: region.right, bottom: `calc(${region.bottom}px + max(0.75rem, env(safe-area-inset-bottom, 0px)))` }}
        className="fixed z-50 flex justify-center pointer-events-none pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))]"
      >
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="Thao tác hàng loạt"
          aria-hidden={!isVisible}
          inert={!isVisible}
          onKeyDown={handleToolbarKey}
          className={`${compact ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-[22px] w-full max-w-[420px]' : 'flex items-center gap-2 rounded-pill w-max'} ${isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter pointer-events-auto'} max-w-full p-2 bg-white dark:bg-[#1c1c1e] shadow-fm-modal whitespace-nowrap`}
        >
          <div aria-live="polite" aria-atomic="true" className="flex items-center gap-2 px-1.5 min-w-0 select-none">
            <span className="sr-only">{shown.count} mục đã chọn</span>
            <span aria-hidden="true" title={`${shown.count} mục đã chọn`} className="w-11 h-8 shrink-0 rounded-pill fm-primary-pill-surface text-white inline-flex items-center justify-center text-[12px] font-semibold tabular-nums leading-none">
              {countLabel}
            </span>
            <span aria-hidden="true" className="text-[13px] font-semibold tracking-[-0.01em] text-fm-textPrimary">đã chọn</span>
          </div>

          <div aria-hidden="true" className={`${compact ? 'hidden' : 'h-5 w-px bg-black/[0.1] dark:bg-white/[0.14] shrink-0'}`} />
          <div className={`flex items-center gap-1.5 ${compact ? 'col-span-2 row-start-2 w-full' : 'shrink-0'}`}>
            {shown.hasOpen && (
              <button
                type="button"
                tabIndex={isVisible ? 0 : -1}
                disabled={!isVisible || shown.openCount === 0}
                onClick={(e) => { if (e.detail <= 1) onBatchOpenLinks?.(); }}
                className={`${actionBtnBase} liquid-lens-pill text-fm-textPrimary`}
                aria-label={`Mở ${shown.openCount} liên kết hợp lệ (tối đa 10 tab)`}
                title={shown.openCount ? `Mở ${shown.openCount} liên kết hợp lệ (tối đa 10 tab)` : 'Không có liên kết hợp lệ'}
              >
                <SFArrowUpRightSquare size={15} className="text-[#248A3D] dark:text-[#30D158] shrink-0" aria-hidden="true" />
                <span>{compact ? `Mở ${shown.openCount}` : 'Mở'}</span>
                {!compact && <span className="inline-block w-8 text-center tabular-nums">({shown.openCount})</span>}
              </button>
            )}
            {shown.hasCopy && (
              <button type="button" tabIndex={isVisible ? 0 : -1} disabled={!isVisible} onClick={onBatchCopy} className={`${actionBtnBase} fm-tinted-pill-surface`} title={`Sao chép ${shown.count} mục đã chọn`} aria-label={`Sao chép ${shown.count} mục đã chọn`}>
                <SFSquareOnSquare size={15} className="shrink-0" aria-hidden="true" />
                <span>{compact ? 'Chép' : 'Sao chép'}</span>
              </button>
            )}
            <button type="button" tabIndex={isVisible ? 0 : -1} disabled={!isVisible} onClick={onBatchDelete} className={`${actionBtnBase} fm-danger-glass-pill`} title={`Xóa ${shown.count} mục đã chọn`} aria-label={`Xóa ${shown.count} mục đã chọn`}>
              <SFTrash size={15} className="shrink-0" aria-hidden="true" />
              <span>Xóa</span>
              {!compact && <span className="inline-flex items-center justify-end w-[65px] gap-1 tabular-nums">{countLabel} mục</span>}
            </button>
          </div>

          <div aria-hidden="true" className={`${compact ? 'hidden' : 'h-5 w-px bg-black/[0.1] dark:bg-white/[0.14] shrink-0'}`} />
          <CloseButton size="md" tabIndex={isVisible ? 0 : -1} disabled={!isVisible} onClick={clearSelection} label="Bỏ chọn tất cả (Esc)" title="Bỏ chọn (Esc)" className={`w-11 h-11 sm:w-9 sm:h-9 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 ${compact ? 'col-start-2 row-start-1 justify-self-end' : ''}`} />
        </div>
      </div>,
      document.body
    );
  }
);
BatchActionBar.displayName = 'BatchActionBar';
