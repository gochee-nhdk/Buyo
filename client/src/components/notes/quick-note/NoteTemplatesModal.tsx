import React, { useRef } from 'react';
import { SFCheckmarkSquare, SFSquareAndPencil } from '@/components/ui/AppleIcon';
import { SFListBulletClipboard } from 'sf-symbols-lib';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { CloseButton } from '@/components/ui/close-button';
import { motionTokens, useAppleTabSpring } from '@/lib/motion';

export interface NoteTemplateDraft {
  id?: string;
  name: string;
  subtitle: string;
  noteType: 'note' | 'checklist';
  title: string;
  bodyText: string;
}

interface NoteTemplatesModalProps {
  isOpen: boolean;
  onClose: () => void;
  draft: NoteTemplateDraft;
  onChangeDraft: React.Dispatch<React.SetStateAction<NoteTemplateDraft>>;
  onSave: () => void;
}

const TemplateTypeSwitcher: React.FC<{
  value: 'note' | 'checklist';
  onChange: (value: 'note' | 'checklist') => void;
}> = React.memo(({ value, onChange }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(trackRef, pillRef, value, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label="Chọn loại mẫu"
      className="liquid-glass-segmented-track touch-manipulation relative grid grid-cols-2 p-1 rounded-full select-none"
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-1 left-0 rounded-full z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring before:content-[''] before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/85 before:to-transparent before:opacity-80 dark:before:via-white/35"
      />
      {(['note', 'checklist'] as const).map((typeOpt) => {
        const active = value === typeOpt;
        return (
          <button
            key={typeOpt}
            role="tab"
            aria-selected={active}
            data-tab-id={typeOpt}
            type="button"
            onClick={() => onChange(typeOpt)}
            className={`group touch-manipulation transform-gpu relative z-10 h-8 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] tracking-[-0.01em] active:scale-[0.98] active:duration-press transition-[color,background-color,transform] duration-hover ease-spring cursor-pointer ${
              active
                ? 'text-[#0071e3] dark:text-[#4da6ff] font-semibold'
                : 'text-[#6e6e73] dark:text-[#a1a1a6] font-medium hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
            }`}
          >
            <span className="shrink-0 transition-transform duration-hover ease-spring group-hover:scale-[1.06] group-active:scale-95">
              {typeOpt === 'note' ? <SFSquareAndPencil size={13} /> : <SFCheckmarkSquare size={13} />}
            </span>
            <span>{typeOpt === 'note' ? 'Ghi chú' : 'To-do'}</span>
          </button>
        );
      })}
    </div>
  );
});

export const NoteTemplatesModal: React.FC<NoteTemplatesModalProps> = React.memo(
  ({ isOpen, onClose, draft, onChangeDraft, onSave }) => {
    return (
      <AppleLiquidDialog
        isOpen={isOpen}
        onClose={onClose}
        zIndex={10008}
        title={draft.id ? 'Chỉnh sửa mẫu' : 'Lưu mẫu tùy chỉnh'}
        overlayClassName="p-4"
        contentClassName="w-full max-w-[448px] flex flex-col bg-white dark:bg-[#1c1c1e] rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.1)] overflow-hidden text-left"
      >
        <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-3 bg-black/[0.01] dark:bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[12px] bg-[#0071e3]/12 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/15 shrink-0">
              <SFListBulletClipboard size={16} />
            </div>
            <div className="min-w-0">
              <h4 className="font-semibold text-[15px] tracking-[-0.015em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                {draft.id ? 'Chỉnh sửa mẫu' : 'Lưu mẫu tùy chỉnh'}
              </h4>
              <p className="text-[12px] tracking-[-0.005em] text-[#6e6e73] dark:text-[#a1a1a6] truncate mt-0.5">
                Dùng lại nhanh cho các công việc lặp lại
              </p>
            </div>
          </div>
          <CloseButton onClick={onClose} size="sm" />
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Apple Sliding Pill Segmented Control */}
          <div className="space-y-1.5">
            <label className="block text-[12px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
              Loại mẫu
            </label>
            <TemplateTypeSwitcher
              value={draft.noteType}
              onChange={(noteType) => onChangeDraft((prev) => ({ ...prev, noteType }))}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-[12px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                Tên mẫu
              </label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => onChangeDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="VD: Báo cáo tồn đầu tuần"
                className="w-full h-9.5 px-3 rounded-[11px] bg-white/85 dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/12 text-[13px] tracking-[-0.01em] text-[#1d1d1f] dark:text-white placeholder:text-[#8e8e93] shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0071e3]/20 focus:border-[#0071e3] transition-[border-color] duration-150"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[12px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                Mô tả ngắn
              </label>
              <input
                type="text"
                value={draft.subtitle}
                onChange={(e) => onChangeDraft((prev) => ({ ...prev, subtitle: e.target.value }))}
                placeholder="Hiển thị trong menu Mẫu"
                className="w-full h-9.5 px-3 rounded-[11px] bg-white/85 dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/12 text-[13px] tracking-[-0.01em] text-[#1d1d1f] dark:text-white placeholder:text-[#8e8e93] shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0071e3]/20 focus:border-[#0071e3] transition-[border-color] duration-150"
              />
            </div>
          </div>

          <div key={draft.noteType} className="space-y-1.5 animate-in fade-in duration-200">
            <label className="block text-[12px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
              {draft.noteType === 'checklist'
                ? 'Danh sách đầu việc (mỗi dòng 1 việc)'
                : 'Nội dung mẫu'}
            </label>
            <textarea
              rows={5}
              value={draft.bodyText}
              onChange={(e) => onChangeDraft((prev) => ({ ...prev, bodyText: e.target.value }))}
              placeholder={
                draft.noteType === 'checklist'
                  ? 'Kiểm tra tồn kho 7 ngày\nGửi PO cho NCC trước 11h\nXác nhận lịch giao với cửa hàng'
                  : 'Nhà cung cấp:\nMã SP / Tên SP:\nGhi chú xử lý:'
              }
              className="w-full p-3 rounded-[14px] bg-white/85 dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/12 text-[13px] leading-relaxed tracking-[-0.01em] text-[#1d1d1f] dark:text-white placeholder:text-[#8e8e93] shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0071e3]/20 focus:border-[#0071e3] transition-[border-color] duration-150 resize-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-end gap-2 bg-black/[0.01] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={onSave}
            className="px-4.5 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-xs transition-[transform,background-color] duration-150 cursor-pointer active:scale-95"
          >
            Lưu mẫu
          </button>
        </div>
      </AppleLiquidDialog>
    );
  }
);
