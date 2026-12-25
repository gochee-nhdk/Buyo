import React, { useEffect, useState } from 'react';
import { SFLock, SFLockOpen } from 'sf-symbols-lib';
import toast from 'react-hot-toast';
import { cn } from '@/lib/utils';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { playAppleChime } from '@/services/reminderService';
import type { QuickNoteItem } from '@/types/workspace';

export interface QuickNotePinModalsProps {
  activeNote: QuickNoteItem | null;
  unlockedNoteIds: string[];
  showLockConfigModal: boolean;
  showLockRemoveModal: boolean;
  onCloseLockConfig: () => void;
  onOpenLockRemove: () => void;
  onCloseLockRemove: () => void;
  onVerifyPin: (pin: string, storedHash?: string) => Promise<{ valid: boolean; needsUpgrade: boolean }>;
  onHashPin: (pin: string) => Promise<string>;
  onSaveLockPassword: (newPin: string, confirmPin: string) => void;
  onUpgradePasswordHash: (upgradedHash: string) => void;
  onRemoveLockSuccess: (noteId: string) => void;
}

export const QuickNotePinModals: React.FC<QuickNotePinModalsProps> = React.memo(
  ({
    activeNote,
    unlockedNoteIds,
    showLockConfigModal,
    showLockRemoveModal,
    onCloseLockConfig,
    onOpenLockRemove,
    onCloseLockRemove,
    onVerifyPin,
    onHashPin,
    onSaveLockPassword,
    onUpgradePasswordHash,
    onRemoveLockSuccess,
  }) => {
    const [lockCurrentPassword, setLockCurrentPassword] = useState('');
    const [lockNewPassword, setLockNewPassword] = useState('');
    const [lockConfirmPassword, setLockConfirmPassword] = useState('');
    const [lockConfigMismatch, setLockConfigMismatch] = useState(false);

    const [lockRemoveInput, setLockRemoveInput] = useState('');
    const [lockRemoveMismatch, setLockRemoveMismatch] = useState(false);

    useEffect(() => {
      if (!showLockConfigModal) {
        setLockCurrentPassword('');
        setLockNewPassword('');
        setLockConfirmPassword('');
        setLockConfigMismatch(false);
      }
    }, [showLockConfigModal]);

    useEffect(() => {
      if (!showLockRemoveModal) {
        setLockRemoveInput('');
        setLockRemoveMismatch(false);
      }
    }, [showLockRemoveModal]);

    const resetConfigState = () => {
      setLockCurrentPassword('');
      setLockNewPassword('');
      setLockConfirmPassword('');
      setLockConfigMismatch(false);
      onCloseLockConfig();
    };

    const resetRemoveState = () => {
      setLockRemoveInput('');
      setLockRemoveMismatch(false);
      onCloseLockRemove();
    };

    return (
      <>
        <AppleLiquidDialog
          isOpen={Boolean(
            showLockConfigModal &&
              activeNote &&
              (!activeNote.isLocked || unlockedNoteIds.includes(activeNote.id))
          )}
          onClose={resetConfigState}
          zIndex={10015}
          title="Cài đặt mã PIN"
          overlayClassName="p-4"
          contentClassName={cn(
            'w-full max-w-[340px] bg-white dark:bg-[#1c1c1e] rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default',
            lockConfigMismatch && 'apple-shake'
          )}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
              input?.focus();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0a84ff]/18 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center mx-auto mb-2">
                <SFLock size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                {activeNote?.isLocked ? 'Đổi mã PIN bảo vệ' : 'Cài mã PIN bảo vệ'}
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {activeNote?.isLocked && lockCurrentPassword.length < 6
                  ? lockConfigMismatch
                    ? 'Mã PIN hiện tại không đúng! Vui lòng thử lại'
                    : 'Nhập mã PIN 6 số hiện tại để xác thực'
                  : lockNewPassword.length < 6
                    ? 'Nhập mã PIN 6 số mới'
                    : lockConfigMismatch
                      ? 'Mã xác nhận không khớp! Vui lòng nhập lại'
                      : 'Nhập lại mã PIN mới để xác nhận'}
              </p>
            </div>

            <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
              {Array.from({ length: 6 }).map((_, i) => {
                const isVerifyingOld = Boolean(activeNote?.isLocked && lockCurrentPassword.length < 6);
                const isConfirming = !isVerifyingOld && lockNewPassword.length === 6;
                const currentPin = isVerifyingOld
                  ? lockCurrentPassword
                  : isConfirming
                    ? lockConfirmPassword
                    : lockNewPassword;
                const isFilled = i < currentPin.length;
                return (
                  <div
                    key={i}
                    className={cn(
                      'w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-150',
                      lockConfigMismatch
                        ? 'bg-rose-500 shadow-xs scale-110'
                        : isFilled
                          ? 'bg-[#0071e3] dark:bg-[#2997ff] shadow-xs scale-110'
                          : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                    )}
                  />
                );
              })}

              <input
                id="apple-pin-config-input"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoFocus
                value={
                  activeNote?.isLocked && lockCurrentPassword.length < 6
                    ? lockCurrentPassword
                    : lockNewPassword.length < 6
                      ? lockNewPassword
                      : lockConfirmPassword
                }
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    resetConfigState();
                    return;
                  }
                  if (e.key === 'Backspace') {
                    const isStep1 = Boolean(activeNote?.isLocked && lockCurrentPassword.length < 6);
                    const isStep2 = !isStep1 && lockNewPassword.length < 6;
                    if (!isStep1 && !isStep2 && lockConfirmPassword.length === 0 && lockNewPassword.length > 0) {
                      e.preventDefault();
                      setLockNewPassword((prev) => prev.slice(0, -1));
                      setLockConfigMismatch(false);
                    } else if (
                      isStep2 &&
                      lockNewPassword.length === 0 &&
                      activeNote?.isLocked &&
                      lockCurrentPassword.length > 0
                    ) {
                      e.preventDefault();
                      setLockCurrentPassword((prev) => prev.slice(0, -1));
                      setLockConfigMismatch(false);
                    }
                  }
                }}
                onChange={async (e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setLockConfigMismatch(false);

                  if (activeNote?.isLocked && lockCurrentPassword.length < 6) {
                    setLockCurrentPassword(digits);
                    if (digits.length === 6) {
                      const { valid, needsUpgrade } = await onVerifyPin(digits, activeNote.password);
                      if (valid) {
                        if (needsUpgrade) {
                          const upgradedHash = await onHashPin(digits);
                          onUpgradePasswordHash(upgradedHash);
                        }
                        playAppleChime();
                        setLockConfigMismatch(false);
                      } else {
                        setLockConfigMismatch(true);
                        toast.error('Mã PIN hiện tại không chính xác!', { id: 'note-old-pin-err' });
                        setTimeout(() => {
                          setLockCurrentPassword('');
                          setLockConfigMismatch(false);
                          const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
                          input?.focus();
                        }, 600);
                      }
                    }
                    return;
                  }

                  if (lockNewPassword.length < 6) {
                    setLockNewPassword(digits);
                    return;
                  }

                  setLockConfirmPassword(digits);
                  if (digits.length === 6) {
                    if (digits === lockNewPassword) {
                      onSaveLockPassword(lockNewPassword, digits);
                    } else {
                      setLockConfigMismatch(true);
                      toast.error('Mã xác nhận không khớp! Đang làm mới...', { id: 'note-lock-err' });
                      setTimeout(() => {
                        setLockConfirmPassword('');
                        setLockConfigMismatch(false);
                        const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
                        input?.focus();
                      }, 500);
                    }
                  }
                }}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </div>

            <div className="flex items-center justify-center">
              <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#86868b] dark:text-[#a1a1a6]">
                {activeNote?.isLocked
                  ? lockCurrentPassword.length < 6
                    ? 'Bước 1/3: Xác thực PIN cũ'
                    : lockNewPassword.length < 6
                      ? 'Bước 2/3: Đặt PIN mới'
                      : 'Bước 3/3: Xác nhận lại PIN mới'
                  : lockNewPassword.length < 6
                    ? 'Bước 1/2: Đặt PIN mới'
                    : 'Bước 2/2: Xác nhận lại PIN'}
              </span>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-black/[0.06] dark:border-white/10">
              {activeNote?.isLocked ? (
                <button
                  type="button"
                  onClick={() => {
                    resetConfigState();
                    setLockRemoveInput('');
                    setLockRemoveMismatch(false);
                    onOpenLockRemove();
                  }}
                  className="text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Gỡ khóa bảo vệ
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetConfigState}
                  className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
                >
                  Hủy
                </button>
              </div>
            </div>
          </div>
        </AppleLiquidDialog>

        <AppleLiquidDialog
          isOpen={Boolean(showLockRemoveModal && activeNote && activeNote.isLocked)}
          onClose={resetRemoveState}
          zIndex={10025}
          title="Gỡ bỏ mật khẩu ghi chú"
          overlayClassName="p-4"
          contentClassName={cn(
            'w-full max-w-[340px] bg-white dark:bg-[#1c1c1e] rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-4 relative cursor-default',
            lockRemoveMismatch && 'apple-shake'
          )}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              const input = document.getElementById('apple-note-pin-remove-input') as HTMLInputElement | null;
              input?.focus();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/12 dark:bg-rose-500/18 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto mb-2">
                <SFLockOpen size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                Xác nhận gỡ mã PIN
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {lockRemoveMismatch
                  ? 'Mã PIN hiện tại không đúng! Vui lòng thử lại'
                  : 'Nhập mã PIN 6 số hiện tại để gỡ bỏ bảo vệ'}
              </p>
            </div>

            <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
              {Array.from({ length: 6 }).map((_, i) => {
                const isFilled = i < lockRemoveInput.length;
                return (
                  <div
                    key={i}
                    className={cn(
                      'w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-150',
                      lockRemoveMismatch
                        ? 'bg-rose-500 shadow-xs scale-110'
                        : isFilled
                          ? 'bg-[#0071e3] dark:bg-[#2997ff] shadow-xs scale-110'
                          : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                    )}
                  />
                );
              })}

              <input
                id="apple-note-pin-remove-input"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoFocus
                value={lockRemoveInput}
                onKeyDown={async (e) => {
                  if (['Backspace', 'Tab', 'Escape'].includes(e.key)) {
                    if (e.key === 'Escape') {
                      resetRemoveState();
                    }
                    if (e.key === 'Backspace') {
                      e.preventDefault();
                      setLockRemoveInput((prev) => prev.slice(0, -1));
                      setLockRemoveMismatch(false);
                    }
                    return;
                  }
                  if (!/^[0-9]$/.test(e.key)) {
                    e.preventDefault();
                    return;
                  }
                  e.preventDefault();
                  const digit = e.key;
                  if (lockRemoveInput.length < 6) {
                    const nextVal = lockRemoveInput + digit;
                    setLockRemoveInput(nextVal);
                    if (nextVal.length === 6) {
                      const { valid } = await onVerifyPin(nextVal, activeNote?.password);
                      if (valid && activeNote) {
                        onRemoveLockSuccess(activeNote.id);
                        resetRemoveState();
                        playAppleChime();
                        toast.success('Đã gỡ bỏ mật khẩu ghi chú thành công!', { id: 'note-lock-removed' });
                      } else {
                        setLockRemoveMismatch(true);
                        toast.error('Mã PIN không chính xác! Đang làm mới...', { id: 'note-pin-remove-err' });
                        setTimeout(() => {
                          setLockRemoveInput('');
                          setLockRemoveMismatch(false);
                          const input = document.getElementById('apple-note-pin-remove-input') as HTMLInputElement | null;
                          input?.focus();
                        }, 600);
                      }
                    }
                  }
                }}
                onChange={() => {}}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
              <button
                type="button"
                onClick={resetRemoveState}
                className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>
      </>
    );
  }
);
