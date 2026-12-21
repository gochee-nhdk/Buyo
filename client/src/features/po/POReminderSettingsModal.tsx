import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { SFBellBadgeFill, SFEnvelope } from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { motionTokens } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { usePOStore } from '@/stores/po-store';
import { reminderService } from '@/services/reminderService';

interface POReminderSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export const POReminderSettingsModal: React.FC<POReminderSettingsModalProps> = ({
  open,
  onClose,
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(open, motionTokens.duration.exit);
  const reminderSettings = usePOStore((s) => s.reminderSettings);
  const updateReminderSettings = usePOStore((s) => s.updateReminderSettings);

  const [emailInput, setEmailInput] = useState(
    reminderSettings.recipientEmail || reminderService.getPreferredEmail() || ''
  );
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });

  useEffect(() => {
    if (open) {
      setEmailInput(reminderSettings.recipientEmail || reminderService.getPreferredEmail() || '');
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifPerm(Notification.permission);
      }
    }
  }, [open, reminderSettings.recipientEmail]);

  useEffect(() => {
    if (!shouldRender) return;
    const release = acquireBodyScrollLock();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      release();
      window.removeEventListener('keydown', handleKey);
    };
  }, [shouldRender, onClose]);

  if (!shouldRender) return null;

  const handleRequestNotif = async () => {
    const granted = await reminderService.requestNotificationPermission();
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPerm(Notification.permission);
    }
    if (granted) {
      updateReminderSettings({ notifyDesktop: true });
      toast.success('Đã bật thông báo trình duyệt cho nhắc giao hàng PO');
    } else {
      toast.error('Trình duyệt đang chặn thông báo. Hãy cấp quyền trong thanh địa chỉ.');
    }
  };

  const handleSave = () => {
    updateReminderSettings({ recipientEmail: emailInput.trim() });
    toast.success('Đã lưu cài đặt nhắc giao hàng PO');
    onClose();
  };

  const ToggleRow: React.FC<{
    label: string;
    description: string;
    checked: boolean;
    onChange: (next: boolean) => void;
  }> = ({ label, description, checked, onChange }) => (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{label}</div>
        <div className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ease-spring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50',
          checked ? 'bg-[#34c759]' : 'bg-black/15 dark:bg-white/20'
        )}
      >
        <span
          className={cn(
            'inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ease-spring mt-0.5',
            checked ? 'translate-x-5.5' : 'translate-x-0.5'
          )}
        />
      </button>
    </div>
  );

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt nhắc giao hàng PO"
      className="fixed inset-0 z-shell-overlay flex items-center justify-center p-4"
    >
      <div
        onClick={onClose}
        className={cn(
          'fixed inset-0 bg-black/45 will-change-[opacity] [transform:translateZ(0)]',
          isExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter pointer-events-auto'
        )}
      />

      <div
        className={cn(
          'relative z-10 w-full max-w-[480px] rounded-3xl bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/12 shadow-2xl overflow-hidden will-change-[transform,opacity] [transform:translateZ(0)]',
          isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter pointer-events-auto'
        )}
      >
        <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-3 bg-[#f8f9fc] dark:bg-[#161618]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <SFBellBadgeFill size={16} />
            </div>
            <h2 className="text-[16px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Cài đặt nhắc giao hàng PO
            </h2>
          </div>
          <CloseButton onClick={onClose} size="sm" label="Đóng cài đặt nhắc" title="Đóng" />
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            <ToggleRow
              label="Bật tự động nhắc giao hàng"
              description="Quét định kỳ lịch giao hàng PO theo múi giờ Việt Nam"
              checked={reminderSettings.enabled}
              onChange={(v) => updateReminderSettings({ enabled: v })}
            />
            <ToggleRow
              label="Nhắc đúng ngày giao hàng (D-0)"
              description="Thông báo kiểm tra hàng về đúng ngày giao trên PO"
              checked={reminderSettings.notifyOnDeliveryDay}
              onChange={(v) => updateReminderSettings({ notifyOnDeliveryDay: v })}
            />
            <ToggleRow
              label="Nhắc trước 1 ngày (D-1 lúc 16:00)"
              description="Chuẩn bị lịch nhận hàng và đối chiếu với nhà cung cấp"
              checked={reminderSettings.notifyDMinus1}
              onChange={(v) => updateReminderSettings({ notifyDMinus1: v })}
            />
            <ToggleRow
              label="Tổng hợp đơn quá hạn mỗi sáng"
              description="Gom toàn bộ PO quá ngày giao chưa về thành 1 thông báo gọn"
              checked={reminderSettings.notifyOverdueDigest}
              onChange={(v) => updateReminderSettings({ notifyOverdueDigest: v })}
            />
          </div>

          {/* Notify Hour */}
          <div className="p-3.5 rounded-2xl bg-[#f8f9fc] dark:bg-[#252528] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <div>
              <label
                htmlFor="po-notify-hour"
                className="block text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]"
              >
                Giờ bắt đầu nhắc trong ngày
              </label>
              <span className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
                Áp dụng cho nhắc D-0 và tổng hợp quá hạn
              </span>
            </div>
            <select
              id="po-notify-hour"
              value={reminderSettings.notifyHour}
              onChange={(e) => updateReminderSettings({ notifyHour: Number(e.target.value) })}
              className="h-9 px-3 rounded-xl bg-white dark:bg-[#1c1c1e] border border-black/12 dark:border-white/15 text-[16px] sm:text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] outline-none focus:border-[#0071e3]"
            >
              {[6, 7, 8, 9, 10, 11, 13, 14, 15, 16].map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
          </div>

          {/* Desktop Notification Permission */}
          <div className="p-3.5 rounded-2xl bg-[#f8f9fc] dark:bg-[#252528] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Thông báo trình duyệt (Desktop)
              </div>
              <div className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
                {notifPerm === 'granted'
                  ? 'Đã cấp quyền hiển thị thông báo ngoài màn hình'
                  : notifPerm === 'denied'
                  ? 'Trình duyệt đang chặn thông báo'
                  : 'Cấp quyền để nhận nhắc ngay cả khi chuyển tab'}
              </div>
            </div>
            {notifPerm === 'granted' ? (
              <button
                type="button"
                role="switch"
                aria-checked={reminderSettings.notifyDesktop}
                onClick={() =>
                  updateReminderSettings({ notifyDesktop: !reminderSettings.notifyDesktop })
                }
                className={cn(
                  'relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ease-spring cursor-pointer',
                  reminderSettings.notifyDesktop ? 'bg-[#34c759]' : 'bg-black/15 dark:bg-white/20'
                )}
              >
                <span
                  className={cn(
                    'inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ease-spring mt-0.5',
                    reminderSettings.notifyDesktop ? 'translate-x-5.5' : 'translate-x-0.5'
                  )}
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRequestNotif}
                className="h-8 px-3 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12px] font-semibold shrink-0 cursor-pointer"
              >
                Cấp quyền
              </button>
            )}
          </div>

          {/* SMTP Email Toggle */}
          <div className="p-3.5 rounded-2xl bg-[#f8f9fc] dark:bg-[#252528] border border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <SFEnvelope size={14} className="text-[#0071e3] dark:text-[#4da6ff]" />
                <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Gửi email nhắc qua SMTP
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={reminderSettings.notifyEmail}
                onClick={() => updateReminderSettings({ notifyEmail: !reminderSettings.notifyEmail })}
                className={cn(
                  'relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ease-spring cursor-pointer',
                  reminderSettings.notifyEmail ? 'bg-[#34c759]' : 'bg-black/15 dark:bg-white/20'
                )}
              >
                <span
                  className={cn(
                    'inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ease-spring mt-0.5',
                    reminderSettings.notifyEmail ? 'translate-x-5.5' : 'translate-x-0.5'
                  )}
                />
              </button>
            </div>
            {reminderSettings.notifyEmail && (
              <div>
                <label
                  htmlFor="po-reminder-email"
                  className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1"
                >
                  Email nhận thông báo
                </label>
                <input
                  id="po-reminder-email"
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="buyer@company.vn"
                  className="w-full h-9 px-3 rounded-xl bg-white dark:bg-[#1c1c1e] border border-black/12 dark:border-white/15 text-[16px] sm:text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none focus:border-[#0071e3]"
                />
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/10 bg-[#f8f9fc] dark:bg-[#161618] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-full text-[13px] font-semibold text-[#555558] dark:text-[#a1a1a6] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="h-9 px-5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13px] font-semibold transition-colors cursor-pointer"
          >
            Lưu cài đặt
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
