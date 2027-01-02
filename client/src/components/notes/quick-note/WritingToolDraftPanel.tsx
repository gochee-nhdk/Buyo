import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/lib/motion';
import { readInterruptedFlipRect, type FlipGeometry } from '@/lib/interruptibleFlip';
import {
  SFWandAndSparkles,
  SFArrowDownRightAndArrowUpLeft,
  SFArrowUpLeftAndArrowDownRight,
  SFDocumentOnDocument,
  SFPlus,
  SFCheckmark,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { formatWritingToolResultHtml } from './noteHelpers';

export interface WritingToolDraftData {
  title: string;
  result: string;
  usedGemini?: boolean;
  needsApiKey?: boolean;
  dictionaryOnly?: boolean;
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
    const reducedMotion = useReducedMotion();
    const panelRef = useRef<HTMLDivElement | null>(null);
    const lastRectRef = useRef<DOMRect | null>(null);
    const prevExpandedRef = useRef(effectiveExpanded);
    const flipAnimRef = useRef<Animation | null>(null);
    const flipGeometryRef = useRef<FlipGeometry | null>(null);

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
      if (reducedMotion) {
        prevExpandedRef.current = effectiveExpanded;
        flipAnimRef.current?.cancel();
        flipAnimRef.current = null;
        flipGeometryRef.current = null;
        const panel = panelRef.current;
        if (panel) lastRectRef.current = panel.getBoundingClientRect();
        return;
      }
      if (prevExpandedRef.current === effectiveExpanded) return;
      prevExpandedRef.current = effectiveExpanded;

      const panel = panelRef.current;
      if (!panel) return;

      let prevRect = lastRectRef.current;
      if (flipAnimRef.current) {
        if (flipGeometryRef.current) {
          prevRect = readInterruptedFlipRect(flipAnimRef.current, flipGeometryRef.current);
        }
        flipAnimRef.current.cancel();
        flipAnimRef.current = null;
        flipGeometryRef.current = null;
      }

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
      flipGeometryRef.current = { from: prevRect, to: nextRect };

      const handleSettled = () => {
        if (flipAnimRef.current !== anim) return;
        flipAnimRef.current = null;
        flipGeometryRef.current = null;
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
    }, [effectiveExpanded, reducedMotion]);

    useEffect(() => {
      return () => {
        if (flipAnimRef.current) {
          flipAnimRef.current.cancel();
          flipAnimRef.current = null;
        }
        flipGeometryRef.current = null;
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
                className="w-11 h-11 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-fm-textTertiary hover:text-fm-textPrimary hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,color] duration-hover ease-spring cursor-pointer active:scale-95 transform-gpu"
                title={isDraftExpanded ? 'Thu nhỏ về dạng hộp nổi' : 'Phóng to toàn khung để kiểm tra văn bản dễ nhất'}
                aria-label={isDraftExpanded ? 'Thu nhỏ' : 'Phóng to'}
              >
                <span className="relative inline-flex w-3.5 h-3.5 items-center justify-center">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity] duration-popover ease-fluid transform-gpu',
                      isDraftExpanded ? 'scale-100 opacity-100' : 'scale-75 opacity-0 pointer-events-none'
                    )}
                  >
                    <SFArrowDownRightAndArrowUpLeft size={11.5} />
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity] duration-popover ease-fluid transform-gpu',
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

        {aiDraft?.usedGemini === false && (
          <p role="status" className="shrink-0 text-[12px] text-amber-800 dark:text-amber-300">
            {aiDraft.dictionaryOnly
              ? 'Tra từ điển ngoại tuyến, không phải bản dịch hoàn chỉnh. Cần API AI để dịch toàn bộ văn bản.'
              : aiDraft.needsApiKey
                ? 'Chế độ ngoại tuyến giới hạn. Vui lòng kiểm tra kết quả trước khi sử dụng.'
                : 'AI không khả dụng; đang sử dụng xử lý văn bản ngoại tuyến giới hạn.'}
          </p>
        )}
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
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onCopy}
              icon={<SFDocumentOnDocument size={12} />}
              className="h-9 sm:h-8 px-3 rounded-full text-[12px]"
              title="Sao chép kết quả"
            >
              {aiDraftCopied ? 'Đã chép' : 'Sao chép'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={aiDraft.dictionaryOnly}
              onClick={() => onApply('append')}
              icon={<SFPlus size={11.5} />}
              className="h-9 sm:h-8 px-3 rounded-full text-[12px]"
              title="Chèn nguyên vẹn từng đoạn xuống dưới phần chọn"
            >
              Chèn dưới
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={aiDraft.dictionaryOnly}
              onClick={() => onApply('replace')}
              icon={<SFCheckmark size={11.5} className="stroke-[3]" />}
              className="h-9 sm:h-8 px-3.5 rounded-full text-[12px]"
              title="Thay thế đoạn văn bản đã chọn"
            >
              Thay thế
            </Button>
          </div>
        )}
      </div>
    );
  }
);
