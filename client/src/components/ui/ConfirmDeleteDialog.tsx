import React, { useState } from 'react';
import { SFArrowClockwise, SFExclamationmarkTriangleFill, SFInfoCircleFill, SFTrash } from 'sf-symbols-lib';
import { Button } from './button';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { zIndexTokens } from '@/lib/designTokens';

interface ConfirmDeleteDialogProps {
  isOpen: boolean;
  onClose?: () => void;
  onCancel?: () => void;
  onConfirm: () => Promise<void> | void;
  title?: string;
  description?: string;
  message?: string;
  itemLabel?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'restore' | 'primary';
  isLoading?: boolean;
}

export const ConfirmDeleteDialog: React.FC<ConfirmDeleteDialogProps> = ({
  isOpen,
  onClose,
  onCancel,
  onConfirm,
  title = 'Xóa mục này?',
  description,
  message,
  itemLabel,
  confirmText,
  cancelText = 'Hủy bỏ',
  variant = 'danger',
  isLoading = false,
}) => {
  const [internalLoading, setInternalLoading] = useState(false);
  const loading = isLoading || internalLoading;

  const handleClose = () => {
    if (loading) return;
    if (onClose) onClose();
    if (onCancel) onCancel();
  };

  const handleConfirm = async () => {
    try {
      setInternalLoading(true);
      await onConfirm();
      if (onClose) onClose();
      if (onCancel) onCancel();
    } catch (err) {
      console.error(err);
    } finally {
      setInternalLoading(false);
    }
  };

  const resolvedDesc = message || description || 'Hành động này không thể hoàn tác. Dữ liệu sẽ bị xóa khỏi bộ nhớ workspace.';
  const resolvedConfirmText =
    confirmText ??
    (variant === 'restore'
      ? 'Xác nhận khôi phục'
      : variant === 'primary'
        ? 'Xác nhận'
        : 'Xác nhận xóa');

  const iconToneClass =
    variant === 'restore' || variant === 'primary'
      ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/18 text-[#0071e3] dark:text-[#409cff]'
      : variant === 'warning'
        ? 'bg-amber-500/12 dark:bg-amber-500/18 text-amber-700 dark:text-amber-400'
        : 'bg-rose-500/12 dark:bg-rose-500/18 text-rose-700 dark:text-rose-400';

  const headerIcon =
    variant === 'restore' ? (
      <SFArrowClockwise size={20} />
    ) : variant === 'primary' ? (
      <SFInfoCircleFill size={20} />
    ) : (
      <SFExclamationmarkTriangleFill size={20} />
    );

  const confirmButtonVariant =
    variant === 'restore' || variant === 'primary'
      ? 'primary'
      : variant === 'warning'
        ? 'glassProminent'
        : 'danger';

  const confirmButtonIcon =
    variant === 'restore' ? (
      <SFArrowClockwise size={14} />
    ) : variant === 'danger' ? (
      <SFTrash size={14} />
    ) : undefined;

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={handleClose}
      closeOnEsc={!loading}
      closeOnBackdropClick={!loading}
      zIndex={zIndexTokens.dialog}
      title={title}
      overlayClassName="p-3 sm:p-4"
      contentClassName="relative bg-[var(--fm-surface-modal)] rounded-modal max-w-md w-full p-5 sm:p-6 shadow-fm-modal border border-black/10 dark:border-white/15"
    >
      <CloseButton
        onClick={handleClose}
        size="sm"
        className="absolute top-4 right-4"
      />

      <div className="flex items-start gap-4">
        <div
          aria-hidden="true"
          className={`w-10 h-10 ${iconToneClass} rounded-card flex items-center justify-center shrink-0`}
        >
          {headerIcon}
        </div>

        <div className="flex-1 min-w-0 pr-6">
          <h2 className="text-[17px] font-bold text-fm-textPrimary tracking-tight">
            {title}
          </h2>
          {itemLabel && (
            <p className="mt-1.5 text-[12.5px] font-medium text-fm-textPrimary truncate bg-black/[0.04] dark:bg-white/[0.08] px-3 py-1 rounded-pill">
              {itemLabel}
            </p>
          )}
          <p className="mt-2 text-[13px] text-fm-textSecondary leading-relaxed">
            {resolvedDesc}
          </p>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-end gap-2.5">
        <Button
          type="button"
          variant="glass"
          size="sm"
          onClick={handleClose}
          disabled={loading}
        >
          {cancelText}
        </Button>
        <Button
          type="button"
          variant={confirmButtonVariant}
          size="sm"
          onClick={handleConfirm}
          loading={loading}
          icon={confirmButtonIcon}
        >
          {resolvedConfirmText}
        </Button>
      </div>
    </AppleLiquidDialog>
  );
};

