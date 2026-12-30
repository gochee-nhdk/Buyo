import React, { useState, useEffect, useCallback } from 'react';
import { SFExclamationmarkTriangleFill } from 'sf-symbols-lib';
import {
  SFEnvelope,
  SFPaperplaneFill,
  SFCheckmarkCircleFill,
  SFEye,
  SFEyeSlash,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { reminderService } from '@/services/reminderService';
import { readReminderEmailDeliveries, REMINDER_EMAIL_DELIVERY_EVENT } from '@/services/reminderDeliveryStatus';
import { formatApiErrorMessage, sanitizeUserErrorMessage } from '@/lib/api';
import toast from 'react-hot-toast';

export const SmtpTab: React.FC = React.memo(() => {
  const [smtpStatus, setSmtpStatus] = useState<{
    configured: boolean;
    smtpHost?: string;
    smtpPort?: number;
    smtpUser?: string | null;
    fullUser?: string | null;
    senderName?: string;
  }>({ configured: false });
  const [deliveryHistory, setDeliveryHistory] = useState(() => readReminderEmailDeliveries());
  useEffect(() => {
    const refresh = () => setDeliveryHistory(readReminderEmailDeliveries());
    window.addEventListener('storage', refresh);
    window.addEventListener(REMINDER_EMAIL_DELIVERY_EVENT, refresh);
    const interval = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener(REMINDER_EMAIL_DELIVERY_EVENT, refresh);
      window.clearInterval(interval);
    };
  }, []);
  const [smtpEmail, setSmtpEmail] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpSenderName, setSmtpSenderName] = useState('Buyo • Trợ lý Thu mua');
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);
  const [testRecipient, setTestRecipient] = useState(() => reminderService.getPreferredEmail() || '');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [isDisconnectingSmtp, setIsDisconnectingSmtp] = useState(false);
  const [confirmDisconnectSmtpOpen, setConfirmDisconnectSmtpOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; testRecipient?: string }>({});

  const loadSmtp = useCallback(async () => {
    try {
      const res = await reminderService.getSmtpStatus();
      setSmtpStatus(res);
      if (res.fullUser) setSmtpEmail(res.fullUser);
      if (res.senderName) setSmtpSenderName(res.senderName);
    } catch (err) {
      console.warn('[SmtpTab] Failed to load SMTP status:', err);
    }
  }, []);

  useEffect(() => {
    loadSmtp();
  }, [loadSmtp]);

  const handleSaveSmtp = async () => {
    const cleanEmail = smtpEmail.trim();
    const isSameConfiguredAccount =
      smtpStatus.configured &&
      Boolean(smtpStatus.fullUser) &&
      smtpStatus.fullUser!.trim().toLowerCase() === cleanEmail.toLowerCase();

    const nextErrors: { email?: string; password?: string } = {};
    if (!cleanEmail) {
      nextErrors.email = 'Vui lòng nhập địa chỉ Gmail gửi thư.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      nextErrors.email = 'Địa chỉ email không đúng định dạng (vd: tenban@gmail.com).';
    }
    const rawPass = smtpPassword.trim();
    if (!rawPass && !isSameConfiguredAccount) {
      nextErrors.password = 'Vui lòng nhập Mật khẩu ứng dụng Google (16 ký tự).';
    } else if (rawPass && rawPass.replace(/\s+/g, '').length < 8) {
      nextErrors.password = 'Mật khẩu ứng dụng quá ngắn (cần đủ 16 ký tự từ Google App Passwords).';
    }
    if (nextErrors.email || nextErrors.password) {
      setFieldErrors((prev) => ({ ...prev, email: nextErrors.email, password: nextErrors.password }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, email: undefined, password: undefined }));
    setIsSavingSmtp(true);
    try {
      const res = await reminderService.configureSmtp({
        user: cleanEmail,
        pass: smtpPassword.trim() || undefined,
        senderName: smtpSenderName.trim(),
      });
      if (res.success) {
        toast.success('🎉 Cấu hình SMTP thành công! Máy chủ đã sẵn sàng gửi email thực tế.');
        setSmtpPassword('');
        await loadSmtp();
      } else {
        toast.error(
          sanitizeUserErrorMessage(
            res.message,
            'Không thể xác thực cấu hình SMTP. Vui lòng kiểm tra lại kết nối mạng hoặc App Password.'
          ),
          { duration: 6500 }
        );
      }
    } catch (err) {
      toast.error(
        formatApiErrorMessage(
          err,
          'Không thể xác thực cấu hình SMTP. Vui lòng kiểm tra lại kết nối mạng hoặc App Password.'
        ),
        { duration: 6500 }
      );
    } finally {
      setIsSavingSmtp(false);
    }
  };

  const handleDisconnectSmtp = async () => {
    setIsDisconnectingSmtp(true);
    try {
      const res = await reminderService.disconnectSmtp();
      if (res.success) {
        toast.success('Đã gỡ bỏ tài khoản gửi email thành công!');
        setSmtpEmail('');
        setSmtpPassword('');
        await loadSmtp();
      } else {
        toast.error(res.message);
      }
    } finally {
      setIsDisconnectingSmtp(false);
      setConfirmDisconnectSmtpOpen(false);
    }
  };

  const handleTestSendFromSettings = async () => {
    const recipient = testRecipient.trim();
    if (!recipient) {
      setFieldErrors((prev) => ({ ...prev, testRecipient: 'Vui lòng nhập email người nhận thử nghiệm.' }));
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      setFieldErrors((prev) => ({ ...prev, testRecipient: 'Email người nhận không đúng định dạng.' }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, testRecipient: undefined }));
    reminderService.setPreferredEmail(recipient);
    setIsSendingTest(true);
    try {
      const res = await reminderService.sendAutomatedEmail({
        to: recipient,
        subject: '[Buyo] Kết nối gửi mail tự động đã sẵn sàng',
        content:
          'Kính chào anh/chị,\nHệ thống gửi thư tự động của Buyo (Gọn việc trọn nhịp) đã được kết nối và xác thực thành công.\nTừ thời điểm này, toàn bộ lịch nhắc ghi chú và các đầu việc quan trọng sẽ được gửi trực tiếp về hộp thư này đúng tiến độ.',
        mailType: 'smtp_test',
      });
      if (res.success) {
        toast.success(`✉️ Đã gửi email thực tế tới ${recipient}! Hãy kiểm tra hộp thư đến (hoặc thư mục Spam).`, { duration: 6500 });
      } else {
        toast.error(
          sanitizeUserErrorMessage(
            res.message,
            'Gửi email thử thất bại. Vui lòng kiểm tra lại cấu hình SMTP hoặc thử lại sau vài giây.'
          ),
          { duration: 6500 }
        );
      }
    } catch (err) {
      toast.error(
        formatApiErrorMessage(
          err,
          'Gửi email thử thất bại. Vui lòng kiểm tra lại kết nối mạng hoặc cấu hình SMTP.'
        ),
        { duration: 6500 }
      );
    } finally {
      setIsSendingTest(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3.5 border-b border-black/[0.06] dark:border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <SFEnvelope size={20} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Cấu hình gửi mail tự động
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {smtpStatus.configured ? (
              <div className="apple-badge-base apple-badge-success">
                <SFCheckmarkCircleFill size={12} className="shrink-0" />
                <span>Đã kết nối: {smtpStatus.fullUser || smtpStatus.smtpUser}</span>
              </div>
            ) : (
              <div className="apple-badge-base apple-badge-warning">
                <SFExclamationmarkTriangleFill size={12} className="shrink-0" />
                <span>Chưa cấu hình</span>
              </div>
            )}
          </div>
        </div>

        {deliveryHistory.length > 0 && (
          <section aria-label="Trạng thái email nhắc việc" className="rounded-control p-3 bg-black/[0.035] dark:bg-white/[0.06] space-y-2">
            <h3 className="text-[13px] font-semibold">Email nhắc việc gần đây</h3>
            <ul className="space-y-1 text-[12px]">
              {deliveryHistory.slice(0, 5).map((entry) => (
                <li key={entry.key} className="flex justify-between gap-2 flex-wrap">
                  <span>{entry.state === 'sent' ? 'Đã xác nhận gửi' : entry.state === 'failed' ? 'Gửi thất bại' : entry.state === 'pending' ? 'Đang chờ xác nhận' : 'Chưa xác nhận kết quả'}</span>
                  <time dateTime={new Date(entry.updatedAt).toISOString()}>{new Date(entry.updatedAt).toLocaleString('vi-VN')}</time>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-fm-textSecondary">Trạng thái chưa xác nhận có thể đã gửi. Kiểm tra thư đã gửi trước khi thử lại; Buyo không tự gửi lại.</p>
          </section>
        )}
        <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
          Hệ thống sử dụng máy chủ SMTP của Google để gửi thông báo nhắc việc và email trực tiếp đến hòm thư của bạn. Thông tin cấu hình chỉ lưu cục bộ trên trình duyệt này - hãy bấm <strong>Gỡ tài khoản</strong> nếu sử dụng trên máy tính dùng chung.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="smtp-email-input" className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1">
              Tài khoản Gmail gửi thư:
            </label>
            <input
              id="smtp-email-input"
              type="email"
              aria-invalid={Boolean(fieldErrors.email)}
              placeholder="vd: tenban@gmail.com"
              value={smtpEmail}
              onChange={(e) => {
                setSmtpEmail(e.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }}
              className={`w-full min-h-[40px] px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] apple-input-focus text-fm-textPrimary placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] ${
                fieldErrors.email
                  ? 'shadow-[0_0_0_1px_rgba(255,59,48,0.65)] dark:shadow-[0_0_0_1px_rgba(255,69,58,0.72)]'
                  : ''
              }`}
            />
            {fieldErrors.email && (
              <p role="alert" className="mt-1 text-[11.5px] font-medium text-[#d70015] dark:text-[#ff453a]">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-1">
              <label htmlFor="smtp-password-input" className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Mật khẩu ứng dụng (Google App Password):
              </label>
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 text-[11px] text-[#0071e3] dark:text-[#2997ff] hover:underline"
              >
                <span>Tạo App Password</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
            <div className="relative flex items-center">
              <input
                id="smtp-password-input"
                type={showSmtpPassword ? 'text' : 'password'}
                aria-invalid={Boolean(fieldErrors.password)}
                placeholder={
                  smtpStatus.configured
                    ? 'Đã lưu (để trống để giữ nguyên)'
                    : '16 ký tự (vd: abcd efgh ijkl mnop)'
                }
                value={smtpPassword}
                onChange={(e) => {
                  setSmtpPassword(e.target.value);
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                className={`w-full min-h-[40px] px-3.5 py-2.5 pr-12 overflow-hidden text-ellipsis rounded-control border-0 text-[16px] sm:text-[13px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] apple-input-focus text-fm-textPrimary placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] font-mono tracking-wider ${
                  fieldErrors.password
                    ? 'shadow-[0_0_0_1px_rgba(255,59,48,0.65)] dark:shadow-[0_0_0_1px_rgba(255,69,58,0.72)]'
                    : ''
                }`}
              />
              <button
                type="button"
                onClick={() => setShowSmtpPassword(!showSmtpPassword)}
                className="absolute right-1.5 inset-y-0 my-auto w-8 h-8 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer select-none active:scale-90 touch-manipulation"
                title={showSmtpPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-label={showSmtpPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showSmtpPassword ? <SFEyeSlash size={15} /> : <SFEye size={15} />}
              </button>
            </div>
            {fieldErrors.password && (
              <p role="alert" className="mt-1 text-[11.5px] font-medium text-[#d70015] dark:text-[#ff453a]">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="smtp-sender-name-input" className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1">
              Tên người gửi hiển thị:
            </label>
            <input
              id="smtp-sender-name-input"
              type="text"
              placeholder="Buyo • Trợ lý Thu mua"
              value={smtpSenderName}
              onChange={(e) => setSmtpSenderName(e.target.value)}
              className="w-full min-h-[40px] px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] apple-input-focus text-fm-textPrimary placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f]"
            />
          </div>

          <div>
            <span className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1">
              Máy chủ &amp; Cổng SMTP:
            </span>
            <div className="w-full min-h-[40px] flex items-center px-3.5 py-2.5 rounded-control bg-transparent border border-dashed border-black/[0.12] dark:border-white/[0.14] text-[#6e6e73] dark:text-[#a1a1a6] text-[13px] tabular-nums">
              smtp.gmail.com : 465 / 587 (SSL / STARTTLS)
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-black/[0.06] dark:border-white/10">
          <div className="flex-1 min-w-[260px] max-w-md space-y-1">
            <div className="flex items-center gap-2">
              <input
                id="smtp-test-recipient-input"
                type="email"
                aria-label="Email người nhận thử nghiệm"
                aria-invalid={Boolean(fieldErrors.testRecipient)}
                placeholder="Email nhận thử (vd: ten@gmail.com)"
                value={testRecipient}
                onChange={(e) => {
                  setTestRecipient(e.target.value);
                  if (fieldErrors.testRecipient) setFieldErrors((prev) => ({ ...prev, testRecipient: undefined }));
                }}
                className={`flex-1 min-w-0 h-9 px-3.5 overflow-hidden text-ellipsis rounded-control border-0 text-[16px] sm:text-[13px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] apple-input-focus text-fm-textPrimary placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] ${
                  fieldErrors.testRecipient
                    ? 'shadow-[0_0_0_1px_rgba(255,59,48,0.65)] dark:shadow-[0_0_0_1px_rgba(255,69,58,0.72)]'
                    : ''
                }`}
              />
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={handleTestSendFromSettings}
                disabled={isSendingTest || !smtpStatus.configured}
                icon={<SFPaperplaneFill size={14} />}
                className="h-9 shrink-0 text-xs"
              >
                {isSendingTest ? 'Đang gửi…' : 'Gửi thử'}
              </Button>
            </div>
            {fieldErrors.testRecipient && (
              <p role="alert" className="text-[11.5px] font-medium text-[#d70015] dark:text-[#ff453a]">
                {fieldErrors.testRecipient}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {smtpStatus.configured && (
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() => setConfirmDisconnectSmtpOpen(true)}
                disabled={isDisconnectingSmtp}
                className="h-9 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-medium"
              >
                {isDisconnectingSmtp ? 'Đang gỡ…' : 'Gỡ tài khoản'}
              </Button>
            )}

            <Button
              type="button"
              variant="glassProminent"
              size="sm"
              onClick={handleSaveSmtp}
              disabled={isSavingSmtp}
              className="h-9 font-medium shrink-0"
            >
              {isSavingSmtp ? 'Đang kiểm tra…' : smtpStatus.configured ? 'Cập nhật' : 'Lưu & Kiểm tra'}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDeleteDialog
        isOpen={confirmDisconnectSmtpOpen}
        title="Gỡ tài khoản gửi thư?"
        message="Bạn sẽ cần cài đặt lại tài khoản Gmail và mật khẩu ứng dụng (App Password) mới để tiếp tục gửi email nhắc nhở tự động."
        itemLabel={smtpStatus.fullUser || smtpStatus.smtpUser || smtpEmail}
        confirmText="Gỡ tài khoản"
        cancelText="Hủy"
        onConfirm={handleDisconnectSmtp}
        onCancel={() => setConfirmDisconnectSmtpOpen(false)}
        isLoading={isDisconnectingSmtp}
      />
    </div>
  );
});
