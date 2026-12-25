import React from 'react';
import { SFMinus, SFPlus } from 'sf-symbols-lib';
import { cn } from '../../../lib/utils';

export interface ImageEditorZoomCapsuleProps {
  editorZoom: number;
  editorPan: { x: number; y: number };
  springIconBtnClass: string;
  onAdjustZoom: (delta: number) => void;
  onResetViewport: () => void;
}

export const ImageEditorZoomCapsule: React.FC<ImageEditorZoomCapsuleProps> = React.memo(
  ({ editorZoom, editorPan, springIconBtnClass, onAdjustZoom, onResetViewport }) => {
    const isModified = editorZoom !== 1 || editorPan.x !== 0 || editorPan.y !== 0;

    return (
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex items-center gap-0.5 h-[44px] px-1.5 rounded-full bg-[#1c1c1e] dark:bg-white/[0.10] border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.65),inset_0_1px_0.5px_rgba(255,255,255,0.28)] text-white font-sans select-none shrink-0"
      >
        <button
          type="button"
          onClick={() => onAdjustZoom(-0.25)}
          disabled={editorZoom <= 0.5}
          aria-label="Thu nhỏ ảnh"
          title="Thu nhỏ (Ctrl + cuộn xuống)"
          className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/12 disabled:opacity-30 disabled:pointer-events-none',
            springIconBtnClass
          )}
        >
          <SFMinus size={11.5} />
        </button>
        <button
          type="button"
          onClick={onResetViewport}
          title={isModified ? 'Nhấp để đặt lại 100% vừa khung' : 'Mức thu phóng hiện tại'}
          className={cn(
            'min-w-[52px] h-8 px-2 rounded-full text-[12px] font-sans font-semibold tracking-[-0.01em] tabular-nums transition-colors cursor-pointer',
            isModified
              ? 'text-[#5AC8FA] bg-[#0A84FF]/15 hover:bg-[#0A84FF]/25'
              : 'text-white/95 hover:bg-white/10'
          )}
        >
          {Math.round(editorZoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => onAdjustZoom(0.25)}
          disabled={editorZoom >= 4}
          aria-label="Phóng to ảnh"
          title="Phóng to (Ctrl + cuộn lên)"
          className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/12 disabled:opacity-30 disabled:pointer-events-none',
            springIconBtnClass
          )}
        >
          <SFPlus size={11.5} />
        </button>
        {editorZoom > 1 && (
          <>
            <span className="w-px h-4 bg-white/15 mx-1" />
            <span className="hidden sm:inline text-[11.5px] font-sans font-medium text-white/75 pr-2">
              Giữ Space để kéo
            </span>
          </>
        )}
      </div>
    );
  }
);
