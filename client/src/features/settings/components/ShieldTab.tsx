import React, { useState, useRef, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  SFCheckmarkCircleFill,
  SFArrowClockwise,
  SFShieldFill,
  SFClock,
  SFDesktopcomputer,
  SFLock,
  SFLockOpen,
  SFCheckmarkShieldFill,
  SFKey,
  SFBookmark,
} from '@/components/ui/AppleIcon';
import { SFEye, SFEyeSlash } from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { persistentStorage, StorageStatus } from '@/services/storage/persistentStorage';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { useSecurityStore } from '@/stores/security-store';
import { copySensitiveToClipboard } from '@/lib/clipboardSecurity';
import { motionTokens, useAppleTabSpring } from '@/lib/motion';
import toast from 'react-hot-toast';

const LockModeSwitcher: React.FC<{
  value: 'pin' | 'passphrase';
  onChange: (value: 'pin' | 'passphrase') => void;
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
      aria-label="Chọn phương thức khóa bảo vệ"
      onClick={(e) => e.stopPropagation()}
      className="relative grid grid-cols-2 p-1 rounded-full bg-black/[0.055] dark:bg-[#161618] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)] select-none"
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-1 bottom-1 left-0 rounded-full z-0 bg-white dark:bg-[#48484c] border border-transparent dark:border-white/[0.22] shadow-[0_1px_4px_rgba(0,0,0,0.12),0_0.5px_1px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_6px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] opacity-0 transition-opacity duration-hover"
      />
      {([
        { id: 'pin', label: 'Mã PIN 6 số' },
        { id: 'passphrase', label: 'Passphrase mạnh' },
      ] as const).map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            role="tab"
            aria-selected={active}
            data-tab-id={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`relative z-10 h-8.5 rounded-full inline-flex items-center justify-center text-[12.5px] tracking-[-0.01em] transition-colors duration-popover cursor-pointer touch-manipulation ${
              active
                ? 'text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold'
                : 'text-[#6e6e73] dark:text-[#a1a1a6] font-medium hover:text-[#1d1d1f] dark:hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
});
LockModeSwitcher.displayName = 'LockModeSwitcher';

interface ShieldTabProps {
  storageStatus: StorageStatus;
  lastAutoBackupTime: Date | null;
  isAutoSyncing: boolean;
  onRefreshSyncStatus: () => Promise<void>;
}

export const ShieldTab: React.FC<ShieldTabProps> = React.memo(
  ({
    storageStatus,
    lastAutoBackupTime,
    isAutoSyncing,
    onRefreshSyncStatus,
  }) => {
    const [isRequestingPersistence, setIsRequestingPersistence] = useState(false);
    const [showPersistenceGuideModal, setShowPersistenceGuideModal] = useState(false);
    const [persistenceDiagnostic, setPersistenceDiagnostic] = useState<string | null>(null);

    const {
      isLockEnabled,
      lockMode,
      setPin,
      disableLock,
      verifyPin,
      recoveryKeyHash,
      generateRecoveryKey,
      autoLockMinutes,
      setAutoLockMinutes,
    } = useSecurityStore(
      useShallow((s) => ({
        isLockEnabled: s.isLockEnabled,
        lockMode: s.lockMode,
        setPin: s.setPin,
        disableLock: s.disableLock,
        verifyPin: s.verifyPin,
        recoveryKeyHash: s.recoveryKeyHash,
        generateRecoveryKey: s.generateRecoveryKey,
        autoLockMinutes: s.autoLockMinutes,
        setAutoLockMinutes: s.setAutoLockMinutes,
      }))
    );
    const isPassphraseLock = lockMode === 'passphrase';
    const [setupMode, setSetupMode] = useState<'pin' | 'passphrase'>('pin');
    const [verifiedOldSecret, setVerifiedOldSecret] = useState<string | null>(null);
    const [isBusyLockOp, setIsBusyLockOp] = useState(false);
    const [pinInput, setPinInput] = useState('');
    const [pinConfirmInput, setPinConfirmInput] = useState('');
    const [pinMismatch, setPinMismatch] = useState(false);
    const [showNewPassphrase, setShowNewPassphrase] = useState(false);
    const [showConfirmPassphrase, setShowConfirmPassphrase] = useState(false);
    const [showPinSetupModal, setShowPinSetupModal] = useState(false);
    const [showPinRemoveModal, setShowPinRemoveModal] = useState(false);
    const [pinRemoveInput, setPinRemoveInput] = useState('');
    const [pinRemoveMismatch, setPinRemoveMismatch] = useState(false);
    const [showRemovePassphrase, setShowRemovePassphrase] = useState(false);
    const [verifyOldPinIntent, setVerifyOldPinIntent] = useState<'change-pin' | 'generate-recovery' | null>(null);
    const [oldPinInput, setOldPinInput] = useState('');
    const [oldPinMismatch, setOldPinMismatch] = useState(false);
    const [showVerifyOldPassphrase, setShowVerifyOldPassphrase] = useState(false);
    const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
    const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
    const isBrowserDntEnabled =
      typeof navigator !== 'undefined' &&
      (navigator.doNotTrack === '1' ||
        navigator.doNotTrack === 'yes' ||
        (typeof window !== 'undefined' &&
          ((window as unknown as { doNotTrack?: string }).doNotTrack === '1' ||
            (window as unknown as { doNotTrack?: string }).doNotTrack === 'yes')));
    const [analyticsOptOut, setAnalyticsOptOut] = useState<boolean>(() => {
      try {
        return window.localStorage.getItem('buyo_analytics_opt_out') === '1';
      } catch {
        return false;
      }
    });
    const handleToggleAnalytics = (allowAnalytics: boolean) => {
      const nextOptOut = !allowAnalytics;
      setAnalyticsOptOut(nextOptOut);
      try {
        if (nextOptOut) {
          window.localStorage.setItem('buyo_analytics_opt_out', '1');
        } else {
          window.localStorage.removeItem('buyo_analytics_opt_out');
        }
      } catch {
        // ignore storage quota errors
      }
      window.dispatchEvent(new Event('buyo:analytics-pref-changed'));
      toast.success(nextOptOut ? 'Đã tắt đo lường hiệu năng ẩn danh.' : 'Đã bật đo lường hiệu năng ẩn danh.');
    };
    const pinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
      };
    }, []);

    const openPinSetupModal = () => {
      setSetupMode('pin');
      setVerifiedOldSecret(null);
      setPinInput('');
      setPinConfirmInput('');
      setPinMismatch(false);
      setShowNewPassphrase(false);
      setShowConfirmPassphrase(false);
      setShowPinSetupModal(true);
    };

    const openPinRemoveModal = () => {
      setPinRemoveInput('');
      setPinRemoveMismatch(false);
      setShowRemovePassphrase(false);
      setShowPinRemoveModal(true);
    };

    const getNotificationPermState = (): 'granted' | 'denied' | 'default' | 'unsupported' => {
      if (typeof Notification === 'undefined') return 'unsupported';
      return Notification.permission;
    };

    const handleRequestPersistentStorage = async () => {
      setIsRequestingPersistence(true);
      setPersistenceDiagnostic(null);
      try {
        const res = await persistentStorage.requestPersistence();
        if (res.success) {
          setShowPersistenceGuideModal(false);
          toast.success(res.message, { duration: 6000 });
        } else if (res.reason === 'browser_denied') {
          setShowPersistenceGuideModal(true);
        } else {
          toast(res.message, { icon: 'ℹ️', duration: 6000 });
        }
        await onRefreshSyncStatus();
      } finally {
        setIsRequestingPersistence(false);
      }
    };

    const handleGrantAndEnablePersistence = async () => {
      setIsRequestingPersistence(true);
      setPersistenceDiagnostic(null);
      try {
        let notifState = getNotificationPermState();
        if (notifState === 'default' && typeof Notification !== 'undefined') {
          try {
            notifState = await Notification.requestPermission();
          } catch (err) {
            console.warn('[ShieldTab] Notification permission error:', err);
          }
        }

        const res = await persistentStorage.requestPersistence({ allowNotificationPrompt: false });
        await onRefreshSyncStatus();

        if (res.success) {
          setShowPersistenceGuideModal(false);
          setPersistenceDiagnostic(null);
          toast.success(res.message, { duration: 6000 });
          return;
        }

        if (notifState === 'denied') {
          setPersistenceDiagnostic(
            'Trình duyệt đang chặn quyền Thông báo cho trang này nên không thể bật hộp thoại cấp quyền. Hãy bấm biểu tượng ổ khóa trên thanh địa chỉ → cho phép Thông báo, hoặc nhấn Ctrl + D để lưu Bookmark rồi bấm Thử lại.'
          );
        } else if (notifState === 'granted') {
          setPersistenceDiagnostic(
            'Thông báo đã được bật nhưng trình duyệt vẫn yêu cầu mức độ tin cậy cao hơn. Hãy nhấn Ctrl + D để lưu Bookmark hoặc cài Buyo làm ứng dụng (PWA), sau đó bấm Thử lại.'
          );
        } else {
          setPersistenceDiagnostic(
            'Trình duyệt chưa cấp quyền lưu trữ vĩnh viễn (có thể bạn đang dùng cửa sổ Ẩn danh hoặc chưa xác nhận hộp thoại Thông báo). Hãy lưu Bookmark (Ctrl + D) rồi thử lại.'
          );
        }
      } finally {
        setIsRequestingPersistence(false);
      }
    };

    return (
      <div className="space-y-6">
        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4 bg-emerald-500/[0.03]">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFDesktopcomputer size={18} className="text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Chế độ Local-First &amp; sao lưu tệp tin
              </h3>
            </div>
            <div className="apple-badge-base apple-badge-success">
              <SFCheckmarkShieldFill size={14} className="shrink-0" />
              <span>100% cục bộ • Không tài khoản</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Toàn bộ dữ liệu (Liên kết, Tài khoản, Cửa hàng, Ghi chú, Việc cần làm và API Key) được lưu hoàn toàn cục bộ trong <strong className="text-[#1d1d1f] dark:text-white font-semibold">IndexedDB của trình duyệt</strong> - không gửi dữ liệu lên tài khoản đám mây. Bạn toàn quyền kiểm soát bằng cách <strong className="text-[#1d1d1f] dark:text-white font-semibold">Xuất / Nhập file <code>.buyobackup</code> hoặc Excel</strong> tại tab Sao lưu.
           Excel chỉ trao đổi văn bản và che nội dung, thẻ, nhắc việc của ghi chú có PIN; không ghi đè bản được bảo vệ hoặc bản có nguy cơ mất định dạng/tệp. Dùng tệp .buyobackup để sao lưu đầy đủ. </p>

          <div className="rounded-[16px] p-3.5 bg-white/70 dark:bg-black/30 flex items-center justify-between flex-wrap gap-2">
            <div className="text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7]">
              {isAutoSyncing
                ? 'Đang cập nhật snapshot an toàn cục bộ...'
                : lastAutoBackupTime
                ? `Cập nhật snapshot cục bộ gần nhất: ${lastAutoBackupTime.toLocaleTimeString('vi-VN')} (${lastAutoBackupTime.toLocaleDateString('vi-VN')})`
                : 'Bộ nhớ cục bộ IndexedDB đang hoạt động ổn định'}
            </div>
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFShieldFill size={18} className="text-[#34c759]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Quyền khóa lưu trữ bền vững
              </h3>
            </div>
            <div className={`apple-badge-base ${storageStatus.isPersisted ? 'apple-badge-success' : 'apple-badge-warning'}`}>
              {storageStatus.isPersisted ? <SFCheckmarkCircleFill size={12} /> : <SFClock size={12} />}
              <span>{storageStatus.isPersisted ? 'Đã kích hoạt bảo vệ' : 'Chưa bật bảo vệ'}</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Khi được kích hoạt, trình duyệt web (Chrome, Edge, Safari) cam kết không bao giờ tự ý dọn dẹp hoặc xóa dữ liệu của bạn ngay cả khi dung lượng ổ đĩa của máy tính bắt đầu đầy.
          </p>

          <div className="pt-2 flex items-center justify-between flex-wrap gap-3">
            <div className="text-[13px] text-[#555558] dark:text-[#a1a1a6]">
              Trạng thái hiện tại:{' '}
              <strong className={storageStatus.isPersisted ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                {storageStatus.isPersisted ? 'Bảo vệ kiên cố vĩnh viễn' : 'Chế độ lưu trữ thông thường'}
              </strong>
            </div>
            {!storageStatus.isPersisted && (
              <Button
                variant="glassProminent"
                size="sm"
                onClick={handleRequestPersistentStorage}
                disabled={isRequestingPersistence}
                icon={
                  isRequestingPersistence ? (
                    <SFArrowClockwise size={15} className="animate-spin text-white" />
                  ) : (
                    <SFShieldFill size={15} className="text-white" />
                  )
                }
                title="Yêu cầu trình duyệt cấp quyền khóa lưu trữ vĩnh viễn"
              >
                {isRequestingPersistence ? 'Đang bật…' : 'Bật bảo vệ'}
              </Button>
            )}
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFLock size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Khóa màn hình cục bộ
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <div className={`apple-badge-base ${isLockEnabled ? 'apple-badge-success' : 'apple-badge-neutral'}`}>
                {isLockEnabled ? <SFCheckmarkCircleFill size={12} /> : <SFLock size={12} />}
                <span>
                  {isLockEnabled
                    ? isPassphraseLock
                      ? 'Đã bật khóa Passphrase (AES-256)'
                      : 'Đã bật mã PIN bảo vệ (AES-256)'
                    : 'Chưa cài đặt khóa bảo vệ'}
                </span>
              </div>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Thiết lập <strong>mã PIN 6 số</strong> hoặc <strong>Passphrase (chữ &amp; số)</strong> để khóa màn hình và mã hóa mật mã kho bí mật cục bộ (API Key, SMTP, mật khẩu tài khoản). Khóa chính được bọc bằng <strong>AES-KW + PBKDF2-SHA256 (600.000 vòng)</strong> - không có mã mở khóa thì không thể giải mã dữ liệu ngay cả khi mở DevTools.
          </p>

          <div className="pt-2 flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <span className="text-[12.5px] text-[#555558] dark:text-[#a1a1a6] shrink-0">Tự động khóa sau:</span>
              <AppleListbox
                compact
                headerTitle="Thời gian tự động khóa"
                headerCountLabel="MỨC"
                disabled={!isLockEnabled}
                value={String(autoLockMinutes)}
                onChange={(val) => setAutoLockMinutes(Number(val))}
                options={[
                  { value: '0', label: 'Không tự khóa' },
                  { value: '5', label: '5 phút không hoạt động' },
                  { value: '15', label: '15 phút không hoạt động' },
                  { value: '30', label: '30 phút không hoạt động' },
                ]}
                triggerClassName="py-1.5 px-3 text-[12.5px] min-w-[200px]"
              />
            </div>

            <div className="relative z-10 flex items-center gap-2.5">
              {isLockEnabled ? (
                <>
                  <Button
                    type="button"
                    variant="glass"
                    size="sm"
                    onClick={() => {
                      setOldPinInput('');
                      setOldPinMismatch(false);
                      setVerifyOldPinIntent('change-pin');
                    }}
                    icon={<SFKey size={14} className="text-[#0071e3] dark:text-[#2997ff]" />}
                  >
                    Đổi PIN
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={openPinRemoveModal}
                    icon={<SFLockOpen size={14} />}
                  >
                    Gỡ PIN
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="glassProminent"
                  size="sm"
                  onClick={openPinSetupModal}
                  icon={<SFKey size={15} />}
                >
                  Cài mã PIN
                </Button>
              )}
            </div>
          </div>

          {isLockEnabled && (
            <div className="pt-3 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-between flex-wrap gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-medium text-[#1d1d1f] dark:text-white">
                    Mã khôi phục (Recovery Key)
                  </span>
                  <span
                    className={`apple-badge-base text-[11px] ${
                      recoveryKeyHash ? 'apple-badge-success' : 'apple-badge-warning'
                    }`}
                  >
                    {recoveryKeyHash ? 'Đã thiết lập' : 'Chưa tạo'}
                  </span>
                </div>
                <p className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6]">
                  Dùng để mở khóa an toàn khi quên mã PIN mà không phải xóa dữ liệu cục bộ.
                </p>
              </div>
              <Button
                variant="glass"
                size="sm"
                onClick={() => {
                  setOldPinInput('');
                  setOldPinMismatch(false);
                  setVerifyOldPinIntent('generate-recovery');
                }}
                icon={<SFShieldFill size={14} className="text-emerald-600 dark:text-emerald-400" />}
              >
                {recoveryKeyHash ? 'Tạo lại mã khôi phục' : 'Tạo mã khôi phục'}
              </Button>
            </div>
          )}
        </div>

        {/* Legal, Privacy & Analytics Consent Card */}
        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFCheckmarkShieldFill size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Pháp lý &amp; Quyền riêng tư
              </h3>
            </div>
            <div className="apple-badge-base apple-badge-neutral">
              <span>Tuân thủ Local-First</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Buyo là không gian làm việc và quản lý mua hàng (PO) nội bộ dành cho mọi doanh nghiệp theo kiến trúc Local-First - không thu thập hay lưu trữ dữ liệu vận hành, đơn hàng hay hồ sơ doanh nghiệp trên máy chủ trung tâm. Bạn có thể xem chi tiết Chính sách bảo mật, Điều khoản sử dụng hoặc tắt đo lường hiệu năng ẩn danh bất cứ lúc nào.
          </p>

          <div className="rounded-[16px] p-3.5 bg-black/[0.025] dark:bg-white/[0.04] flex items-center justify-between gap-4">
            <div className="space-y-0.5 min-w-0">
              <div className="text-[13px] font-medium text-[#1d1d1f] dark:text-white">
                Đo lường hiệu năng ẩn danh (Vercel Analytics)
              </div>
              <p className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6]">
                {isBrowserDntEnabled
                  ? 'Trình duyệt của bạn đang bật Do Not Track (DNT) - Buyo tự động tôn trọng và tắt hoàn toàn đo lường.'
                  : 'Chỉ ghi nhận lượt truy cập ẩn danh, không dùng cookie theo dõi và không gửi nội dung ghi chú hay khóa API.'}
              </p>
            </div>
            <AppleSwitch
              checked={!isBrowserDntEnabled && !analyticsOptOut}
              disabled={isBrowserDntEnabled}
              onChange={handleToggleAnalytics}
              title="Bật hoặc tắt đo lường hiệu năng ẩn danh"
            />
          </div>

          <div className="pt-1 flex items-center gap-2.5 flex-wrap">
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={() => setLegalModal('privacy')}
            >
              Chính sách bảo mật
            </Button>
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={() => setLegalModal('terms')}
            >
              Điều khoản sử dụng
            </Button>
          </div>
        </div>

        {/* Persistence Guidance Modal */}
        <AppleLiquidDialog
          isOpen={showPersistenceGuideModal}
          onClose={() => {
            setShowPersistenceGuideModal(false);
            setPersistenceDiagnostic(null);
          }}
          zIndex={10020}
          title="Kích hoạt khóa lưu trữ vĩnh viễn"
          contentClassName="w-full max-w-lg p-6 rounded-[24px] bg-white dark:bg-[#1c1c1e] shadow-2xl space-y-4"
        >
          <div className="flex items-center gap-3 text-[#1d1d1f] dark:text-white">
            <div className="w-11 h-11 rounded-2xl bg-[#0071e3]/10 dark:bg-[#2997ff]/15 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center">
              <SFBookmark size={20} />
            </div>
            <div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white">Kích hoạt khóa lưu trữ vĩnh viễn</h3>
              <p className="text-xs text-[#86868b] dark:text-[#a1a1a6]">Chính sách bảo mật trình duyệt Chrome / Edge / Safari</p>
            </div>
          </div>

          <p className="text-[13px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed">
            Trình duyệt yêu cầu website phải đạt một mức tin cậy tối thiểu trước khi tự động cấp quyền <strong>Lưu Trữ Kiên Cố (Persistent Storage)</strong> để tránh các trang web lạ lạm dụng ổ cứng:
          </p>

          <div className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#0071e3] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">1</span>
              <p className="text-[12.5px] text-[#1d1d1f] dark:text-white leading-normal">
                <strong>Đánh dấu trang (Bookmark):</strong> Nhấn phím <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-black/30 font-mono text-[11px] font-bold">Ctrl + D</kbd> (hoặc <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-black/30 font-mono text-[11px] font-bold">⌘ + D</kbd> trên Mac) để lưu địa chỉ web này vào thanh dấu trang. Đây là cách nhanh nhất để Chrome &amp; Edge duyệt quyền lưu vĩnh viễn 100%.
              </p>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#0071e3] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">2</span>
              <p className="text-[12.5px] text-[#1d1d1f] dark:text-white leading-normal">
                <strong>Không dùng chế độ Ẩn danh:</strong> Trình duyệt sẽ luôn cấm lưu trữ vĩnh viễn trong cửa sổ Incognito / Private Browsing.
              </p>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#0071e3] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">3</span>
              <div className="text-[12.5px] text-[#1d1d1f] dark:text-white leading-normal space-y-1">
                <p>
                  <strong>Cấp quyền Thông báo:</strong> Khi bạn cho phép nhận thông báo, trình duyệt Chrome &amp; Edge sẽ tự động nâng cấp quyền lưu trữ thành <strong>Vĩnh viễn</strong> ngay lập tức.
                </p>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-medium">
                  <span className="text-[#86868b] dark:text-[#a1a1a6]">Trạng thái Thông báo:</span>
                  <span
                    className={
                      getNotificationPermState() === 'granted'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : getNotificationPermState() === 'denied'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {getNotificationPermState() === 'granted'
                      ? 'Đã cấp quyền'
                      : getNotificationPermState() === 'denied'
                      ? 'Đang bị trình duyệt chặn'
                      : getNotificationPermState() === 'default'
                      ? 'Chưa cấp quyền'
                      : 'Không hỗ trợ'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#34c759] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">✓</span>
              <p className="text-[12.5px] text-emerald-600 dark:text-emerald-400 leading-normal">
                <strong>Gợi ý an toàn:</strong> Bạn nên xuất tệp sao lưu <code>.buyobackup</code> định kỳ ở tab Sao lưu để lưu dự phòng trên máy tính hoặc USB.
              </p>
            </div>
          </div>

          {persistenceDiagnostic && (
            <div
              role="status"
              className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 dark:bg-amber-400/12 text-[12px] text-amber-800 dark:text-amber-300 leading-relaxed"
            >
              {persistenceDiagnostic}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="glass"
              size="sm"
              onClick={() => {
                setShowPersistenceGuideModal(false);
                setPersistenceDiagnostic(null);
              }}
              className="rounded-full px-4 text-xs"
            >
              Đóng
            </Button>
            <Button
              variant="glassProminent"
              size="sm"
              disabled={isRequestingPersistence}
              onClick={handleGrantAndEnablePersistence}
              icon={isRequestingPersistence ? <SFArrowClockwise size={14} className="animate-spin text-white" /> : undefined}
            >
              {isRequestingPersistence
                ? 'Đang kiểm tra…'
                : persistenceDiagnostic
                ? 'Thử lại'
                : 'Cấp quyền & Bật'}
            </Button>
          </div>
        </AppleLiquidDialog>

        {/* PIN / Passphrase Setup Modal */}
        <AppleLiquidDialog
          isOpen={showPinSetupModal}
          onClose={() => {
            setShowPinSetupModal(false);
            setVerifiedOldSecret(null);
            setPinInput('');
            setPinConfirmInput('');
            setPinMismatch(false);
            setShowNewPassphrase(false);
            setShowConfirmPassphrase(false);
          }}
          zIndex={10020}
          title="Cài đặt khóa bảo vệ"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[380px] bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32)] p-6 text-center space-y-5 relative cursor-default ${
            pinMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (setupMode === 'pin') {
                const input = document.getElementById('settings-apple-pin-input') as HTMLInputElement | null;
                input?.focus();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-[15px] bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center mx-auto mb-2.5">
                <SFKey size={22} />
              </div>
              <h3 className="font-semibold text-[17px] tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-tight">
                {isLockEnabled ? 'Đổi khóa bảo vệ' : 'Cài khóa bảo vệ kho dữ liệu'}
              </h3>
              <p
                id="shield-pin-setup-status"
                role={pinMismatch ? 'alert' : undefined}
                aria-live="polite"
                className={`text-[12.5px] leading-snug min-h-[18px] ${
                  pinMismatch ? 'text-[#d70015] dark:text-[#ff453a] font-medium' : 'text-[#6e6e73] dark:text-[#a1a1a6]'
                }`}
              >
                {setupMode === 'passphrase'
                  ? pinMismatch
                    ? 'Mật khẩu xác nhận không khớp!'
                    : 'Đặt mật khẩu chữ & số (tối thiểu 8 ký tự - chống dò offline mạnh nhất)'
                  : pinInput.length < 6
                  ? 'Nhập mã PIN 6 số mới'
                  : pinMismatch
                  ? 'Mã xác nhận không khớp! Vui lòng nhập lại'
                  : 'Nhập lại mã PIN để xác nhận'}
              </p>
            </div>

            {/* Mode Switcher: Apple Spring Sliding Pill (PIN 6 số vs Passphrase) */}
            <LockModeSwitcher
              value={setupMode}
              onChange={(nextMode) => {
                setSetupMode(nextMode);
                setPinInput('');
                setPinConfirmInput('');
                setPinMismatch(false);
                setShowNewPassphrase(false);
                setShowConfirmPassphrase(false);
              }}
            />

            {setupMode === 'passphrase' ? (
              <form
                key="passphrase-form"
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (isBusyLockOp) return;
                  if (pinInput.length < 8) {
                    toast.error('Passphrase phải có tối thiểu 8 ký tự.');
                    return;
                  }
                  if (pinInput !== pinConfirmInput) {
                    setPinMismatch(true);
                    toast.error('Mật khẩu xác nhận không khớp!');
                    return;
                  }
                  setIsBusyLockOp(true);
                  try {
                    await setPin(pinInput, 'passphrase', verifiedOldSecret || undefined);
                    setShowPinSetupModal(false);
                    setVerifiedOldSecret(null);
                    setPinInput('');
                    setPinConfirmInput('');
                    setPinMismatch(false);
                    setShowNewPassphrase(false);
                    setShowConfirmPassphrase(false);
                    toast.success('🛡️ Đã mã hóa kho dữ liệu bằng Passphrase thành công!');
                  } catch (err: any) {
                    toast.error(err?.message || 'Không thể thiết lập Passphrase.');
                  } finally {
                    setIsBusyLockOp(false);
                  }
                }}
                className="space-y-3 text-left animate-in fade-in duration-popover"
              >
                <div className="relative flex items-center">
                  <input
                    type={showNewPassphrase ? 'text' : 'password'}
                    autoFocus
                    autoComplete="new-password"
                    aria-label="Passphrase mới"
                    aria-invalid={pinMismatch}
                    aria-describedby="shield-pin-setup-status"
                    value={pinInput}
                    onChange={(e) => {
                      setPinInput(e.target.value);
                      setPinMismatch(false);
                    }}
                    placeholder="Nhập Passphrase mới (≥ 8 ký tự)"
                    className="w-full pl-3.5 pr-12 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] overflow-hidden text-ellipsis bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] text-fm-textPrimary placeholder:text-[#86868b] dark:placeholder:text-[#98989f] apple-input-focus"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassphrase((v) => !v)}
                    className="absolute right-2 inset-y-0 my-auto w-8 h-8 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                    title={showNewPassphrase ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-label={showNewPassphrase ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showNewPassphrase ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
                  </button>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={showConfirmPassphrase ? 'text' : 'password'}
                    autoComplete="new-password"
                    aria-label="Xác nhận Passphrase mới"
                    aria-invalid={pinMismatch}
                    aria-describedby="shield-pin-setup-status"
                    value={pinConfirmInput}
                    onChange={(e) => {
                      setPinConfirmInput(e.target.value);
                      setPinMismatch(false);
                    }}
                    placeholder="Nhập lại Passphrase để xác nhận"
                    className="w-full pl-3.5 pr-12 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] overflow-hidden text-ellipsis bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] text-fm-textPrimary placeholder:text-[#86868b] dark:placeholder:text-[#98989f] apple-input-focus"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassphrase((v) => !v)}
                    className="absolute right-2 inset-y-0 my-auto w-8 h-8 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                    title={showConfirmPassphrase ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận'}
                    aria-label={showConfirmPassphrase ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận'}
                  >
                    {showConfirmPassphrase ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isBusyLockOp || pinInput.length < 8 || !pinConfirmInput}
                  className="fm-primary-pill-surface w-full py-2.5 rounded-full text-[13.5px] font-semibold tracking-[-0.01em] disabled:opacity-40 cursor-pointer active:scale-[0.98]"
                >
                  {isBusyLockOp ? 'Đang mã hóa kho...' : 'Lưu Passphrase & Mã hóa'}
                </button>
              </form>
            ) : (
              <>
                <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
                  {Array.from({ length: 6 }).map((_, i) => {
                    const isConfirming = pinInput.length === 6;
                    const currentVal = isConfirming ? pinConfirmInput : pinInput;
                    const isFilled = i < currentVal.length;
                    return (
                      <div
                        key={i}
                        className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-hover ${
                          pinMismatch
                            ? 'bg-rose-500 shadow-xs scale-110'
                            : isFilled
                            ? 'bg-[#0071e3] shadow-xs scale-110'
                            : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                        }`}
                      />
                    );
                  })}

                  <input
                    id="settings-apple-pin-input"
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoFocus
                    disabled={isBusyLockOp}
                    aria-label={pinInput.length < 6 ? 'Nhập mã PIN 6 số mới' : 'Xác nhận lại mã PIN 6 số'}
                    aria-invalid={pinMismatch}
                    aria-describedby="shield-pin-setup-status"
                    value={pinInput.length < 6 ? pinInput : pinConfirmInput}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setShowPinSetupModal(false);
                        setVerifiedOldSecret(null);
                        setPinInput('');
                        setPinConfirmInput('');
                        setPinMismatch(false);
                        return;
                      }
                      if (e.key === 'Backspace' && pinInput.length === 6 && pinConfirmInput.length === 0) {
                        e.preventDefault();
                        setPinInput((prev) => prev.slice(0, -1));
                        setPinMismatch(false);
                      }
                    }}
                    onChange={async (e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                      setPinMismatch(false);
                      if (pinInput.length < 6) {
                        setPinInput(digits);
                      } else {
                        setPinConfirmInput(digits);
                        if (digits.length === 6) {
                          if (digits === pinInput) {
                            setIsBusyLockOp(true);
                            try {
                              await setPin(pinInput, 'pin', verifiedOldSecret || undefined);
                              setShowPinSetupModal(false);
                              setVerifiedOldSecret(null);
                              setPinInput('');
                              setPinConfirmInput('');
                              setPinMismatch(false);
                              toast.success('🛡️ Đã cài đặt mã PIN & mã hóa kho dữ liệu thành công!');
                            } catch (err: any) {
                              toast.error(err?.message || 'Không thể thiết lập mã PIN.');
                            } finally {
                              setIsBusyLockOp(false);
                            }
                          } else {
                            setPinMismatch(true);
                            toast.error('Mã xác nhận không khớp! Đang làm mới...', { id: 'pin-mismatch' });
                            if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
                            pinTimerRef.current = setTimeout(() => {
                              pinTimerRef.current = null;
                              setPinConfirmInput('');
                              setPinMismatch(false);
                              const input = document.getElementById('settings-apple-pin-input') as HTMLInputElement | null;
                              input?.focus();
                            }, 500);
                          }
                        }
                      }
                    }}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </div>

                <div className="flex items-center justify-center">
                  <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#86868b] dark:text-[#a1a1a6]">
                    {isBusyLockOp
                      ? 'Đang mã hóa kho bí mật...'
                      : pinInput.length < 6
                      ? 'Bước 1/2: Đặt PIN mới'
                      : 'Bước 2/2: Xác nhận lại PIN'}
                  </span>
                </div>
              </>
            )}

            <div className="flex items-center justify-end w-full pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                disabled={isBusyLockOp}
                onClick={() => {
                  setShowPinSetupModal(false);
                  setVerifiedOldSecret(null);
                  setPinInput('');
                  setPinConfirmInput('');
                  setPinMismatch(false);
                  setShowNewPassphrase(false);
                  setShowConfirmPassphrase(false);
                }}
                className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>

        {/* Remove PIN / Passphrase Modal */}
        <AppleLiquidDialog
          isOpen={showPinRemoveModal}
          onClose={() => {
            setShowPinRemoveModal(false);
            setPinRemoveInput('');
            setPinRemoveMismatch(false);
            setShowRemovePassphrase(false);
          }}
          zIndex={10025}
          title="Gỡ bỏ khóa bảo vệ"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[360px] bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32)] p-6 text-center space-y-5 relative cursor-default ${
            pinRemoveMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!isPassphraseLock) {
                const input = document.getElementById('settings-apple-pin-remove-input') as HTMLInputElement | null;
                input?.focus();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-[15px] bg-[#ff3b30]/[0.12] dark:bg-[#ff453a]/[0.18] text-[#ff3b30] dark:text-[#ff453a] flex items-center justify-center mx-auto mb-2.5">
                <SFLockOpen size={22} />
              </div>
              <h3 className="font-semibold text-[17px] tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-tight">
                {isPassphraseLock ? 'Xác nhận gỡ Passphrase' : 'Xác nhận gỡ mã PIN'}
              </h3>
              <p
                id="shield-pin-remove-status"
                role={pinRemoveMismatch ? 'alert' : undefined}
                aria-live="polite"
                className={`text-[12.5px] leading-snug min-h-[18px] ${
                  pinRemoveMismatch ? 'text-[#d70015] dark:text-[#ff453a] font-medium' : 'text-[#6e6e73] dark:text-[#a1a1a6]'
                }`}
              >
                {pinRemoveMismatch
                  ? `${isPassphraseLock ? 'Passphrase' : 'Mã PIN'} không đúng! Vui lòng thử lại`
                  : isPassphraseLock
                  ? 'Nhập Passphrase hiện tại để tắt bảo vệ'
                  : 'Nhập mã PIN 6 số hiện tại để tắt bảo vệ'}
              </p>
            </div>

            {isPassphraseLock ? (
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!pinRemoveInput || isBusyLockOp) return;
                  setIsBusyLockOp(true);
                  try {
                    const ok = await disableLock(pinRemoveInput);
                    if (ok) {
                      toast.success('🛡️ Đã gỡ bỏ khóa bảo vệ thành công!');
                      setShowPinRemoveModal(false);
                      setPinRemoveInput('');
                      setPinRemoveMismatch(false);
                      setShowRemovePassphrase(false);
                    } else {
                      setPinRemoveMismatch(true);
                      toast.error('Passphrase không chính xác!', { id: 'pin-remove-fail' });
                    }
                  } catch {
                    toast.error('Chưa thể cập nhật khóa kho dữ liệu. Dữ liệu được giữ nguyên; vui lòng thử lại.');
                  } finally {
                    setIsBusyLockOp(false);
                  }
                }}
                className="space-y-3"
              >
                <div className="relative flex items-center">
                  <input
                    id="settings-apple-pin-remove-input"
                    type={showRemovePassphrase ? 'text' : 'password'}
                    autoFocus
                    autoComplete="current-password"
                    aria-label="Passphrase hiện tại để gỡ khóa"
                    aria-invalid={pinRemoveMismatch}
                    aria-describedby="shield-pin-remove-status"
                    value={pinRemoveInput}
                    onChange={(e) => {
                      setPinRemoveInput(e.target.value);
                      setPinRemoveMismatch(false);
                    }}
                    placeholder="Nhập Passphrase hiện tại..."
                    className="w-full pl-3.5 pr-12 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] overflow-hidden text-ellipsis bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] text-fm-textPrimary placeholder:text-[#86868b] dark:placeholder:text-[#98989f] apple-input-focus"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRemovePassphrase((v) => !v)}
                    className="absolute right-2 inset-y-0 my-auto w-8 h-8 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                    title={showRemovePassphrase ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-label={showRemovePassphrase ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showRemovePassphrase ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isBusyLockOp || !pinRemoveInput}
                  className="fm-danger-pill-surface w-full py-2.5 rounded-full text-[13.5px] font-semibold tracking-[-0.01em] disabled:opacity-40 cursor-pointer active:scale-[0.98]"
                >
                  {isBusyLockOp ? 'Đang xử lý...' : 'Xác nhận gỡ khóa'}
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
                {Array.from({ length: 6 }).map((_, i) => {
                  const isFilled = i < pinRemoveInput.length;
                  return (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-hover ${
                        pinRemoveMismatch
                          ? 'bg-rose-500 shadow-xs scale-110'
                          : isFilled
                          ? 'bg-[#0071e3] shadow-xs scale-110'
                          : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                      }`}
                    />
                  );
                })}

                <input
                  id="settings-apple-pin-remove-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoFocus
                  disabled={isBusyLockOp}
                  aria-label="Nhập mã PIN 6 số hiện tại để gỡ khóa"
                  aria-invalid={pinRemoveMismatch}
                  aria-describedby="shield-pin-remove-status"
                  value={pinRemoveInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setShowPinRemoveModal(false);
                      setPinRemoveInput('');
                      setPinRemoveMismatch(false);
                    }
                  }}
                  onChange={async (e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setPinRemoveInput(digits);
                    setPinRemoveMismatch(false);
                    if (digits.length === 6) {
                      setIsBusyLockOp(true);
                      try {
                        const ok = await disableLock(digits);
                        if (ok) {
                          toast.success('🛡️ Đã gỡ bỏ khóa bảo vệ mã PIN thành công!');
                          setShowPinRemoveModal(false);
                          setPinRemoveInput('');
                          setPinRemoveMismatch(false);
                        } else {
                          setPinRemoveMismatch(true);
                          toast.error('Mã PIN không chính xác! Đang làm mới...', { id: 'pin-remove-fail' });
                          if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
                          pinTimerRef.current = setTimeout(() => {
                            pinTimerRef.current = null;
                            setPinRemoveInput('');
                            setPinRemoveMismatch(false);
                            const input = document.getElementById('settings-apple-pin-remove-input') as HTMLInputElement | null;
                            input?.focus();
                          }, 600);
                        }
                      } catch {
                    toast.error('Chưa thể cập nhật khóa kho dữ liệu. Dữ liệu được giữ nguyên; vui lòng thử lại.');
                  } finally {
                        setIsBusyLockOp(false);
                      }
                    }
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
              </div>
            )}

            <div className="flex items-center justify-end pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                disabled={isBusyLockOp}
                onClick={() => {
                  setShowPinRemoveModal(false);
                  setPinRemoveInput('');
                  setPinRemoveMismatch(false);
                  setShowRemovePassphrase(false);
                }}
                className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>

        {/* Verify Current PIN / Passphrase Modal (required before Change Lock or Generate Recovery Key) */}
        <AppleLiquidDialog
          isOpen={verifyOldPinIntent !== null}
          onClose={() => {
            setVerifyOldPinIntent(null);
            setOldPinInput('');
            setOldPinMismatch(false);
            setShowVerifyOldPassphrase(false);
          }}
          zIndex={10025}
          title="Xác thực mã bảo vệ hiện tại"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[360px] bg-white dark:bg-[#1c1c1e] rounded-[28px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32)] p-6 text-center space-y-5 relative cursor-default ${
            oldPinMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!isPassphraseLock) {
                const input = document.getElementById('settings-apple-pin-verify-old-input') as HTMLInputElement | null;
                input?.focus();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-[15px] bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center mx-auto mb-2.5">
                <SFKey size={22} />
              </div>
              <h3 className="font-semibold text-[17px] tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-tight">
                {isPassphraseLock ? 'Xác thực Passphrase hiện tại' : 'Xác thực mã PIN hiện tại'}
              </h3>
              <p
                id="shield-pin-verify-old-status"
                role={oldPinMismatch ? 'alert' : undefined}
                aria-live="polite"
                className={`text-[12.5px] leading-snug min-h-[18px] ${
                  oldPinMismatch ? 'text-[#d70015] dark:text-[#ff453a] font-medium' : 'text-[#6e6e73] dark:text-[#a1a1a6]'
                }`}
              >
                {oldPinMismatch
                  ? `${isPassphraseLock ? 'Passphrase' : 'Mã PIN'} hiện tại không đúng! Vui lòng thử lại`
                  : verifyOldPinIntent === 'generate-recovery'
                  ? `Nhập ${isPassphraseLock ? 'Passphrase' : 'mã PIN 6 số'} hiện tại để tạo mã khôi phục`
                  : `Nhập ${isPassphraseLock ? 'Passphrase' : 'mã PIN 6 số'} hiện tại trước khi đổi khóa mới`}
              </p>
            </div>

            {isPassphraseLock ? (
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!oldPinInput || isBusyLockOp) return;
                  setIsBusyLockOp(true);
                  try {
                    const ok = await verifyPin(oldPinInput);
                    if (ok) {
                      const intent = verifyOldPinIntent;
                      const currentSecret = oldPinInput;
                      setVerifyOldPinIntent(null);
                      setOldPinInput('');
                      setOldPinMismatch(false);
                      setShowVerifyOldPassphrase(false);
                      if (intent === 'change-pin') {
                        setVerifiedOldSecret(currentSecret);
                        setSetupMode(lockMode);
                        setPinInput('');
                        setPinConfirmInput('');
                        setPinMismatch(false);
                        setShowNewPassphrase(false);
                        setShowConfirmPassphrase(false);
                        setShowPinSetupModal(true);
                      } else if (intent === 'generate-recovery') {
                        const newKey = await generateRecoveryKey(currentSecret);
                        setGeneratedRecoveryKey(newKey);
                        toast.success('🛡️ Đã tạo mã khôi phục mới & bọc khóa kho. Hãy lưu lại ở nơi an toàn!');
                      }
                    } else {
                      setOldPinMismatch(true);
                      toast.error('Passphrase hiện tại không chính xác!', { id: 'pin-verify-old-fail' });
                    }
                  } catch (err: any) {
                    toast.error(err?.message || 'Lỗi xác thực.');
                  } finally {
                    setIsBusyLockOp(false);
                  }
                }}
                className="space-y-3"
              >
                <div className="relative flex items-center">
                  <input
                    id="settings-apple-pin-verify-old-input"
                    type={showVerifyOldPassphrase ? 'text' : 'password'}
                    autoFocus
                    autoComplete="current-password"
                    aria-label="Passphrase hiện tại"
                    aria-invalid={oldPinMismatch}
                    aria-describedby="shield-pin-verify-old-status"
                    value={oldPinInput}
                    onChange={(e) => {
                      setOldPinInput(e.target.value);
                      setOldPinMismatch(false);
                    }}
                    placeholder="Nhập Passphrase hiện tại..."
                    className="w-full pl-3.5 pr-12 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] overflow-hidden text-ellipsis bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] text-fm-textPrimary placeholder:text-[#86868b] dark:placeholder:text-[#98989f] apple-input-focus"
                  />
                  <button
                    type="button"
                    onClick={() => setShowVerifyOldPassphrase((v) => !v)}
                    className="absolute right-2 inset-y-0 my-auto w-8 h-8 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                    title={showVerifyOldPassphrase ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-label={showVerifyOldPassphrase ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showVerifyOldPassphrase ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isBusyLockOp || !oldPinInput}
                  className="fm-primary-pill-surface w-full py-2.5 rounded-full text-[13.5px] font-semibold tracking-[-0.01em] disabled:opacity-40 cursor-pointer active:scale-[0.98]"
                >
                  {isBusyLockOp ? 'Đang xác thực...' : 'Tiếp tục'}
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
                {Array.from({ length: 6 }).map((_, i) => {
                  const isFilled = i < oldPinInput.length;
                  return (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-hover ${
                        oldPinMismatch
                          ? 'bg-rose-500 shadow-xs scale-110'
                          : isFilled
                          ? 'bg-[#0071e3] shadow-xs scale-110'
                          : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                      }`}
                    />
                  );
                })}

                <input
                  id="settings-apple-pin-verify-old-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoFocus
                  disabled={isBusyLockOp}
                  aria-label="Nhập mã PIN 6 số hiện tại"
                  aria-invalid={oldPinMismatch}
                  aria-describedby="shield-pin-verify-old-status"
                  value={oldPinInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setVerifyOldPinIntent(null);
                      setOldPinInput('');
                      setOldPinMismatch(false);
                    }
                  }}
                  onChange={async (e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setOldPinInput(digits);
                    setOldPinMismatch(false);
                    if (digits.length === 6) {
                      setIsBusyLockOp(true);
                      try {
                        const ok = await verifyPin(digits);
                        if (ok) {
                          const intent = verifyOldPinIntent;
                          setVerifyOldPinIntent(null);
                          setOldPinInput('');
                          setOldPinMismatch(false);
                          if (intent === 'change-pin') {
                            setVerifiedOldSecret(digits);
                            setSetupMode(lockMode);
                            setPinInput('');
                            setPinConfirmInput('');
                            setPinMismatch(false);
                            setShowPinSetupModal(true);
                          } else if (intent === 'generate-recovery') {
                            const newKey = await generateRecoveryKey(digits);
                            setGeneratedRecoveryKey(newKey);
                            toast.success('🛡️ Đã tạo Mã Khôi Phục mới & bọc khóa kho. Hãy lưu lại ở nơi an toàn!');
                          }
                        } else {
                          setOldPinMismatch(true);
                          toast.error('Mã PIN hiện tại không chính xác!', { id: 'pin-verify-old-fail' });
                          if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
                          pinTimerRef.current = setTimeout(() => {
                            pinTimerRef.current = null;
                            setOldPinInput('');
                            setOldPinMismatch(false);
                            const input = document.getElementById('settings-apple-pin-verify-old-input') as HTMLInputElement | null;
                            input?.focus();
                          }, 600);
                        }
                      } catch (err: any) {
                        toast.error(err?.message || 'Lỗi xác thực mã PIN.');
                      } finally {
                        setIsBusyLockOp(false);
                      }
                    }
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
              </div>
            )}

            <div className="flex items-center justify-end pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                disabled={isBusyLockOp}
                onClick={() => {
                  setVerifyOldPinIntent(null);
                  setOldPinInput('');
                  setOldPinMismatch(false);
                  setShowVerifyOldPassphrase(false);
                }}
                className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>

        {/* One-time Recovery Key Display Modal */}
        <AppleLiquidDialog
          isOpen={Boolean(generatedRecoveryKey)}
          onClose={() => setGeneratedRecoveryKey(null)}
          zIndex={10030}
          title="Mã khôi phục khẩn cấp (Recovery Key)"
          overlayClassName="p-4"
          contentClassName="w-full max-w-[420px] p-6 rounded-[28px] bg-white dark:bg-[#1c1c1e] shadow-[0_24px_60px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.72),0_2px_8px_rgba(0,0,0,0.32)] space-y-5"
        >
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-[14px] bg-[#0071e3]/[0.12] dark:bg-[#0a84ff]/[0.18] text-[#0071e3] dark:text-[#409cff] flex items-center justify-center shrink-0">
              <SFKey size={20} />
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="font-semibold text-[17px] tracking-[-0.02em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-tight">
                Lưu mã khôi phục của bạn
              </h3>
              <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
                Mã này chỉ hiển thị <strong className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">duy nhất một lần</strong> và chỉ được lưu dưới dạng hàm băm PBKDF2-SHA256. Nếu quên mật khẩu, bạn có thể dùng mã này để mở khóa mà không mất dữ liệu.
              </p>
            </div>
          </div>

          <div className="px-4 py-4 rounded-[16px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-center">
            <code className="text-[15.5px] font-mono font-semibold tracking-[0.06em] tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] select-all">
              {generatedRecoveryKey}
            </code>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              onClick={async () => {
                if (!generatedRecoveryKey) return;
                const copied = await copySensitiveToClipboard(generatedRecoveryKey);
                if (copied) {
                  toast.success('Đã sao chép mã khôi phục vào clipboard! Bộ nhớ tạm sẽ tự xóa sau 45 giây.');
                } else {
                  toast.error('Không thể tự động sao chép. Vui lòng bôi đen và copy thủ công.');
                }
              }}
              className="liquid-lens-pill px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer active:scale-95"
            >
              Sao chép mã
            </button>
            <button
              type="button"
              onClick={() => setGeneratedRecoveryKey(null)}
              className="fm-primary-pill-surface px-4 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] cursor-pointer active:scale-95"
            >
              Tôi đã lưu an toàn
            </button>
          </div>
        </AppleLiquidDialog>

        {/* Privacy Policy & Terms of Service Modal */}
        <AppleLiquidDialog
          isOpen={legalModal !== null}
          onClose={() => setLegalModal(null)}
          zIndex={10030}
          title={legalModal === 'privacy' ? 'Chính sách bảo mật' : 'Điều khoản sử dụng'}
          overlayClassName="p-4"
          contentClassName="w-full max-w-lg max-h-[82dvh] overflow-y-auto p-6 rounded-[24px] bg-white dark:bg-[#1c1c1e] shadow-2xl space-y-4"
        >
          {legalModal === 'privacy' ? (
            <div className="space-y-3 text-[13px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed">
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Chính sách bảo mật Buyo
              </h3>
              <p className="text-[11.5px] text-[#86868b] dark:text-[#98989d]">
                Cập nhật lần cuối: 01/01/2027 • Áp dụng cho toàn bộ người dùng và doanh nghiệp sử dụng Buyo
              </p>
              <p>Giao diện ưu tiên phông chữ hệ thống hoặc Inter Variable được lưu cùng ứng dụng (SIL OFL 1.1), không tải phông chữ từ CDN bên thứ ba khi sử dụng.</p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">1. Kiến trúc 100% Local-First:</strong> Toàn bộ dữ liệu tác nghiệp của doanh nghiệp, gồm Links, Tài khoản phần mềm, Danh bạ cửa hàng/chi nhánh, Đơn mua hàng (PO) cùng tệp PDF/ảnh gốc, Thư mục Dự án PO (<code>po_folders</code>), Ghi chú định dạng đầy đủ, Việc cần làm, Hồ sơ doanh nghiệp (Logo, Tên công ty, MST, Địa chỉ thuế, Người đại diện, SĐT) và khóa bí mật (API Key, SMTP), được lưu trực tiếp trong IndexedDB / bộ nhớ cục bộ trên thiết bị của bạn và mã hóa AES-GCM-256 tại thiết bị.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">2. Quyền Camera và Microphone:</strong> Tính năng Chụp hình trong Ghi chú nhanh chỉ xử lý và lưu ảnh 100% cục bộ trên thiết bị (IndexedDB), không tải lên máy chủ Buyo. Lưới 3×3 và nền trắng trợ sáng toàn màn hình app chỉ dùng xem trước, không điều chỉnh độ sáng phần cứng; đèn/flash phần cứng chỉ bật khi thiết bị hỗ trợ và bạn chọn. Ảnh dùng nguồn camera thực, tự tăng nét nhẹ cục bộ cho khung phù hợp đến 4,2 MP, giữ ảnh độ phân giải cao nguyên gốc khi có thể, không sử dụng AI bên ngoài hoặc tạo chi tiết giả. BuyoBooth Studio chụp 3/4/6 khung camera mới theo đếm ngược 2/3/5/8/10 giây ngoài vùng ảnh xem trước; flash tự động tùy chọn dùng nháy màn hình trước hoặc flash/đèn phần cứng sau nếu hỗ trợ, giới hạn 4,2 MP cho 3 ảnh hoặc 3,5 MP cho 4/6 ảnh, 6 MB mỗi khung, tạo 14 bố cục, 23 khung vector trang trí và 34 màu phim hoàn toàn cục bộ; ngắt camera sau khung cuối trước khi chuẩn bị xem lại; bản xem trước phản hồi nhanh và tự nâng nét có giới hạn từ khung gốc trong RAM; tác vụ xem trước dừng trước khi xuất, không mã hóa JPEG khi đổi mẫu; chỉ xuất ảnh độ phân giải đầy đủ khi người dùng xác nhận; Web Worker xử lý từng vùng ảnh có giới hạn khi được hỗ trợ. Camera thường có hẹn giờ có thể hủy, bộ lọc màu cục bộ; chuyển Camera / BuyoBooth không tái mở luồng. Các khung đã chụp được giữ khi một khung lỗi để tiếp tục đúng vị trí. Giải mã và xử lý ảnh có thể thực hiện bằng Web Worker khi trình duyệt hỗ trợ. Các khung ảnh và ảnh xem trước tạm chỉ giữ trong RAM để đổi mẫu, được giải phóng khi chụp lại hoặc đóng; chỉ lưu ảnh ghép JPEG sau xác nhận, tối đa 10 MP/cạnh 3839 px/15 MB. Ảnh mới trong ghi chú hiển thị HD tối đa 1280×720 (ảnh dọc 720×1280), giữ tỷ lệ. Khi bản xem trước khác nguồn, ảnh gốc được lưu cục bộ riêng trong IndexedDB, liên kết bằng ID, kích thước và SHA-256, ghi cùng giao dịch lưu Note. Tải về dùng đúng ảnh gốc; OCR tự động dùng HD, Quét lại dùng ảnh gốc qua URL cục bộ tạm thời khi có; ảnh gốc đã bỏ tham chiếu có thể được giữ và xuất trong bản sao lưu đầy đủ để tránh xóa nhầm dữ liệu dùng chung. Cần bản sao lưu đầy đủ kèm tệp đính kèm để phục hồi ảnh gốc. Bản sao lưu đầy đủ kiểm chứng liên kết ảnh/tệp gốc với dữ liệu nhị phân thực; thiếu hoặc sai liên kết sẽ chặn báo thành công. Bản nhẹ có thể phục hồi dữ liệu sẵn có và sẽ cảnh báo khi thiếu nguồn. Xung đột định danh tệp khác byte không ghi đè tệp đã lưu. Nhập sao lưu mã hóa chỉ ghi khi giải mã thành công; tránh gửi lặp thao tác nhập trong khi đang xử lý. Tệp PO trống/không hợp lệ hoặc bản sửa đổi thiếu xác minh không được phép ghi đè đơn và tệp gốc đang có. Thông báo trạng thái thường không chặn thao tác phía dưới; thông báo có nút hành động vẫn tương tác. Không thêm quyền hoặc gửi ảnh ra máy chủ. Cân bằng sáng/màu tự động có giới hạn, giảm nhiễu độ sáng/màu nhẹ theo vùng tương đồng, tăng nét có giới hạn và làm mịn nhẹ vùng tông da camera trước; không nhận diện khuôn mặt, không tạo chi tiết giả hoặc gửi ảnh ra ngoài. Kho mã hóa không tự tạo khóa thay thế khi có lỗi đọc khóa gốc hoặc dữ liệu mã hóa còn tồn tại; chuyển khóa có cơ chế phục hồi và cần đóng các cửa sổ Buyo khác. Khi đổi PIN/Passphrase bị gián đoạn, kiểu mở khóa được đồng bộ với khóa đã ghi thực tế khi mở lại Buyo. Đổi màu, nền hoặc ghim ghi chú không thay đổi PIN đã lưu; đổi/gỡ PIN xác thực trạng thái khóa của đúng ghi chú, chỉ báo thành công sau khi lưu. Ghi chú ở nhiều tab tự đồng bộ bản đã lưu; nếu cùng sửa một trường trên bản cũ, app chặn ghi đè và báo bản nháp chưa lưu. Hãy sao chép bản nháp đang hiển thị trước khi tải lại để đối chiếu. Khi mã PIN thay đổi, phiên mở khóa cũ không còn hiệu lực. Tính năng Chuyển giọng nói thành văn bản (Talk-to-Text, được cấp quyền <code>microphone=(self)</code>) sử dụng Web Speech API của trình duyệt (có thể sử dụng dịch vụ nhận dạng của trình duyệt hoặc hệ điều hành) hoặc gửi âm thanh 64 kbps không lưu trạng thái (stateless) qua <code>/api/ai/transcribe-audio</code> tới nhà cung cấp AI hỗ trợ giọng nói mà bạn cấu hình (Groq Whisper, OpenAI Whisper hoặc Google Gemini Flash), tuyệt đối không lưu trữ, tạo bộ nhớ đệm hay ghi nhật ký tệp ghi âm trên máy chủ. Khi hủy hoặc chuyển/khóa ghi chú, Buyo ngắt phiên micro/camera liên quan và bỏ qua kết quả nhận diện cũ; đoạn AI chưa gửi sẽ không tự tải lên. Yêu cầu đã chuyển tới nhà cung cấp không thể thu hồi bằng thao tác Hủy. Khi AI lỗi có thể giữ bản ghi trong RAM tối đa 5 phút để bạn chủ động thử lại hoặc bỏ; bản ghi tạm bị xóa khi đóng, đổi hoặc khóa ghi chú, không tự gửi lại yêu cầu chưa xác định kết quả.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">3. Neural OCR cục bộ, AI đa nhà cung cấp &amp; Bảo vệ SSRF (Stateless):</strong> Với khóa Google dạng AQ, Buyo ưu tiên Gemini Developer API; Vertex AI Express chỉ được thử sau phản hồi từ chối rõ ràng của cùng nhà cung cấp, không tự gửi lại yêu cầu khi kết quả chưa xác định hoặc hết hạn mức. Các tệp PO PDF thuần văn bản và Live Text OCR mặc định được xử lý cục bộ. Live Text ưu tiên <code>Tesseract.js</code> WASM với <code>vie+eng</code>, quét chữ sáng/tối khi cần, tối đa 3 vùng nhỏ nền tối và tối đa 6 vùng chữ mờ nền sáng và tối đa 32 từ ngắn đứng riêng được kiểm tra hai biến thể pixel gốc trên thiết bị; chỉ sửa dấu theo kết quả khớp chữ và vị trí, không suy đoán số/định danh. Ảnh tối và chữ mờ có thể được quét hai lượt chuẩn hóa ánh sáng cục bộ, chỉ bổ sung từ có kết quả và vị trí khớp nhau; Buyo báo vùng chưa đọc đủ hoặc cách đọc mâu thuẫn. Kết quả quét bổ sung chưa hoàn tất không được lưu làm cache hoàn chỉnh; gợi ý gọi điện từ OCR chỉ xuất hiện khi có ngữ cảnh và độ tin cậy phù hợp. Web Worker <code>onnxruntime-web</code> tại <code>/ocr/ort/</code> (cache <code>buyo-neural-ocr-models-v2</code>) chỉ được bật khi mô hình/từ điển đạt kiểm tra năng lực tiếng Việt. Từ điển được kiểm tra trước khi khởi tạo runtime WASM; phép thử magic header chỉ đọc phần đầu và không lưu cache tệp thiếu. Ghi chú cũ có PIN không được tự tách thành bản ghi không bảo vệ; việc đọc PO không sửa bản ghi gốc. Quét nền và cache v24 không gửi ảnh hoặc văn bản nhận dạng tới nhà cung cấp AI. Chỉ khi bạn chủ động chọn Gửi ảnh đến AI hoặc Gửi chữ sửa dấu, ảnh đã chọn hoặc các dòng văn bản chưa chắc chắn mới được chuyển tiếp tới nhà cung cấp tương ứng; vùng chữ AI ước lượng không ghi đè vùng chữ cục bộ. Khi bạn xác minh khóa API và danh sách model (<code>/api/ai/discover-key</code>), khóa có tiền tố rõ ràng chỉ được gửi tới nhà cung cấp tương ứng; khóa mơ hồ yêu cầu chọn nhà cung cấp trước khi truyền khóa. Việc xác minh một số model có thể sử dụng hạn mức API. Khi bạn tinh chỉnh dấu tiếng Việt chỉ bằng mảng văn bản JSON (<code>/api/ai/refine-ocr-lines</code>, không gửi ảnh), hoặc chủ động kích hoạt Trợ lý AI, bóc tách PO từ ảnh hay Talk-to-Text AI, yêu cầu được chuyển tiếp phi trạng thái tới nhà cung cấp bạn chọn trong 27 nhà cung cấp tích hợp (Google Gemini 4 Helium, OpenAI, Anthropic Claude, OpenRouter, Groq, DeepSeek, Qwen, Moonshot, SiliconFlow, GitHub Models, Replicate, Chutes, Voyage... kèm vùng Global/CN cho phép sẵn và Endpoint tùy chỉnh HTTPS công khai chống SSRF), tuyệt đối không lưu trữ nội dung, tệp chứng từ hay khóa API trên máy chủ Buyo. Endpoint cục bộ như Ollama / LM Studio (<code>http://localhost</code>) không được chuyển tiếp qua máy chủ; CSP production HTTPS hiện không cho phép kết nối HTTP loopback. Bản xem trước tệp Office được xử lý cục bộ chỉ đọc, không chạy macro; bộ nhớ tạm Excel/Word có giới hạn trong phiên, không đưa vào sao lưu. Ảnh không thể giải mã an toàn hoặc SVG được giữ ở dạng tải tệp gốc; thao tác chỉnh sửa không ghi đè các ảnh khác. Gợi ý nhập chữ và tay nắm chỉnh sửa chỉ hiển thị trên giao diện, không được lưu vào nội dung ảnh. Hiệu ứng chuyển động, cuộn thanh chọn và thu gọn giao diện chỉ xử lý trên thiết bị, không thêm lưu trữ, quyền truy cập hoặc yêu cầu mạng. Kiểu chữ và nền chip lọc đang chọn, hiệu ứng hình tròn sáng/tối chỉ giữ ảnh chụp giao diện cũ cục bộ, giao diện mới vẫn nhận thao tác, lớp vòng sáng dự phòng trong suốt; điều chỉnh viewport bàn phím trên thiết bị cảm ứng không thêm quyền truy cập, hiệu ứng xóa ảnh/tệp bay khỏi mép cửa sổ sau khi ghi thành công, và vị trí nút điều khiển sidebar và biểu tượng quay của thông báo cập nhật chỉ thay đổi giao diện cục bộ. Khi có ghi chú khóa PIN, xuất bản sao lưu thủ công bắt buộc mã hóa toàn bộ nội dung; bản gương tự động loại nội dung, ảnh, thẻ, PIN và thông tin nhắc việc của ghi chú khóa. Nhập bản đã che không ghi đè ghi chú/tệp thực cùng ID; giao dịch nhập hoặc hoàn tác kiểm tra thay đổi đồng thời của bản ghi trước khi ghi. Danh sách bản chụp đọc metadata từng bản, không gom mọi payload mã hóa vào bộ nhớ. Lưu ghi chú kiểm tra bản ghi IndexedDB gốc và từ chối khi không đọc được, đã xóa hoặc có xung đột trong giao dịch; chuyển đổi ghi chú cũ xử lý nguyên tử và giữ nguyên ghi chú được bảo vệ. Tìm kiếm và lọc nhanh Notes chạy trong bộ nhớ thiết bị; nội dung, thẻ, tên tệp và nhắc việc của ghi chú đang khóa không tham gia tìm kiếm/lọc cho đến khi mở khóa, và nội dung ghi chú có bảo vệ không được lưu trong bộ nhớ đệm tìm kiếm. Chuyển và hoàn tác thư mục PO kiểm tra bản ghi đã lưu, giữ nguyên cả nhóm khi có xung đột hoặc thư mục mất; xác nhận giao nhận chỉ sau giao dịch lưu thành công. Bộ lọc cột PO, tìm kiếm số PO và khoảng ngày chỉ thay đổi cách hiển thị trên thiết bị; đặt lại bộ lọc không xóa hoặc sửa đơn hàng.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">4. Thông báo Email SMTP thông minh:</strong> Hệ thống hỗ trợ 7 mẫu thông báo chuẩn Apple Mail có hỗ trợ chế độ tối (quá hạn khẩn, sắp đến hạn, bản tin tổng hợp, ghi chú, cảnh báo PO, bảo mật &amp; sao lưu và kiểm tra kết nối SMTP; có thể kèm tên Thư mục Dự án PO nếu đã phân loại). Email được gửi trực tiếp phi trạng thái qua máy chủ SMTP do bạn tự cấu hình mà không lưu lại thông tin đăng nhập SMTP hay nội dung thư trên máy chủ Buyo.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">5. Quyền riêng tư &amp; Toàn quyền sở hữu dữ liệu:</strong> Buyo không bán dữ liệu, không đặt cookie quảng cáo và luôn tôn trọng tín hiệu <code>Do Not Track</code> cũng như công tắc tắt đo lường ẩn danh tại mục Bảo mật. Bạn toàn quyền xuất file <code>.buyobackup</code> mã hóa AES-GCM-256 (bao gồm cả Thư mục Dự án PO <code>po_folders</code>), đồng bộ thư mục cục bộ hoặc xóa trắng toàn bộ dữ liệu trên thiết bị bất kỳ lúc nào.
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-[13px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed">
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                Điều khoản sử dụng Buyo
              </h3>
              <p className="text-[11.5px] text-[#86868b] dark:text-[#98989d]">
                Cập nhật lần cuối: 01/01/2027 • Áp dụng cho phiên bản thương mại &amp; triển khai nội bộ doanh nghiệp
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">1. Phạm vi sử dụng &amp; Bản quyền:</strong> Buyo (&ldquo;Gọn việc trọn nhịp&rdquo;) là nền tảng không gian làm việc và theo dõi đơn mua hàng (PO) nội bộ dành cho cá nhân và mọi tổ chức, doanh nghiệp. Mã nguồn và nhận diện Buyo được bảo hộ bản quyền theo giấy phép phát hành công bố tại kho dự án chính thức.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">2. Dữ liệu doanh nghiệp &amp; Thương hiệu xuất báo cáo:</strong> Bạn chịu trách nhiệm về tính chính xác và quyền sử dụng đối với logo, mã số thuế, thông tin doanh nghiệp, Thư mục Dự án PO và chứng từ PO được nhập vào hệ thống hoặc xuất ra tệp Excel.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">3. Trách nhiệm kiểm chứng kết quả AI:</strong> Bạn có trách nhiệm rà soát và xác minh tính chính xác của toàn bộ nội dung do AI hỗ trợ tạo ra, bao gồm văn bản chuyển từ giọng nói (Talk-to-Text), văn bản trích xuất bằng OCR và các trường thông tin PO được phân tích tự động, trước khi sử dụng cho giao dịch mua hàng hoặc vận hành thực tế.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">4. Quyền truy cập thiết bị (Camera &amp; Microphone):</strong> Bạn giữ toàn quyền cấp hoặc thu hồi quyền truy cập Camera và Microphone trong phần cài đặt trình duyệt bất kỳ lúc nào, đồng thời tự chịu trách nhiệm pháp lý đối với hình ảnh chụp hoặc nội dung ghi âm đọc chính tả của mình.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">5. Trách nhiệm sao lưu, Mã khôi phục &amp; Dịch vụ BYOK:</strong> Vì Buyo vận hành Local-First và mã hóa đầu cuối khi bật PIN/Passphrase (zero-knowledge), bạn chịu trách nhiệm sao lưu định kỳ tệp <code>.buyobackup</code> và lưu giữ an toàn Mã khôi phục (Recovery Key). Chỉ chủ động khôi phục API Key AI, cấu hình SMTP, giao diện và nhắc giao PO khi thực sự cần; giữ tệp sao lưu gốc cho tới khi khôi phục và xác minh thành công. Khi tự cung cấp khóa API từ bất kỳ nhà cung cấp AI nào (Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Groq, DeepSeek, Endpoint tùy chỉnh...) hoặc tài khoản SMTP doanh nghiệp, bạn cam kết tuân thủ chính sách sử dụng và hạn mức của nhà cung cấp tương ứng.
              </p>
              <p>
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">6. Giới hạn trách nhiệm:</strong> Phần mềm được cung cấp theo nguyên trạng (&ldquo;as is&rdquo;); nhà phát triển không chịu trách nhiệm đối với mất mát dữ liệu phát sinh do xóa dữ liệu trình duyệt, hỏng/mất thiết bị, quên mật khẩu sao lưu hoặc sai sót nhập liệu chứng từ.
              </p>
            </div>
          )}
          <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
            <Button variant="glassProminent" size="sm" onClick={() => setLegalModal(null)}>
              Đã hiểu
            </Button>
          </div>
        </AppleLiquidDialog>
      </div>
    );
  }
);
