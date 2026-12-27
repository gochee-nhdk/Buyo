import React, { useState, useEffect, useRef } from 'react';
import {
  SFBuilding2,
  SFPhoto,
  SFTrash,
  SFCheckmarkCircleFill,
  SFTablecells,
  SFArrowUpDocument,
  SFArrowClockwise,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import type { CompanyProfile } from '@/types/workspace';
import {
  COMPANY_PROFILE_UPDATED_EVENT,
  clearCompanyProfile,
  getCompanyDetailLines,
  getCompanyProfile,
  hasCompanyProfile,
  processCompanyLogoFile,
  saveCompanyProfile,
} from '@/services/companyProfileService';
import toast from 'react-hot-toast';

export const CompanyProfileTab: React.FC<{ totalRecords?: number }> = React.memo(({ totalRecords }) => {
  const [logoDataUrl, setLogoDataUrl] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [taxAddress, setTaxAddress] = useState('');
  const [representative, setRepresentative] = useState('');
  const [phone, setPhone] = useState('');
  const [savedProfile, setSavedProfile] = useState<CompanyProfile>({});
  const [isProcessingLogo, setIsProcessingLogo] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hydrateFromStorage = () => {
    const current = getCompanyProfile();
    setSavedProfile(current);
    setLogoDataUrl(current.logoDataUrl || '');
    setCompanyName(current.companyName || '');
    setTaxCode(current.taxCode || '');
    setTaxAddress(current.taxAddress || '');
    setRepresentative(current.representative || '');
    setPhone(current.phone || '');
  };

  useEffect(() => {
    hydrateFromStorage();
    const onExternalUpdate = () => hydrateFromStorage();
    window.addEventListener(COMPANY_PROFILE_UPDATED_EVENT, onExternalUpdate);
    return () => window.removeEventListener(COMPANY_PROFILE_UPDATED_EVENT, onExternalUpdate);
  }, []);

  const draftProfile: CompanyProfile = {
    logoDataUrl: logoDataUrl || undefined,
    companyName: companyName.trim() || undefined,
    taxCode: taxCode.trim() || undefined,
    taxAddress: taxAddress.trim() || undefined,
    representative: representative.trim() || undefined,
    phone: phone.trim() || undefined,
  };

  const isDraftConfigured = hasCompanyProfile(draftProfile);
  const isSavedConfigured = hasCompanyProfile(savedProfile);
  const hasUnsavedChanges =
    (logoDataUrl || '') !== (savedProfile.logoDataUrl || '') ||
    companyName.trim() !== (savedProfile.companyName || '') ||
    taxCode.trim() !== (savedProfile.taxCode || '') ||
    taxAddress.trim() !== (savedProfile.taxAddress || '') ||
    representative.trim() !== (savedProfile.representative || '') ||
    phone.trim() !== (savedProfile.phone || '');

  const handleSelectLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    try {
      e.target.value = '';
    } catch {
      // Ignore
    }
    if (!file) return;

    setIsProcessingLogo(true);
    try {
      const processedPng = await processCompanyLogoFile(file);
      setLogoDataUrl(processedPng);
      toast.success('Đã tải logo chuẩn hình tròn PNG sắc nét cho Excel. Bấm Lưu để áp dụng.');
    } catch (err: any) {
      toast.error(err?.message || 'Không thể xử lý tệp logo.');
    } finally {
      setIsProcessingLogo(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const next = saveCompanyProfile(draftProfile);
      setSavedProfile(next);
      if (hasCompanyProfile(next)) {
        toast.success('Đã lưu thông tin doanh nghiệp và đồng bộ vào hệ thống sao lưu!');
      } else {
        toast.success('Đã chuyển xuất Excel về nhận diện mặc định của Buyo.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Lỗi khi lưu thông tin doanh nghiệp.');
    }
  };

  const handleResetDefault = () => {
    clearCompanyProfile();
    hydrateFromStorage();
    toast.success('Đã xóa hồ sơ doanh nghiệp, tệp Excel sẽ dùng logo và thông tin mặc định của Buyo.');
  };

  const previewDetailLines = isDraftConfigured ? getCompanyDetailLines(draftProfile) : [];
  const previewTitle = isDraftConfigured ? companyName.trim() || 'Buyo' : 'Buyo';
  const previewSubtitle = isDraftConfigured
    ? 'Báo cáo Tổng hợp Đơn mua hàng (PO)'
    : 'Báo cáo Tổng hợp Đơn mua hàng (PO) • Buyo';
  const previewLogoPx =
    previewDetailLines.length === 0 ? 52 : Math.min(108, 52 + previewDetailLines.length * 14);

  return (
    <div className="space-y-6">
      <form onSubmit={handleSave} className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <SFBuilding2 size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Thông tin doanh nghiệp
            </h3>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {isSavedConfigured ? (
              <div className="apple-badge-base apple-badge-success">
                <SFCheckmarkCircleFill size={12} className="shrink-0" />
                <span>Đang áp dụng cho file Excel xuất</span>
              </div>
            ) : (
              <div className="apple-badge-base apple-badge-neutral">
                <span>Không bắt buộc • Đang dùng nhận diện Buyo</span>
              </div>
            )}
          </div>
        </div>

        <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
          Tất cả thông tin dưới đây đều là <strong className="text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold">tùy chọn</strong>.
          Khi thiết lập, toàn bộ file Excel xuất từ Buyo (Tài khoản, Liên kết, Cửa hàng, Đơn mua hàng PO và Báo cáo tổng hợp) sẽ tự động hiển thị{' '}
          <strong className="text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold">logo và thông tin doanh nghiệp của bạn</strong> thay cho nhận diện mặc định của ứng dụng, đồng thời được sao lưu đồng bộ cùng dữ liệu.
        </p>

        {/* Logo Upload Block */}
        <div className="rounded-[18px] p-4 bg-[#f5f5f7]/80 dark:bg-white/[0.04] flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <div className="w-[76px] h-[76px] rounded-full bg-white dark:bg-[#2c2c2e] flex items-center justify-center overflow-hidden shrink-0 shadow-2xs">
            {logoDataUrl ? (
              <img
                src={logoDataUrl}
                alt="Logo doanh nghiệp"
                className="w-full h-full object-cover"
              />
            ) : (
              <SFPhoto size={28} className="text-[#86868b] dark:text-[#98989d]" />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Logo doanh nghiệp
            </div>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#98989d] leading-relaxed">
              Hỗ trợ PNG, JPG, WebP hoặc SVG tối đa 5 MB. Hệ thống tự động cắt chuẩn hình tròn PNG 256×256 sắc nét, không góc thô và tự co giãn cân đối theo số dòng thông tin trong file Excel.
            </p>
            <div className="flex items-center gap-2 pt-1 flex-wrap">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleSelectLogo}
                className="hidden"
              />
              <Button
                type="button"
                variant="glass"
                size="sm"
                disabled={isProcessingLogo}
                onClick={() => fileInputRef.current?.click()}
                icon={<SFArrowUpDocument size={13} />}
              >
                {isProcessingLogo
                  ? 'Đang xử lý ảnh...'
                  : logoDataUrl
                  ? 'Đổi logo khác'
                  : 'Tải logo lên'}
              </Button>
              {logoDataUrl && (
                <Button
                  type="button"
                  variant="macosBorderedDestructive"
                  size="sm"
                  onClick={() => setLogoDataUrl('')}
                  icon={<SFTrash size={13} />}
                >
                  Xóa logo
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Optional Enterprise Text Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label
              htmlFor="buyo-company-name"
              className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1.5"
            >
              Tên công ty / Đơn vị
            </label>
            <input
              id="buyo-company-name"
              type="text"
              maxLength={160}
              placeholder="vd: CÔNG TY TNHH THƯƠNG MẠI DỊCH VỤ ABC"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#0a84ff]/40 text-fm-textPrimary transition-[background-color,box-shadow] duration-hover ease-spring shadow-2xs"
            />
          </div>

          <div>
            <label
              htmlFor="buyo-company-tax-code"
              className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1.5"
            >
              Mã số thuế
            </label>
            <input
              id="buyo-company-tax-code"
              type="text"
              maxLength={40}
              placeholder="vd: 0312345678"
              value={taxCode}
              onChange={(e) => setTaxCode(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#0a84ff]/40 text-fm-textPrimary tabular-nums transition-[background-color,box-shadow] duration-hover ease-spring shadow-2xs"
            />
          </div>

          <div>
            <label
              htmlFor="buyo-company-phone"
              className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1.5"
            >
              Số điện thoại
            </label>
            <input
              id="buyo-company-phone"
              type="tel"
              maxLength={40}
              placeholder="vd: 028 3822 1234"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#0a84ff]/40 text-fm-textPrimary transition-[background-color,box-shadow] duration-hover ease-spring shadow-2xs"
            />
          </div>

          <div>
            <label
              htmlFor="buyo-company-rep"
              className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1.5"
            >
              Người đại diện
            </label>
            <input
              id="buyo-company-rep"
              type="text"
              maxLength={120}
              placeholder="vd: Nguyễn Văn A"
              value={representative}
              onChange={(e) => setRepresentative(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#0a84ff]/40 text-fm-textPrimary transition-[background-color,box-shadow] duration-hover ease-spring shadow-2xs"
            />
          </div>

          <div>
            <label
              htmlFor="buyo-company-address"
              className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1.5"
            >
              Địa chỉ thuế
            </label>
            <input
              id="buyo-company-address"
              type="text"
              maxLength={260}
              placeholder="vd: 123 Nguyễn Huệ, P. Bến Nghé, Quận 1, TP. Hồ Chí Minh"
              value={taxAddress}
              onChange={(e) => setTaxAddress(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-control border-0 text-[16px] sm:text-[13.5px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#0a84ff]/40 text-fm-textPrimary transition-[background-color,box-shadow] duration-hover ease-spring shadow-2xs"
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-between flex-wrap gap-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Button
              type="submit"
              disabled={!hasUnsavedChanges}
              className="rounded-full"
              icon={<SFCheckmarkCircleFill size={14} />}
            >
              Lưu thông tin doanh nghiệp
            </Button>
            {(isSavedConfigured || isDraftConfigured) && (
              <Button
                type="button"
                variant="glass"
                onClick={handleResetDefault}
                className="rounded-full"
                icon={<SFArrowClockwise size={13} />}
              >
                Dùng mặc định Buyo
              </Button>
            )}
          </div>
          {savedProfile.updatedAt && isSavedConfigured && (
            <span className="text-[11.5px] text-[#6e6e73] dark:text-[#98989d]">
              Cập nhật: {new Date(savedProfile.updatedAt).toLocaleString('vi-VN')}
            </span>
          )}
        </div>
      </form>

      {/* Live Excel Header Preview */}
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <SFTablecells size={17} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Xem trước đầu trang file Excel xuất ra
            </h3>
          </div>
          <span className="apple-badge-base apple-badge-info">
            {isDraftConfigured ? 'Chế độ Doanh nghiệp' : 'Chế độ Mặc định Buyo'}
          </span>
        </div>

        <div className="rounded-[16px] overflow-hidden bg-white dark:bg-[#1c1c1e] text-[#1d1d1f] dark:text-[#f5f5f7] shadow-2xs">
          {isDraftConfigured ? (
            <>
              {/* Zone 1: Pure Company Identity & Circular Logo ONLY */}
              <div className="px-4 py-3.5 flex items-center gap-4 border-b border-[#d2d2d7] dark:border-white/12">
                <div
                  style={{ width: `${previewLogoPx}px`, height: `${previewLogoPx}px` }}
                  className="rounded-full bg-white dark:bg-[#2c2c2e] flex items-center justify-center overflow-hidden shrink-0 shadow-2xs transition-transform duration-hover ease-spring transform-gpu"
                >
                  <img
                    src={logoDataUrl || '/logo.png'}
                    alt="Logo xem trước Excel"
                    className={logoDataUrl ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-1.5'}
                  />
                </div>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="text-[15px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                    {previewTitle}
                  </div>
                  {previewDetailLines.length > 0 && (
                    <div className="pt-0.5 space-y-0.5">
                      {previewDetailLines.map((line) => (
                        <div
                          key={line}
                          className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] leading-snug break-words"
                        >
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              {/* Zone 2: Dedicated Report Title & Export Meta Bar */}
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-[#1c1c1e]">
                <div className="text-[13px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                  {previewSubtitle}
                </div>
                <div className="hidden sm:block text-[10.5px] text-[#86868b] dark:text-[#98989d] shrink-0 tabular-nums">
                  {typeof totalRecords === 'number' ? totalRecords : 0} bản ghi • Xuất lúc {new Date().toLocaleDateString('vi-VN')}
                </div>
              </div>
            </>
          ) : (
            /* Default Buyo 2-Row Brand Banner Preview */
            <div className="px-4 py-3.5 flex items-center gap-4 border-b border-[#d2d2d7] dark:border-white/12">
              <div className="w-[52px] h-[52px] rounded-xl bg-white dark:bg-[#2c2c2e] flex items-center justify-center overflow-hidden shrink-0 shadow-2xs">
                <img
                  src="/logo.png"
                  alt="Logo Buyo"
                  className="w-full h-full object-contain p-1.5"
                />
              </div>
              <div className="flex-1 min-w-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">{previewTitle}</div>
                  <div className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] leading-snug mt-0.5 truncate">
                    {previewSubtitle}
                  </div>
                </div>
                <div className="hidden sm:block text-right shrink-0">
                  <div className="text-[11px] font-semibold text-[#0066cc] dark:text-[#2997ff] tabular-nums">{typeof totalRecords === 'number' ? totalRecords : 0} bản ghi</div>
                  <div className="text-[10.5px] text-[#86868b] dark:text-[#98989d]">Xuất lúc {new Date().toLocaleDateString('vi-VN')}</div>
                </div>
              </div>
            </div>
          )}
          {/* Excel Deep Graphite Table Header Preview */}
          <div className="bg-[#1d1d1f] dark:bg-[#2c2c2e] text-white text-[11px] font-bold px-4 py-2 grid grid-cols-4 gap-2 border-t border-transparent dark:border-white/10">
            <span>STT</span>
            <span>Mã / Chứng từ</span>
            <span>Nội dung chi tiết</span>
            <span className="text-right">Trạng thái</span>
          </div>
        </div>

        <p className="text-[12px] text-[#6e6e73] dark:text-[#98989d]">
          Áp dụng tự động cho: <strong>Xuất Excel Tài khoản</strong>, <strong>Liên kết</strong>, <strong>Cửa hàng</strong>, <strong>Quản lý PO</strong>, <strong>Mẫu nhập liệu</strong> và <strong>Xuất toàn bộ Workspace</strong>.
        </p>
      </div>
    </div>
  );
});

CompanyProfileTab.displayName = 'CompanyProfileTab';
