import React, { useEffect, useState } from 'react';
import { SFCheckmark, SFFolderFill, SFPin, SFPinFill } from '@/components/ui/AppleIcon';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { Input } from '@/components/ui/input';
import { zIndexTokens } from '@/lib/designTokens';
import { cn } from '@/lib/utils';
import { PO_FOLDER_COLORS, type POProjectFolder } from '@/types/po';

export interface POFolderFormPayload {
  name: string;
  color: string;
  description?: string;
  pinned?: boolean;
}

interface POFolderModalProps {
  isOpen: boolean;
  editingFolder: POProjectFolder | null;
  onClose: () => void;
  onSubmit: (payload: POFolderFormPayload) => Promise<void> | void;
}

export const POFolderModal: React.FC<POFolderModalProps> = ({
  isOpen,
  editingFolder,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(PO_FOLDER_COLORS[0]);
  const [description, setDescription] = useState('');
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingFolder) {
      setName(editingFolder.name);
      setColor(editingFolder.color || PO_FOLDER_COLORS[0]);
      setDescription(editingFolder.description || '');
      setPinned(Boolean(editingFolder.pinned));
    } else {
      setName('');
      setColor(PO_FOLDER_COLORS[0]);
      setDescription('');
      setPinned(false);
    }
  }, [isOpen, editingFolder]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onSubmit({
        name: trimmed,
        color,
        description: description.trim() || undefined,
        pinned,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={() => {
        if (!saving) onClose();
      }}
      closeOnEsc={!saving}
      closeOnBackdropClick={!saving}
      zIndex={zIndexTokens.modalNested}
      title={editingFolder ? 'Chỉnh sửa thư mục dự án' : 'Tạo thư mục dự án PO'}
      overlayClassName="p-3 sm:p-5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:pb-5"
      contentClassName="relative bg-white dark:bg-[#1c1c1e] rounded-[24px] max-w-[460px] w-full shadow-fm-modal border border-black/[0.08] dark:border-white/[0.12] flex flex-col max-h-[90dvh] overflow-hidden"
    >
      {/* Clean Hairline Header */}
      <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-10 h-10 rounded-[13px] flex items-center justify-center shrink-0 transition-colors duration-micro"
            style={{ backgroundColor: `${color}1f`, color }}
          >
            <SFFolderFill size={19} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.02em] leading-snug">
              {editingFolder ? 'Chỉnh sửa thư mục dự án' : 'Tạo thư mục dự án PO'}
            </h2>
            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#98989f] truncate">
              Nhóm đơn PO theo chiến dịch, mùa vụ hoặc cửa hàng
            </p>
          </div>
        </div>
        <CloseButton onClick={onClose} size="md" label="Đóng hộp thoại thư mục" />
      </div>

      {/* Single Solid-Surface Form Body */}
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
        <div className="px-5 py-4 overflow-y-auto space-y-4">
          <div>
            <label
              htmlFor="po-folder-name"
              className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5"
            >
              Tên thư mục <span className="text-[#ff3b30] dark:text-[#ff453a] font-bold">*</span>
            </label>
            <Input
              id="po-folder-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: HAMPER 2027, Khai trương Q7, Nhập khẩu..."
              maxLength={60}
              required
              autoFocus
              className="py-2 px-3 h-10 sm:h-9 text-[16px] sm:text-[13.5px] font-medium"
            />
          </div>

          <div>
            <span className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
              Màu nhận diện
            </span>
            <div className="flex flex-wrap items-center gap-2.5 p-1.5 -mx-1.5">
              {PO_FOLDER_COLORS.map((hex) => {
                const selected = color.toLowerCase() === hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColor(hex)}
                    title={`Màu ${hex}`}
                    aria-label={`Chọn màu ${hex}`}
                    aria-pressed={selected}
                    className={cn(
                      'w-8 h-8 rounded-full flex items-center justify-center transition-transform duration-micro ease-spring active:scale-90 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1c1c1e]',
                      selected
                        ? 'scale-105 ring-2 ring-offset-2 ring-[#0071e3] dark:ring-[#2997ff] ring-offset-white dark:ring-offset-[#1c1c1e]'
                        : 'hover:scale-105'
                    )}
                    style={{ backgroundColor: hex }}
                  >
                    {selected && <SFCheckmark size={13} className="text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="po-folder-desc"
              className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5"
            >
              Mô tả ngắn
            </label>
            <Input
              id="po-folder-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú phạm vi hoặc mục tiêu đơn hàng..."
              maxLength={140}
              className="py-2 px-3 h-10 sm:h-9 text-[16px] sm:text-[13.5px]"
            />
          </div>

          <div className="pt-1 flex items-center justify-between gap-3 rounded-[14px] bg-[#f5f5f7] dark:bg-[#242426] px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">
              {pinned ? (
                <SFPinFill size={13} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
              ) : (
                <SFPin size={13} className="text-[#86868b] shrink-0" />
              )}
              <span>Ghim lên đầu danh sách thư mục</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={pinned}
              aria-label="Ghim lên đầu danh sách thư mục"
              onClick={() => setPinned((prev) => !prev)}
              className={cn(
                'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-micro ease-smooth cursor-pointer',
                pinned ? 'bg-[#0071e3] dark:bg-[#0a84ff]' : 'bg-black/[0.14] dark:bg-white/[0.18]'
              )}
            >
              <span
                className={cn(
                  'inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform duration-micro ease-spring',
                  pinned ? 'translate-x-[22px]' : 'translate-x-[2px]'
                )}
              />
            </button>
          </div>
        </div>

        {/* Sticky Hairline Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] shrink-0">
          <Button
            type="button"
            variant="liquiGlass"
            size="sm"
            disabled={saving}
            onClick={onClose}
            className="h-9 px-4 rounded-full text-[13px] font-medium"
          >
            Huỷ
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!name.trim() || saving}
            className="h-9 px-5 rounded-full text-[13px] font-semibold"
          >
            {editingFolder ? 'Lưu thay đổi' : 'Tạo thư mục'}
          </Button>
        </div>
      </form>
    </AppleLiquidDialog>
  );
};
