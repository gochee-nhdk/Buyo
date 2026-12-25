import React from 'react';
import toast from 'react-hot-toast';
import {
  SFArrowClockwise,
  SFBell,
  SFBellBadge,
  SFCalendar,
  SFClock,
  SFEnvelope,
  SFMoon,
  SFPaperplaneFill,
  SFSunMax,
  SFSunrise,
} from '@/components/ui/AppleIcon';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleDateTimePicker } from '@/components/ui/AppleDateTimePicker';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { CloseButton } from '@/components/ui/close-button';
import { toDatetimeLocal } from './noteHelpers';

export interface TodoReminderTarget {
  lineIndex: number;
  taskId: string;
  taskText: string;
  reminderAt: string;
}

export interface QuickNoteReminderModalsProps {
  showReminderModal: boolean;
  setShowReminderModal: (open: boolean) => void;
  activeNote: {
    title?: string;
    reminderAt?: string | null;
    reminderEmail?: string | null;
    reminderNotifyEmail?: boolean;
  } | null;
  reminderDate: string;
  setReminderDate: (value: string) => void;
  reminderDesktop: boolean;
  setReminderDesktop: (value: boolean) => void;
  reminderNotifyEmail: boolean;
  setReminderNotifyEmail: (value: boolean) => void;
  reminderEmail: string;
  setReminderEmail: (value: string) => void;
  isSendingTestEmail: boolean;
  handleSendTestEmail: () => void;
  smtpStatus: { configured?: boolean; smtpUser?: string | null; senderName?: string } | null;
  showSmtpConfig: boolean;
  setShowSmtpConfig: (value: boolean) => void;
  smtpEmailInput: string;
  setSmtpEmailInput: (value: string) => void;
  smtpPassInput: string;
  setSmtpPassInput: (value: string) => void;
  isConfiguringSmtp: boolean;
  handleSaveSmtpConfig: () => void;
  handleApplyPreset: (minutes: number) => void;
  handleApplyPresetTime: (hours: number, minutes: number, tomorrow?: boolean) => void;
  handleApplyNextMonday: () => void;
  handleRemoveNoteReminder: () => void;
  handleSaveReminder: () => void;
  todoReminderTarget: TodoReminderTarget | null;
  setTodoReminderTarget: React.Dispatch<React.SetStateAction<TodoReminderTarget | null>>;
  handleSaveIndividualTaskReminder: (
    lineIndex: number,
    taskId: string,
    taskText: string,
    reminderAt: string | null,
    email?: string,
    notifyEmail?: boolean
  ) => void;
}

