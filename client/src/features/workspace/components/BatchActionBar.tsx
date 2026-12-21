import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SFTrash, SFSquareOnSquare, SFArrowUpRightSquare } from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';

interface BatchActionBarProps {
  selectedCount: number;
  onBatchCopy?: () => void;
  onBatchOpenLinks?: () => void;
  onBatchDelete: () => void;
  onClearSelection: () => void;
}

export const BatchActionBar: React.FC<BatchActionBarProps> = React.memo(
  ({ selectedCount, onBatchCopy, onBatchOpenLinks, onBatchDelete, onClearSelection }) => {
    const [centerX, setCenterX] = useState<number | null>(null);
    // Keep last non-zero count during the 220ms exit transition so the badge never flashes "0"
    const [displayCount, setDisplayCount] = useState(selectedCount);

    useEffect(() => {
      if (selectedCount > 0) setDisplayCount(selectedCount);
    }, [selectedCount]);

    useEffect(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      let pendingRaf: number | null = null;
      const updateCenter = () => {
        const mainEl = document.querySelector('main');
        const nextCenter =
          mainEl && mainEl.getBoundingClientRect().width > 0
            ? Math.round(mainEl.getBoundingClientRect().left + mainEl.getBoundingClientRect().width / 2)
            : Math.round(window.innerWidth / 2);
        setCenterX((prev) => (prev === nextCenter ? prev : nextCenter));
      };
      const scheduleUpdate = () => {
        if (pendingRaf !== null) return;
        pendingRaf = requestAnimationFrame(() => {
          pendingRaf = null;
          updateCenter();
        });
      };

      updateCenter();

      const mainEl = document.querySelector('main');
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleUpdate) : null;
      if (ro && mainEl) ro.observe(mainEl);
      window.addEventListener('resize', scheduleUpdate, { passive: true });

      return () => {
        if (pendingRaf !== null) cancelAnimationFrame(pendingRaf);
        ro?.disconnect();
        window.removeEventListener('resize', scheduleUpdate);
      };
    }, []);

    if (typeof document === 'undefined') return null;

    const isVisible = selectedCount > 0;
    const shownCount = isVisible ? selectedCount : displayCount;

    const actionBtnBase =
      'inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3 sm:px-3.5 rounded-pill text-[13px] font-medium tracking-[-0.01em] select-none cursor-pointer touch-manipulation transform-gpu transition-[transform,background-color,border-color,color,opacity] duration-micro ease-spring active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50';

    return createPortal(
      <div
        role="toolbar"
        aria-label="Thao tác hàng loạt"
        aria-hidden={!isVisible}
        style={centerX !== null ? { left: `${centerX}px` } : undefined}
        className={`fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] sm:bottom-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] ${
          centerX === null ? 'left-1/2' : ''
        } -translate-x-1/2 z-50 max-w-[calc(100vw-max(1.5rem,env(safe-area-inset-left,0px)+env(safe-area-inset-right,0px)))] transition-[transform,opacity,visibility] duration-220 ease-spring ${
          isVisible
            ? 'translate-y-0 opacity-100 scale-100 pointer-events-auto visible'
            : 'translate-y-12 opacity-0 scale-[0.96] pointer-events-none invisible'
        }`}
      >
        <div className="flex items-center gap-1.5 p-1.5 rounded-pill bg-white dark:bg-[#1c1c1e] border border-black/[0.09] dark:border-white/[0.14] shadow-[0_20px_50px_-12px_rgba(0,0,0,0.18),0_4px_14px_-2px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.72),0_4px_16px_-2px_rgba(0,0,0,0.45),inset_0_0.5px_0_rgba(255,255,255,0.16)] whitespace-nowrap">
          <div
            aria-live="polite"
            className="flex items-center gap-2 pl-1.5 pr-1 select-none"
          >
            <span className="min-w-[26px] h-[26px] sm:min-w-[24px] sm:h-[24px] px-1.5 rounded-pill fm-primary-pill-surface text-white inline-flex items-center justify-center text-[12px] font-semibold tabular-nums leading-none">
              {shownCount}
            </span>
            <span className="hidden sm:inline text-[13px] font-semibold tracking-[-0.01em] text-fm-textPrimary">
              đã chọn
            </span>
          </div>

          <div aria-hidden="true" className="h-4 w-px bg-black/[0.1] dark:bg-white/[0.14] shrink-0 mx-0.5" />

          {onBatchOpenLinks && (
            <button
              type="button"
              tabIndex={isVisible ? 0 : -1}
              disabled={!isVisible}
              onClick={onBatchOpenLinks}
              className={`${actionBtnBase} liquid-lens-pill text-fm-textPrimary`}
              title="Mở đồng loạt các link đã chọn trong tab mới"
            >
              <SFArrowUpRightSquare size={14} className="text-[#248A3D] dark:text-[#30D158] shrink-0" />
              <span>
                Mở<span className="hidden sm:inline tabular-nums"> ({shownCount})</span>
              </span>
            </button>
          )}

          {onBatchCopy && (
            <button
              type="button"
              tabIndex={isVisible ? 0 : -1}
              disabled={!isVisible}
              onClick={onBatchCopy}
              className={`${actionBtnBase} fm-tinted-pill-surface macos-btn-bordered-tinted`}
              title="Sao chép danh sách các mục đã chọn (chuẩn gửi Zalo / Email)"
            >
              <SFSquareOnSquare size={14} className="shrink-0" />
              <span>Sao chép</span>
            </button>
          )}

          <button
            type="button"
            tabIndex={isVisible ? 0 : -1}
            disabled={!isVisible}
            onClick={onBatchDelete}
            className={`${actionBtnBase} fm-danger-glass-pill macos-btn-bordered-destructive`}
            title={`Xóa ${shownCount} mục đã chọn`}
          >
            <SFTrash size={14} className="shrink-0" />
            <span>
              Xóa<span className="hidden sm:inline tabular-nums"> {shownCount} mục</span>
            </span>
          </button>

          <div aria-hidden="true" className="h-4 w-px bg-black/[0.1] dark:bg-white/[0.14] shrink-0 mx-0.5" />

          <CloseButton
            size="md"
            tabIndex={isVisible ? 0 : -1}
            disabled={!isVisible}
            onClick={onClearSelection}
            label="Bỏ chọn tất cả (Esc)"
            title="Bỏ chọn (Esc)"
            className="w-9 h-9 sm:w-8 sm:h-8"
          />
        </div>
      </div>,
      document.body
    );
  }
);
