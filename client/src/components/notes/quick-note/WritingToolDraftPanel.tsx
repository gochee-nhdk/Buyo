import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import {
  SFWandAndSparkles,
  SFArrowDownRightAndArrowUpLeft,
  SFArrowUpLeftAndArrowDownRight,
  SFDocumentOnDocument,
  SFPlus,
  SFCheckmark,
} from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { formatWritingToolResultHtml } from './noteHelpers';

export interface WritingToolDraftData {
  title: string;
  result: string;
}

export interface WritingToolDraftPanelProps {
  aiDraft: WritingToolDraftData | null;
  writingToolLoading: boolean;
  isDraftExpanded: boolean;
  aiDraftCopied: boolean;
  onToggleExpand: () => void;
  onDiscard: () => void;
  onCancelLoading: () => void;
  onCopy: () => void;
  onApply: (mode: 'append' | 'replace') => void;
}

export const WritingToolDraftPanel: React.FC<WritingToolDraftPanelProps> = React.memo(
  ({
    aiDraft,
    writingToolLoading,
    isDraftExpanded,
    aiDraftCopied,
    onToggleExpand,
    onDiscard,
    onCancelLoading,
    onCopy,
    onApply,
  }) => {
    const formattedDraftHtml = aiDraft ? sanitizeNoteHTML(formatWritingToolResultHtml(aiDraft.result)) : '';
    const effectiveExpanded = Boolean(isDraftExpanded && aiDraft);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const lastRectRef = useRef<DOMRect | null>(null);
    const prevExpandedRef = useRef(effectiveExpanded);
    const flipAnimRef = useRef<Animation | null>(null);

    useEffect(() => {
      if (typeof window === 'undefined') return;
      const panel = panelRef.current;
      if (!panel) return;

      const captureSnapshot = () => {
        if (flipAnimRef.current) return;
        const rect = panel.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          lastRectRef.current = rect;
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
    }, []);

    useLayoutEffect(() => {
      if (typeof window === 'undefined') return;
      if (prevExpandedRef.current === effectiveExpanded) return;
      prevExpandedRef.current = effectiveExpanded;

      const panel = panelRef.current;
      if (!panel) return;

      if (flipAnimRef.current) {
        flipAnimRef.current.cancel();
        flipAnimRef.current = null;
      }

      const prevRect = lastRectRef.current;
      const nextRect = panel.getBoundingClientRect();
      lastRectRef.current = nextRect;

      if (!prevRect || nextRect.width <= 0 || nextRect.height <= 0 || typeof panel.animate !== 'function') {
        return;
      }

      const dx = prevRect.left - nextRect.left + (prevRect.width - nextRect.width) / 2;
      const dy = prevRect.top - nextRect.top + (prevRect.height - nextRect.height) / 2;
      const sx = prevRect.width / nextRect.width;
      const sy = prevRect.height / nextRect.height;

      const anim = panel.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
          { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
        ],
        {
          duration: 300,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'none',
        }
      );
      flipAnimRef.current = anim;

      const handleSettled = () => {
        if (flipAnimRef.current === anim) {
          flipAnimRef.current = null;
        }
        const currentPanel = panelRef.current;
        if (currentPanel) {
          const settledRect = currentPanel.getBoundingClientRect();
          if (settledRect.width > 0 && settledRect.height > 0) {
            lastRectRef.current = settledRect;
          }
        }
      };

      anim.onfinish = handleSettled;
      anim.oncancel = handleSettled;
    }, [effectiveExpanded]);

    useEffect(() => {
      return () => {
        if (flipAnimRef.current) {
          flipAnimRef.current.cancel();
          flipAnimRef.current = null;
        }
      };
    }, []);

    return (
      <div
        ref={panelRef}
        role="region"
        aria-label="Bản nháp Writing Tools"
        className="absolute z-50 px-4 py-3.5 rounded-[22px] bg-white dark:bg-[#1c1c1e] shadow-[0_22px_54px_-12px_rgba(0,0,0,0.28)] dark:shadow-[0_26px_64px_-12px_rgba(0,0,0,0.78)] select-none flex flex-col gap-3 transition-[transform,opacity] duration-modal ease-spring transform-gpu apple-draft-card-enter"
        style={
          effectiveExpanded
            ? {
                top: '8px',
                bottom: '8px',
                left: '8px',
                right: '8px',
                maxWidth: 'none',
                maxHeight: 'none',
                height: 'auto',
              }
            : {
                bottom: '14px',
                left: '12px',
                right: '12px',
                maxWidth: '580px',
                margin: '0 auto',
                maxHeight: 'min(320px, calc(100% - 28px))',
                height: 'auto',
              }
        }
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-5 h-5 rounded-lg bg-[#0071e3] dark:bg-[#0a84ff] text-white flex items-center justify-center shrink-0">
              <SFWandAndSparkles size={11} aria-hidden="true" className="text-white" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white truncate">
              {aiDraft ? aiDraft.title || 'Bản nháp Writing Tools' : 'Writing Tools đang soạn thảo...'}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {aiDraft && (
              <button
                type="button"
                onClick={onToggleExpand}
                className="w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring cursor-pointer active:scale-95 transform-gpu"
                title={isDraftExpanded ? 'Thu nhỏ về dạng hộp nổi' : 'Phóng to toàn khung để kiểm tra văn bản dễ nhất'}
                aria-label={isDraftExpanded ? 'Thu nhỏ' : 'Phóng to'}
              >
                <span className="relative inline-flex w-3.5 h-3.5 items-center justify-center">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity] duration-200 ease-fluid transform-gpu',
                      isDraftExpanded ? 'scale-100 opacity-100' : 'scale-75 opacity-0 pointer-events-none'
                    )}
                  >
                    <SFArrowDownRightAndArrowUpLeft size={11.5} />
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity] duration-200 ease-fluid transform-gpu',
                      isDraftExpanded ? 'scale-75 opacity-0 pointer-events-none' : 'scale-100 opacity-100'
                    )}
                  >
                    <SFArrowUpLeftAndArrowDownRight size={11.5} />
                  </span>
                </span>
              </button>
            )}
            <CloseButton
              onClick={aiDraft ? onDiscard : onCancelLoading}
              size="sm"
              label="Đóng"
              title={aiDraft ? 'Hủy bản nháp' : 'Dừng xử lý'}
            />
          </div>
        </div>

        {/* Content Body */}
        {writingToolLoading && !aiDraft ? (
          <div className="flex flex-col gap-2.5 py-1.5 px-0.5" aria-busy="true" aria-label="Đang tạo nội dung">
            <div className="apple-wt-skeleton-bar h-3.5 w-[92%]" />
            <div className="apple-wt-skeleton-bar h-3.5 w-[78%]" />
            <div className="apple-wt-skeleton-bar h-3.5 w-[64%]" />
          </div>
        ) : (
          <div
            className="apple-wt-prose text-[14.5px] leading-[1.6] text-[#1d1d1f] dark:text-[#f5f5f7] select-text overflow-y-auto overscroll-contain apple-thin-scrollbar [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full px-0.5 pr-2 flex-1 min-h-0"
            dangerouslySetInnerHTML={{ __html: formattedDraftHtml }}
          />
        )}

        {/* Action buttons bar */}
        {aiDraft && (
          <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] shrink-0">
            <button
              type="button"
              onClick={onCopy}
              className="px-3 py-1.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.15] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-95 flex items-center gap-1.5"
              title="Sao chép kết quả"
            >
              <SFDocumentOnDocument size={12} />
              <span>{aiDraftCopied ? 'Đã chép' : 'Sao chép'}</span>
            </button>
            <button
              type="button"
              onClick={() => onApply('append')}
              className="px-3 py-1.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.15] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium transition-[transform,opacity,background-color,border-color,color] cursor-pointer active:scale-95 flex items-center gap-1.5"
              title="Chèn nguyên vẹn từng đoạn xuống dưới phần chọn"
            >
              <SFPlus size={11.5} />
              <span>Chèn dưới</span>
            </button>
            <button
              type="button"
              onClick={() => onApply('replace')}
              className="px-3.5 py-1.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12px] font-semibold flex items-center gap-1.5 transition-[transform,opacity,background-color,border-color,color] cursor-pointer shadow-xs active:scale-95"
              title="Thay thế đoạn văn bản đã chọn"
            >
              <SFCheckmark size={11.5} className="stroke-[3]" />
              <span>Thay thế</span>
            </button>
          </div>
        )}
      </div>
    );
  }
);