export const QuickNoteReminderModals: React.FC<QuickNoteReminderModalsProps> = React.memo(
  ({
    showReminderModal,
    setShowReminderModal,
    activeNote,
    reminderDate,
    setReminderDate,
    reminderDesktop,
    setReminderDesktop,
    reminderNotifyEmail,
    setReminderNotifyEmail,
    reminderEmail,
    setReminderEmail,
    isSendingTestEmail,
    handleSendTestEmail,
    smtpStatus,
    showSmtpConfig,
    setShowSmtpConfig,
    smtpEmailInput,
    setSmtpEmailInput,
    smtpPassInput,
    setSmtpPassInput,
    isConfiguringSmtp,
    handleSaveSmtpConfig,
    handleApplyPreset,
    handleApplyPresetTime,
    handleApplyNextMonday,
    handleRemoveNoteReminder,
    handleSaveReminder,
    todoReminderTarget,
    setTodoReminderTarget,
    handleSaveIndividualTaskReminder,
  }) => {
    return (
      <>
        {/* Apple macOS 27 / iOS 26 HIG Master Reminder Sheet */}
        <AppleLiquidDialog
          isOpen={Boolean(showReminderModal && activeNote)}
          onClose={() => setShowReminderModal(false)}
          zIndex={10005}
          title="Cài lịch nhắc nhở"
          overlayClassName="p-4"
          contentClassName="w-full max-w-[448px] max-h-[86dvh] flex flex-col bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32),inset_0_1px_0_rgba(255,255,255,0.09)] overflow-hidden text-left"
        >
          {activeNote &&
            (() => {
              const nowDate = new Date();
              const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

              const buildTimeSlot = (hours: number, minutes: number, tomorrow = false) => {
                const t = new Date();
                if (tomorrow) t.setDate(t.getDate() + 1);
                t.setHours(hours, minutes, 0, 0);
                if (!tomorrow && t.getTime() <= Date.now()) t.setDate(t.getDate() + 1);
                return toDatetimeLocal(t);
              };
              const buildNextMondayVal = () => {
                const t = new Date();
                const day = t.getDay();
                const diff = t.getDate() + ((7 - day + 1) % 7 || 7);
                t.setDate(diff);
                t.setHours(8, 30, 0, 0);
                return toDatetimeLocal(t);
              };

              const secondPreset =
                nowMinutes < 14 * 60 + 55
                  ? {
                      key: 'afternoon-today',
                      label: 'Chiều nay',
                      time: '15:00',
                      icon: <SFSunMax size={14.5} />,
                      active: reminderDate === buildTimeSlot(15, 0),
                      onSelect: () => handleApplyPresetTime(15, 0),
                    }
                  : nowMinutes < 17 * 60 + 55
                    ? {
                        key: 'evening-today',
                        label: 'Cuối ngày',
                        time: '18:00',
                        icon: <SFMoon size={14.5} />,
                        active: reminderDate === buildTimeSlot(18, 0),
                        onSelect: () => handleApplyPresetTime(18, 0),
                      }
                    : {
                        key: 'one-hour',
                        label: 'Sau 1 giờ',
                        time: '+60 phút',
                        icon: <SFClock size={14.5} />,
                        active: false,
                        onSelect: () => handleApplyPreset(60),
                      };

              const noteQuickPresets = [
                {
                  key: 'thirty-min',
                  label: 'Sau 30 phút',
                  time: '+30 phút',
                  icon: <SFClock size={14.5} />,
                  active: false,
                  onSelect: () => handleApplyPreset(30),
                },
                secondPreset,
                {
                  key: 'tomorrow-morning',
                  label: 'Sáng mai',
                  time: '09:00',
                  icon: <SFSunrise size={14.5} />,
                  active: reminderDate === buildTimeSlot(9, 0, true),
                  onSelect: () => handleApplyPresetTime(9, 0, true),
                },
                {
                  key: 'next-monday',
                  label: 'Thứ Hai tới',
                  time: '08:30',
                  icon: <SFCalendar size={14.5} />,
                  active: reminderDate === buildNextMondayVal(),
                  onSelect: handleApplyNextMonday,
                },
              ];

              return (
                <>
                  {/* Unified Apple Sheet Header */}
                  <div className="px-5 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-[13px] bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
                        <SFBellBadge size={18} />
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-semibold text-[16px] tracking-[-0.02em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                          Cài lịch nhắc nhở
                        </h4>
                        <p className="flex items-center gap-1.5 text-[12.5px] tracking-[-0.005em] text-[#6e6e73] dark:text-[#98989f] truncate mt-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#409cff] shrink-0" />
                          <span className="truncate">{activeNote?.title || 'Hẹn giờ thông báo tự động'}</span>
                        </p>
                      </div>
                    </div>
                    <CloseButton onClick={() => setShowReminderModal(false)} size="sm" />
                  </div>

                  {/* Scrollable Body */}
                  <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full">
                    {/* Section 1: Apple Quick Preset Tiles */}
                    <div className="space-y-2">
                      <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                        Gợi ý nhanh
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {noteQuickPresets.map((preset) => (
                          <button
                            key={preset.key}
                            type="button"
                            onClick={preset.onSelect}
                            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[16px] text-left transition-[transform,background-color,color] duration-150 ease-spring active:scale-[0.98] cursor-pointer ${
                              preset.active
                                ? 'bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.22] text-[#0071e3] dark:text-[#409cff]'
                                : 'bg-[#f5f5f7] dark:bg-[#2c2c2e]/80 hover:bg-[#ebebf0] dark:hover:bg-[#3a3a3c] text-[#1d1d1f] dark:text-[#f5f5f7]'
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors duration-150 ${
                                preset.active
                                  ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                                  : 'bg-white dark:bg-white/[0.1] text-[#0071e3] dark:text-[#409cff] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
                              }`}
                            >
                              {preset.icon}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-semibold tracking-[-0.01em] leading-tight truncate">
                                {preset.label}
                              </span>
                              <span className="block text-[11.5px] tabular-nums text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                                {preset.time}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Section 2: Custom Date & Time Picker */}
                    <div className="space-y-2">
                      <label className="block text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                        Ngày &amp; giờ tùy chỉnh
                      </label>
                      <AppleDateTimePicker value={reminderDate} onChange={setReminderDate} />
                    </div>

                    {/* Section 3: Apple Inset Grouped Notification Channels */}
                    <div className="space-y-2">
                      <label className="block text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                        Kênh nhận thông báo
                      </label>

                      <div className="rounded-[18px] bg-[#f5f5f7]/85 dark:bg-[#2c2c2e]/75 border border-black/[0.06] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.08] overflow-hidden">
                        {/* Row 1: Desktop Notification */}
                        <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-[10px] bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
                              <SFBell size={15} />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-white leading-tight">
                                Thông báo trên thiết bị
                              </div>
                              <div className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                                Hiện thông báo và phát chuông khi đến hạn
                              </div>
                            </div>
                          </div>
                          <AppleSwitch
                            checked={reminderDesktop}
                            onChange={setReminderDesktop}
                            size="sm"
                            title="Bật/tắt thông báo trên thiết bị"
                          />
                        </div>

                        {/* Row 2: Email Notification */}
                        <div className="px-3.5 py-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-8 h-8 rounded-[10px] bg-[#af52de]/[0.12] dark:bg-[#bf5af2]/[0.18] text-[#af52de] dark:text-[#bf5af2] flex items-center justify-center shrink-0">
                                <SFEnvelope size={15} />
                              </div>
                              <div className="min-w-0">
                                <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-white leading-tight">
                                  Gửi email nhắc nhở tự động
                                </div>
                                <div className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                                  Nhận thư nhắc việc đến hòm thư của bạn
                                </div>
                              </div>
                            </div>
                            <AppleSwitch
                              checked={reminderNotifyEmail}
                              onChange={setReminderNotifyEmail}
                              size="sm"
                              title="Bật/tắt gửi email nhắc nhở"
                            />
                          </div>

                          {reminderNotifyEmail && (
                            <div className="pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2 animate-in fade-in duration-150">
                              <div className="flex items-center gap-2">
                                <input
                                  type="email"
                                  value={reminderEmail}
                                  onChange={(e) => setReminderEmail(e.target.value)}
                                  placeholder="Địa chỉ email nhận (VD: ten@congty.com)"
                                  className="flex-1 px-3 py-2 rounded-[11px] text-[12.5px] bg-white dark:bg-[#1c1c1e] border border-black/[0.1] dark:border-white/[0.14] outline-none focus:border-[#0071e3] dark:focus:border-[#409cff] text-[#1d1d1f] dark:text-white"
                                />
                                <button
                                  type="button"
                                  disabled={isSendingTestEmail}
                                  onClick={handleSendTestEmail}
                                  className="fm-tinted-pill-surface px-3 py-2 rounded-full text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 active:scale-95"
                                  title="Gửi thử một email mẫu để kiểm tra hòm thư"
                                >
                                  {isSendingTestEmail ? (
                                    <SFArrowClockwise size={12} className="animate-spin" />
                                  ) : (
                                    <SFPaperplaneFill size={12} />
                                  )}
                                  <span>Gửi thử</span>
                                </button>
                              </div>

                              {/* SMTP status indicator & inline configuration */}
                              <div className="flex items-center justify-between text-[11.5px] px-0.5 text-[#1d1d1f] dark:text-white font-medium">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${smtpStatus?.configured ? 'bg-[#34c759]' : 'bg-[#ff9500]'}`}
                                  />
                                  <span className="truncate">
                                    {smtpStatus?.configured
                                      ? `Máy chủ gửi thư: ${smtpStatus.smtpUser || 'Đã kích hoạt'}`
                                      : 'Chưa cấu hình máy chủ gửi Gmail'}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowSmtpConfig(!showSmtpConfig)}
                                  className="text-[#0071e3] dark:text-[#409cff] hover:underline font-semibold cursor-pointer shrink-0 ml-2"
                                >
                                  {showSmtpConfig ? 'Ẩn cấu hình' : 'Cấu hình SMTP'}
                                </button>
                              </div>

                              {showSmtpConfig && (
                                <div className="p-3 rounded-[14px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.1] space-y-2 animate-in fade-in duration-150">
                                  <div className="flex items-center justify-between">
                                    <span className="font-semibold text-[12px] text-[#1d1d1f] dark:text-white">
                                      Cài đặt mật khẩu ứng dụng Gmail
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setShowSmtpConfig(false)}
                                      className="text-[#8e8e93] hover:text-[#1d1d1f] dark:hover:text-white text-[11.5px] cursor-pointer"
                                    >
                                      Ẩn
                                    </button>
                                  </div>
                                  <p className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] leading-snug">
                                    Nhập tài khoản Gmail và Mật khẩu ứng dụng (16 ký tự) để hệ thống gửi thư tự động:
                                  </p>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                    <input
                                      type="email"
                                      value={smtpEmailInput}
                                      onChange={(e) => setSmtpEmailInput(e.target.value)}
                                      placeholder="Email gửi (VD: ten@gmail.com)"
                                      className="px-2.5 py-1.5 rounded-[10px] text-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] outline-none focus:border-[#0071e3]"
                                    />
                                    <input
                                      type="password"
                                      value={smtpPassInput}
                                      onChange={(e) => setSmtpPassInput(e.target.value)}
                                      placeholder="Mật khẩu ứng dụng (16 ký tự)"
                                      className="px-2.5 py-1.5 rounded-[10px] text-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] outline-none focus:border-[#0071e3]"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    disabled={isConfiguringSmtp}
                                    onClick={handleSaveSmtpConfig}
                                    className="fm-primary-pill-surface w-full py-1.5 rounded-full font-semibold text-[12px] cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                                  >
                                    {isConfiguringSmtp ? 'Đang kiểm tra kết nối...' : 'Lưu & kích hoạt gửi thư'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Unified Apple Sheet Footer */}
                  <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] shrink-0 flex items-center justify-between gap-2">
                    {activeNote.reminderAt ? (
                      <button
                        type="button"
                        onClick={handleRemoveNoteReminder}
                        className="px-3 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#ff3b30] dark:text-[#ff453a] hover:bg-[#ff3b30]/[0.1] active:scale-95 transition-[transform,background-color] duration-150 cursor-pointer"
                      >
                        Xóa lịch nhắc
                      </button>
                    ) : (
                      <div />
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowReminderModal(false)}
                        className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveReminder}
                        className="fm-primary-pill-surface px-4.5 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] cursor-pointer active:scale-95 whitespace-nowrap"
                      >
                        Lưu lịch nhắc
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
        </AppleLiquidDialog>

        {/* Unified Apple macOS 27 / iOS 26 HIG To-do Item Reminder Sheet */}
        <AppleLiquidDialog
          isOpen={Boolean(todoReminderTarget)}
          onClose={() => setTodoReminderTarget(null)}
          zIndex={10006}
          title="Hẹn giờ nhắc việc"
          overlayClassName="p-4"
          contentClassName="w-full max-w-[448px] max-h-[86dvh] flex flex-col bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32),inset_0_1px_0_rgba(255,255,255,0.09)] overflow-hidden text-left"
        >
          {todoReminderTarget &&
            (() => {
              const buildEvening = () => {
                const d = new Date();
                d.setHours(18, 0, 0, 0);
                if (d.getTime() <= Date.now()) d.setHours(21, 0, 0, 0);
                return toDatetimeLocal(d);
              };
              const buildTomorrowMorning = () => {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(9, 0, 0, 0);
                return toDatetimeLocal(d);
              };
              const buildTomorrowAfternoon = () => {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(14, 0, 0, 0);
                return toDatetimeLocal(d);
              };
              const buildInOneHour = () => toDatetimeLocal(new Date(Date.now() + 60 * 60 * 1000));

              const eveningVal = buildEvening();
              const tomorrowMorningVal = buildTomorrowMorning();
              const tomorrowAfternoonVal = buildTomorrowAfternoon();
              const eveningLabel = eveningVal.slice(11, 16);

              const quickPresets = [
                {
                  key: 'evening',
                  label: 'Tối nay',
                  time: eveningLabel,
                  icon: <SFMoon size={14.5} />,
                  active: todoReminderTarget.reminderAt === eveningVal,
                  onSelect: () =>
                    setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildEvening() } : null)),
                },
                {
                  key: 'morning',
                  label: 'Sáng mai',
                  time: '09:00',
                  icon: <SFSunrise size={14.5} />,
                  active: todoReminderTarget.reminderAt === tomorrowMorningVal,
                  onSelect: () =>
                    setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildTomorrowMorning() } : null)),
                },
                {
                  key: 'afternoon',
                  label: 'Chiều mai',
                  time: '14:00',
                  icon: <SFSunMax size={14.5} />,
                  active: todoReminderTarget.reminderAt === tomorrowAfternoonVal,
                  onSelect: () =>
                    setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildTomorrowAfternoon() } : null)),
                },
                {
                  key: 'one-hour',
                  label: 'Sau 1 giờ',
                  time: '+60 phút',
                  icon: <SFClock size={14.5} />,
                  active: false,
                  onSelect: () =>
                    setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildInOneHour() } : null)),
                },
              ];

              return (
                <>
                  {/* Unified Apple Sheet Header */}
                  <div className="px-5 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-[13px] bg-[#0071e3]/[0.1] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
                        <SFBell size={18} />
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-semibold text-[16px] tracking-[-0.02em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                          Hẹn giờ nhắc việc
                        </h4>
                        <p className="flex items-center gap-1.5 text-[12.5px] tracking-[-0.005em] text-[#6e6e73] dark:text-[#98989f] truncate mt-0.5 max-w-[256px]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#409cff] shrink-0" />
                          <span className="truncate">{todoReminderTarget.taskText || 'Việc cần làm'}</span>
                        </p>
                      </div>
                    </div>
                    <CloseButton onClick={() => setTodoReminderTarget(null)} size="sm" />
                  </div>

                  {/* Scrollable Body */}
                  <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full">
                    {/* Quick Preset Tiles */}
                    <div className="space-y-2">
                      <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                        Gợi ý nhanh
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {quickPresets.map((preset) => (
                          <button
                            key={preset.key}
                            type="button"
                            onClick={preset.onSelect}
                            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[16px] text-left transition-[transform,background-color,color] duration-150 ease-spring active:scale-[0.98] cursor-pointer ${
                              preset.active
                                ? 'bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.22] text-[#0071e3] dark:text-[#409cff]'
                                : 'bg-[#f5f5f7] dark:bg-[#2c2c2e]/80 hover:bg-[#ebebf0] dark:hover:bg-[#3a3a3c] text-[#1d1d1f] dark:text-[#f5f5f7]'
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors duration-150 ${
                                preset.active
                                  ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                                  : 'bg-white dark:bg-white/[0.1] text-[#0071e3] dark:text-[#409cff] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
                              }`}
                            >
                              {preset.icon}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-semibold tracking-[-0.01em] leading-tight truncate">
                                {preset.label}
                              </span>
                              <span className="block text-[11.5px] tabular-nums text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                                {preset.time}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Date & Time Picker */}
                    <div className="space-y-2">
                      <label className="block text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] px-0.5">
                        Ngày &amp; giờ tùy chỉnh
                      </label>
                      <AppleDateTimePicker
                        value={todoReminderTarget.reminderAt}
                        onChange={(newVal) =>
                          setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: newVal } : null))
                        }
                      />
                    </div>
                  </div>

                  {/* Unified Apple Sheet Footer */}
                  <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                    {todoReminderTarget.reminderAt ? (
                      <button
                        type="button"
                        onClick={() => {
                          handleSaveIndividualTaskReminder(
                            todoReminderTarget.lineIndex,
                            todoReminderTarget.taskId,
                            todoReminderTarget.taskText,
                            null
                          );
                          setTodoReminderTarget(null);
                        }}
                        className="px-3 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#ff3b30] dark:text-[#ff453a] hover:bg-[#ff3b30]/[0.1] active:scale-95 transition-[transform,background-color] duration-150 cursor-pointer"
                      >
                        Xóa lịch nhắc
                      </button>
                    ) : (
                      <div />
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTodoReminderTarget(null)}
                        className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!todoReminderTarget.reminderAt) {
                            toast.error('Vui lòng chọn thời gian nhắc việc!');
                            return;
                          }
                          handleSaveIndividualTaskReminder(
                            todoReminderTarget.lineIndex,
                            todoReminderTarget.taskId,
                            todoReminderTarget.taskText,
                            todoReminderTarget.reminderAt,
                            activeNote?.reminderEmail || reminderEmail,
                            activeNote?.reminderNotifyEmail ?? reminderNotifyEmail
                          );
                          setTodoReminderTarget(null);
                        }}
                        className="fm-primary-pill-surface px-4.5 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] cursor-pointer active:scale-95 whitespace-nowrap"
                      >
                        Lưu lịch nhắc
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
        </AppleLiquidDialog>
      </>
    );
  }
);

QuickNoteReminderModals.displayName = 'QuickNoteReminderModals';
