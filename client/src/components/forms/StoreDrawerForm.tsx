import React, { useState, useEffect, useMemo } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, sanitizeUrl } from '@/lib/utils';
import { StoreItem } from '@/types/workspace';
import { SFMappinAndEllipse, SFLocationFill } from 'sf-symbols-lib';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { getMapEmbedUrl } from '@/components/ui/MapPreviewModal';
import { dataService } from '@/services/dataService';
import toast from 'react-hot-toast';

interface StoreDrawerFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Omit<StoreItem, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  initialData?: StoreItem | null;
}

const STORE_TYPE_OPTIONS = [
  { value: 'Standard', label: 'Standard (Cửa hàng tiêu chuẩn)' },
  { value: 'Express', label: 'Express (Cửa hàng tiện lợi / quy mô nhỏ)' },
  { value: 'Flagship', label: 'Flagship (Cửa hàng trọng điểm)' },
  { value: 'Hub', label: 'Hub / Kho trung chuyển (DC)' },
];

export const StoreDrawerForm: React.FC<StoreDrawerFormProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
}) => {
  const [storeCode, setStoreCode] = useState('');
  const [address, setAddress] = useState('');
  const [googleMaps, setGoogleMaps] = useState('');
  const [type, setType] = useState('Standard');
  const [showMapPreview, setShowMapPreview] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [errors, setErrors] = useState<{ storeCode?: string; address?: string }>({});

  useEffect(() => {
    if (initialData) {
      setStoreCode(initialData.storeCode || '');
      setAddress(initialData.address || '');
      setGoogleMaps(initialData.googleMaps || '');
      setType(initialData.type || 'Standard');
    } else {
      setStoreCode('');
      setAddress('');
      setGoogleMaps('');
      setType('Standard');
    }
    setShowMapPreview(false);
    setMapLoaded(false);
    setDiscardConfirmOpen(false);
    setErrors({});
  }, [initialData, isOpen]);

  const isDirty = useMemo(() => {
    const initStoreCode = initialData?.storeCode || '';
    const initAddress = initialData?.address || '';
    const initGoogleMaps = initialData?.googleMaps || '';
    const initType = initialData?.type || 'Standard';
    return (
      storeCode !== initStoreCode ||
      address !== initAddress ||
      googleMaps !== initGoogleMaps ||
      type !== initType
    );
  }, [initialData, storeCode, address, googleMaps, type]);

  const handleClose = () => {
    if (saving) return;
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  const validate = () => {
    const errs: { storeCode?: string; address?: string } = {};
    if (!storeCode.trim()) {
      errs.storeCode = 'Vui lòng nhập mã cửa hàng (vd: FM09)';
    }
    if (!address.trim()) {
      errs.address = 'Vui lòng nhập địa chỉ cửa hàng';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!validate()) return;

    try {
      setSaving(true);
      const targetCode = storeCode.trim().toUpperCase();

      // Kiểm tra trùng mã cửa hàng (ngoại trừ chính nó nếu đang chỉnh sửa)
      const existingStores = await dataService.getStores();
      const isDuplicate = existingStores.some(
        (s) => s.id !== initialData?.id && s.storeCode?.trim().toUpperCase() === targetCode
      );

      if (isDuplicate) {
        setErrors((prev) => ({
          ...prev,
          storeCode: `Mã cửa hàng "${targetCode}" đã tồn tại trên hệ thống`,
        }));
        toast.error(`Mã cửa hàng "${targetCode}" đã tồn tại!`);
        setSaving(false);
        return;
      }

      await onSave({
        storeCode: targetCode,
        address: address.trim(),
        googleMaps: sanitizeUrl(googleMaps),
        type: type.trim() || 'Standard',
      });
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu cửa hàng');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Drawer
      isOpen={isOpen}
      onClose={handleClose}
      title={initialData ? 'Chỉnh sửa cửa hàng' : 'Thêm cửa hàng mới'}
      description="Quản lý mã cửa hàng, địa chỉ và định vị Google Maps"
      width="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="store-code" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Mã cửa hàng <span className="text-[#d70015] dark:text-[#ff6961] font-bold ml-0.5">*</span>
          </label>
          <Input
            id="store-code"
            placeholder="vd: CH01, CN02, KHO-Q7..."
            className="uppercase placeholder:normal-case"
            value={storeCode}
            onChange={(e) => {
              setStoreCode(e.target.value);
              if (errors.storeCode) setErrors((prev) => ({ ...prev, storeCode: undefined }));
            }}
            error={errors.storeCode}
            autoFocus
          />
        </div>

        <div>
          <label htmlFor="store-address" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Địa chỉ chi tiết <span className="text-[#d70015] dark:text-[#ff6961] font-bold ml-0.5">*</span>
          </label>
          <textarea
            id="store-address"
            rows={3}
            aria-invalid={errors.address ? 'true' : undefined}
            aria-describedby={errors.address ? 'store-address-error' : undefined}
            className={cn(
              'w-full text-[16px] sm:text-[13px] rounded-xl border border-[rgba(15,23,42,0.10)] dark:border-white/12 bg-[var(--fm-surface-input)] focus:bg-[var(--fm-surface-input-focus)] p-3 text-[#1d1d1f] dark:text-white hover:border-black/20 dark:hover:border-white/25 focus:outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#2997ff]/35 focus:border-[#0071e3] dark:focus:border-[#2997ff] resize-none transition-colors duration-200 ease-spring placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] shadow-2xs',
              errors.address ? 'border-[#d70015] dark:border-[#ff6961] focus:ring-[#d70015]/30 focus:border-[#d70015] dark:focus:border-[#ff6961]' : ''
            )}
            placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành..."
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              if (errors.address) setErrors((prev) => ({ ...prev, address: undefined }));
            }}
          />
          {errors.address && (
            <p id="store-address-error" role="alert" className="mt-1 text-[11.5px] text-[#d70015] dark:text-[#ff6961] font-medium">
              {errors.address}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="store-maps-url" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Link Google Maps
          </label>
          <Input
            id="store-maps-url"
            placeholder="https://maps.app.goo.gl/... hoặc https://google.com/maps/..."
            value={googleMaps}
            onChange={(e) => setGoogleMaps(e.target.value)}
            onBlur={() => {
              if (googleMaps.trim()) setGoogleMaps(sanitizeUrl(googleMaps));
            }}
            leftIcon={<SFLocationFill size={16} />}
          />

          {/* Live Map Preview Toggle */}
          {(address.trim() || googleMaps.trim()) && (
            <div className="mt-2.5">
              <button
                type="button"
                onClick={() => {
                  setMapLoaded(false);
                  setShowMapPreview((prev) => !prev);
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[transform,opacity,background-color,color] duration-180 ease-spring cursor-pointer active:scale-95",
                  showMapPreview
                    ? "bg-[#0071e3]/12 text-[#0066cc] dark:text-[#4da6ff]"
                    : "bg-black/[0.04] dark:bg-white/[0.06] text-[#555558] dark:text-[#a1a1a6] hover:bg-black/[0.07] dark:hover:bg-white/10 hover:text-[#1d1d1f] dark:hover:text-white"
                )}
              >
                <SFMappinAndEllipse size={13} className={showMapPreview ? "text-[#0066cc] dark:text-[#4da6ff]" : ""} />
                <span>{showMapPreview ? 'Ẩn bản đồ xem trước' : 'Xem trước vị trí trên Google Maps'}</span>
              </button>

              {showMapPreview && (
                <div className="mt-2.5 rounded-2xl overflow-hidden border border-black/10 dark:border-white/15 h-56 bg-[#f2f2f7] dark:bg-[#1c1c1e] relative shadow-sm">
                  {!mapLoaded && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#f2f2f7] dark:bg-[#1c1c1e] text-[12px] text-[#6e6e73] dark:text-[#98989f] pointer-events-none z-10">
                      <span className="inline-flex items-center gap-2">
                        <span className="w-3.5 h-3.5 rounded-full border-2 border-[#0071e3]/30 border-t-[#0071e3] animate-spin" />
                        Đang tải bản đồ...
                      </span>
                    </div>
                  )}
                  <iframe
                    title="Xem trước bản đồ cửa hàng"
                    src={getMapEmbedUrl(address, googleMaps, storeCode).url}
                    width="100%"
                    height="100%"
                    style={{ border: 0 }}
                    sandbox="allow-scripts allow-same-origin allow-popups"
                    referrerPolicy="no-referrer"
                    allowFullScreen
                    loading="lazy"
                    onLoad={() => setMapLoaded(true)}
                    className={cn(
                      'w-full h-full transition-opacity duration-200 ease-out',
                      mapLoaded ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <AppleListbox
          label="Phân loại cửa hàng"
          headerTitle="Loại hình cơ sở"
          value={type}
          onChange={(newVal) => setType(newVal)}
          options={STORE_TYPE_OPTIONS}
        />

        <div className="pt-4 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-end gap-2.5">
          <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={saving}>
            Hủy
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={saving}>
            {initialData ? 'Lưu thay đổi' : 'Thêm cửa hàng'}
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
      description="Các thông tin cửa hàng bạn vừa nhập sẽ không được lưu nếu đóng biểu mẫu này."
      confirmText="Đóng không lưu"
      cancelText="Tiếp tục sửa"
    />
    </>
  );
};
