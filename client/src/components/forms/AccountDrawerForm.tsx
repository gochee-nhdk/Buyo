import React, { useState, useEffect, useMemo } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { sanitizeUrl } from '@/lib/utils';
import { AccountItem } from '@/types/workspace';
import { SFEye, SFEyeSlash, SFLockFill, SFGlobe } from 'sf-symbols-lib';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import toast from 'react-hot-toast';

interface AccountDrawerFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Omit<AccountItem, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  initialData?: AccountItem | null;
}

export const AccountDrawerForm: React.FC<AccountDrawerFormProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
}) => {
  const [software, setSoftware] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [stt, setStt] = useState<number | ''>('');
  const [favorite, setFavorite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [errors, setErrors] = useState<{ software?: string; username?: string }>({});

  useEffect(() => {
    if (initialData) {
      setSoftware(initialData.software || '');
      setUsername(initialData.username || '');
      setPassword(initialData.password || '');
      setLink(initialData.link || '');
      setNote(initialData.note || '');
      setStt(initialData.stt ?? '');
      setFavorite(Boolean(initialData.favorite));
    } else {
      setSoftware('');
      setUsername('');
      setPassword('');
      setLink('');
      setNote('');
      setStt('');
      setFavorite(false);
    }
    setShowPassword(false);
    setDiscardConfirmOpen(false);
    setErrors({});
  }, [initialData, isOpen]);

  const validate = () => {
    const errs: { software?: string; username?: string } = {};
    if (!software.trim()) {
      errs.software = 'Vui lòng nhập tên phần mềm / dịch vụ';
    }
    if (!username.trim()) {
      errs.username = 'Vui lòng nhập tên đăng nhập hoặc email';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const isDirty = useMemo(() => {
    const initSoftware = initialData?.software || '';
    const initUsername = initialData?.username || '';
    const initPassword = initialData?.password || '';
    const initLink = initialData?.link || '';
    const initNote = initialData?.note || '';
    const initStt = initialData?.stt ?? '';
    const initFavorite = Boolean(initialData?.favorite);
    return (
      software !== initSoftware ||
      username !== initUsername ||
      password !== initPassword ||
      link !== initLink ||
      note !== initNote ||
      stt !== initStt ||
      favorite !== initFavorite
    );
  }, [initialData, software, username, password, link, note, stt, favorite]);

  const handleClose = () => {
    if (saving) return;
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!validate()) return;

    try {
      setSaving(true);
      const normalizedStt = stt !== '' && Number.isFinite(Number(stt)) ? Math.max(1, Math.floor(Number(stt))) : null;
      await onSave({
        software: software.trim(),
        username: username.trim(),
        password: password.trim(),
        link: sanitizeUrl(link),
        note: note.trim(),
        stt: normalizedStt,
        favorite,
      });
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu tài khoản');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Drawer
      isOpen={isOpen}
      onClose={handleClose}
      title={initialData ? 'Chỉnh sửa tài khoản' : 'Thêm tài khoản mới'}
      description="Lưu trữ thông tin đăng nhập các phần mềm nội bộ và dịch vụ"
      width="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="account-software" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Phần mềm / Hệ thống <span className="text-[#d70015] dark:text-[#ff6961] font-bold ml-0.5">*</span>
          </label>
          <Input
            id="account-software"
            placeholder="vd: SAP, POS, DMS, Bravo, Gmail, Nội bộ..."
            value={software}
            onChange={(e) => {
              setSoftware(e.target.value);
              if (errors.software) setErrors((prev) => ({ ...prev, software: undefined }));
            }}
            error={errors.software}
            autoFocus
          />
        </div>

        <div>
          <label htmlFor="account-username" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Tên đăng nhập / Email / ID <span className="text-[#d70015] dark:text-[#ff6961] font-bold ml-0.5">*</span>
          </label>
          <Input
            id="account-username"
            placeholder="user@company.com hoặc username"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (errors.username) setErrors((prev) => ({ ...prev, username: undefined }));
            }}
            error={errors.username}
          />
        </div>

        <div>
          <label htmlFor="account-password" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Mật khẩu
          </label>
          <div className="group relative flex items-center rounded-xl shadow-2xs">
            <input
              id="account-password"
              type={showPassword ? 'text' : 'password'}
              placeholder="Nhập mật khẩu..."
              className="w-full min-h-[44px] sm:min-h-0 text-[16px] sm:text-[13px] rounded-xl border border-black/10 dark:border-white/12 bg-white dark:bg-[#1c1c1e] pl-10 pr-10 py-2.5 text-[#1d1d1f] dark:text-white placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] hover:border-black/20 dark:hover:border-white/25 focus:outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#2997ff]/35 focus:border-[#0071e3] dark:focus:border-[#2997ff] tabular-nums transition-colors duration-200 ease-spring"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <SFLockFill size={16} className="text-[#6e6e73] dark:text-[#a1a1a6] group-focus-within:text-[#0071e3] dark:group-focus-within:text-[#2997ff] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors duration-200" />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2.5 inset-y-0 my-auto w-7 h-7 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:h-10 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-[transform,opacity,background-color,border-color,color] duration-150 ease-spring cursor-pointer touch-manipulation"
              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showPassword ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="account-login-url" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Đường dẫn đăng nhập (URL)
          </label>
          <Input
            id="account-login-url"
            placeholder="https://... hoặc tên miền (vd: app.example.com)"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onBlur={() => {
              if (link.trim()) setLink(sanitizeUrl(link));
            }}
            leftIcon={<SFGlobe size={16} />}
          />
        </div>

        <div>
          <label htmlFor="account-order" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Thứ tự (STT)
          </label>
          <Input
            id="account-order"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            placeholder="Tự động"
            value={stt}
            onKeyDown={(e) => {
              if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E' || e.key === '.') {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (raw === '') {
                setStt('');
                return;
              }
              const num = Math.floor(Number(raw));
              if (Number.isFinite(num) && num >= 1) {
                setStt(num);
              }
            }}
          />
        </div>

        <div>
          <label htmlFor="account-note" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Ghi chú
          </label>
          <textarea
            id="account-note"
            rows={2}
            className="w-full text-[16px] sm:text-[13px] rounded-xl border border-[rgba(15,23,42,0.10)] dark:border-white/12 bg-[var(--fm-surface-input)] focus:bg-[var(--fm-surface-input-focus)] p-3 text-[#1d1d1f] dark:text-white hover:border-black/20 dark:hover:border-white/25 focus:outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#2997ff]/35 focus:border-[#0071e3] dark:focus:border-[#2997ff] resize-none transition-colors duration-200 ease-spring placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] shadow-2xs"
            placeholder="Ghi chú phân quyền, tài khoản chung hay cá nhân..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="pt-2">
          <div className="p-3.5 rounded-2xl border border-black/10 dark:border-white/12 bg-[#f5f5f7] dark:bg-white/[0.04] hover:bg-[#efeff2] dark:hover:bg-white/[0.08] transition-colors duration-180 ease-spring">
            <AppleCheckbox
              checked={favorite}
              onChange={setFavorite}
              label={
                <span className="text-[12.5px] font-medium text-[#1d1d1f] dark:text-white">
                  Đánh dấu yêu thích và ghim lên đầu danh sách
                </span>
              }
              title="Ghim tài khoản này lên đầu danh sách"
            />
          </div>
        </div>

        <div className="pt-4 pb-4 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-end gap-2.5">
          <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={saving}>
            Hủy
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={saving}>
            {initialData ? 'Lưu thay đổi' : 'Thêm tài khoản'}
          </Button>
        </div>
      </form>
    </Drawer>

    <ConfirmDeleteDialog
      isOpen={discardConfirmOpen}
      onClose={() => setDiscardConfirmOpen(false)}
      onConfirm={() => {
        setDiscardConfirmOpen(false);
        onClose();
      }}
      variant="warning"
      title="Hủy thay đổi chưa lưu?"
      description="Các thông tin tài khoản bạn vừa nhập sẽ không được lưu nếu đóng biểu mẫu này."
      confirmText="Đóng không lưu"
      cancelText="Tiếp tục sửa"
    />
    </>
  );
};
