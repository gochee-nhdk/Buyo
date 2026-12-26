import React, { useEffect, useId, useState } from 'react';
import toast from 'react-hot-toast';
import { SFBellBadgeFill, SFEnvelope } from '@/components/ui/AppleIcon';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleListbox, type AppleListboxOption } from '@/components/ui/AppleListbox';
import { CloseButton } from '@/components/ui/close-button';
import { usePOStore } from '@/stores/po-store';
import { reminderService } from '@/services/reminderService';

interface POReminderSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const NOTIFY_TIME_OPTIONS: AppleListboxOption[] = Array.from({ length: 24 * 12 }, (_, idx) => {
  const h = Math.floor(idx / 12);
  const m = (idx % 12) * 5;
  const label = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { value: label, label };
});

interface ToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ label, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-3">
    <div className="min-w-0">
      <div className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{label}</div>
      <div className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5 leading-snug">
        {description}
      </div>
    </div>
    <AppleSwitch
      checked={checked}
      onChange={onChange}
      label={<span className="sr-only">{label}</span>}
      className="gap-0 shrink-0"
    />
  </div>
);

export const POReminderSettingsModal: React.FC<POReminderSettingsModalProps> = ({
  open,
  onClose,
}) => {
  const titleId = useId();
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

  return (
    <AppleLiquidDialog
      isOpen={open}
      onClose={onClose}
      ariaLabelledBy={titleId}
      backdropClassName="bg-[var(--fm-scrim)]"
      containerClassName="w-full max-w-[480px] rounded-[24px] bg-[var(--fm-canvas)] shadow-fm-modal overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 bg-[var(--fm-surface-modal)]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <SFBellBadgeFill size={16} aria-hidden="true" />
          </div>
          <h2 id={titleId} className="text-[16px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[#f5f5f7]">
            Cài đặt nhắc giao hàng PO
          </h2>
        </div>
        <CloseButton onClick={onClose} size="sm" label="Đóng cài đặt nhắc" title="Đóng" />
      </div>

      <div className="p-4 sm:p-5 space-y-4 max-h-[75dvh] overflow-y-auto apple-thin-scrollbar">
        {/* Group 1: Delivery Reminder Schedule (Apple 2027 Inset Grouped Solid-Surface) */}
        <div className="space-y-1.5">
          <div className="px-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#6e6e73] dark:text-[#98989f]">
            Lịch nhắc giao hàng
          </div>
          <div className="rounded-[16px] bg-[var(--fm-surface-card)] px-4 divide-y divide-black/[0.055] dark:divide-white/[0.07] shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-none">
            <ToggleRow
              label="Bật tự động nhắc giao hàng"
              description="Quét định kỳ lịch giao hàng PO theo múi giờ Việt Nam"
              checked={reminderSettings.enabled}
              onChange={(v) => updateReminderSettings({ enabled: v })}
            />
            <ToggleRow
              label="Nhắc đúng ngày giao hàng"
              description="Thông báo kiểm tra hàng về đúng ngày giao D-0 trên PO"
              checked={reminderSettings.notifyOnDeliveryDay}
              onChange={(v) => updateReminderSettings({ notifyOnDeliveryDay: v })}
            />
            <ToggleRow
              label="Nhắc trước 1 ngày"
              description="Nhắc lúc 16:00 ngày D-1 để chuẩn bị lịch nhận và đối chiếu NCC"
              checked={reminderSettings.notifyDMinus1}
              onChange={(v) => updateReminderSettings({ notifyDMinus1: v })}
            />
            <ToggleRow
              label="Tổng hợp đơn quá hạn mỗi sáng"
              description="Gom toàn bộ PO quá ngày giao chưa về thành 1 thông báo gọn"
              checked={reminderSettings.notifyOverdueDigest}
              onChange={(v) => updateReminderSettings({ notifyOverdueDigest: v })}
            />
            <div className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Giờ bắt đầu nhắc trong ngày
                </div>
                <div className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5 leading-snug">
                  Áp dụng cho nhắc D-0 và tổng hợp quá hạn
                </div>
              </div>
              <AppleListbox
                compact
                usePortal
                infiniteLoop
                align="end"
                popoverWidth={128}
                value={`${String(reminderSettings.notifyHour).padStart(2, '0')}:${String(Math.floor((reminderSettings.notifyMinute ?? 0) / 5) * 5).padStart(2, '0')}`}
                onChange={(val) => {
                  const [hStr, mStr] = val.split(':');
                  const notifyHour = Number(hStr);
                  const notifyMinute = Number(mStr);
                  if (Number.isInteger(notifyHour) && Number.isInteger(notifyMinute)) {
                    updateReminderSettings({ notifyHour, notifyMinute });
                  }
                }}
                options={NOTIFY_TIME_OPTIONS}
                className="w-[100px] shrink-0"
                triggerClassName="h-9 rounded-xl bg-[var(--fm-surface-input)] border-0 shadow-none font-semibold tabular-nums text-[13.5px]"
              />
            </div>
          </div>
        </div>

        {/* Group 2: Notification Channels */}
        <div className="space-y-1.5">
          <div className="px-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#6e6e73] dark:text-[#98989f]">
            Kênh thông báo
          </div>
          <div className="rounded-[16px] bg-[var(--fm-surface-card)] px-4 divide-y divide-black/[0.055] dark:divide-white/[0.07] shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-none">
            <div className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Thông báo trình duyệt
                </div>
                <div className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5 leading-snug">
                  {notifPerm === 'granted'
                    ? 'Đã cấp quyền hiển thị thông báo ngoài màn hình Desktop'
                    : notifPerm === 'denied'
                    ? 'Trình duyệt đang chặn thông báo Desktop'
                    : 'Cấp quyền để nhận nhắc Desktop ngay cả khi chuyển tab'}
                </div>
              </div>
              {notifPerm === 'granted' ? (
                <AppleSwitch
                  checked={reminderSettings.notifyDesktop}
                  onChange={(v) => updateReminderSettings({ notifyDesktop: v })}
                  label={<span className="sr-only">Thông báo trình duyệt</span>}
                  className="gap-0 shrink-0"
                />
              ) : (
                <button
                  type="button"
                  onClick={handleRequestNotif}
                  className="h-8 px-3.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12px] font-semibold shrink-0 transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] focus-visible:ring-offset-1"
                >
                  Cấp quyền
                </button>
              )}
            </div>

            <div className="py-3 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <SFEnvelope size={14} aria-hidden="true" className="text-[#0071e3] dark:text-[#4da6ff] shrink-0" />
                  <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                    Gửi email nhắc qua SMTP
                  </span>
                </div>
                <AppleSwitch
                  checked={reminderSettings.notifyEmail}
                  onChange={(v) => updateReminderSettings({ notifyEmail: v })}
                  label={<span className="sr-only">Gửi email nhắc qua SMTP</span>}
                  className="gap-0 shrink-0"
                />
              </div>
              {reminderSettings.notifyEmail && (
                <div>
                  <label
                    htmlFor="po-reminder-email"
                    className="block text-[12px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1"
                  >
                    Email nhận thông báo
                  </label>
                  <input
                    id="po-reminder-email"
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="buyer@company.vn"
                    className="w-full h-9 px-3 rounded-xl bg-[var(--fm-surface-input)] focus:bg-[var(--fm-surface-input-focus)] text-[16px] sm:text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] outline-none focus:ring-2 focus:ring-[#0071e3]/30 dark:focus:ring-[#2997ff]/35 transition-colors duration-micro"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] bg-[var(--fm-surface-modal)] flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-4 rounded-full text-[13px] font-semibold text-[#555558] dark:text-[#a1a1a6] hover:bg-black/[0.05] dark:hover:bg-white/10 transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]"
        >
          Đóng
        </button>
        <button
          type="button"
          onClick={handleSave}
          className="h-9 px-5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] focus-visible:ring-offset-1"
        >
          Lưu cài đặt
        </button>
      </div>
    </AppleLiquidDialog>
  );
};
