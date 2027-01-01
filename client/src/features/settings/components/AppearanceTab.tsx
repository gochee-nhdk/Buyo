import React from 'react';
import { SFSunMaxFill, SFMoonFill, SFPaintpalette,
  SFBoltFill, SFClock, SFDesktopcomputer } from '@/components/ui/AppleIcon';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { useUiStore, resolveTheme, type Theme } from '@/stores/ui-store';
import { toggleThemeWithIris } from '@/lib/themeTransition';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useHorizontalRail } from '@/components/notes/quick-note/horizontalRail';

export const ThemeSegmentedControl: React.FC = React.memo(() => {
  const theme = useUiStore((s) => s.theme);
  const { railRef, contentRef } = useHorizontalRail(theme);
  const themeOptions = [
    { id: 'light', label: 'Sáng', icon: <SFSunMaxFill size={13} aria-hidden="true" /> },
    { id: 'dark', label: 'Tối', icon: <SFMoonFill size={13} aria-hidden="true" /> },
    { id: 'auto_time', label: 'Theo giờ', icon: <SFClock size={13} aria-hidden="true" /> },
    { id: 'system', label: 'Hệ thống', icon: <SFDesktopcomputer size={13} aria-hidden="true" /> },
  ] as const;
  return (
    <div ref={railRef} data-theme-options-rail className="max-w-full overflow-x-auto scrollbar-none touch-pan-x py-1">
      <div ref={contentRef} className="relative inline-flex w-max">
        <SegmentedNavigation
          items={themeOptions}
          activeId={theme}
          label="Tùy chọn giao diện hệ thống"
          quietInactiveHover
          onChange={(id, event) => toggleThemeWithIris(id as Theme, event)}
        />
      </div>
    </div>
  );
});

export const AppearanceTab: React.FC = React.memo(() => {
  const theme = useUiStore((s) => s.theme);
  const lowPowerMode = useUiStore((s) => s.lowPowerMode);
  const setLowPowerMode = useUiStore((s) => s.setLowPowerMode);
  const respectSystemReducedMotion = useUiStore((s) => s.respectSystemReducedMotion);
  const setRespectSystemReducedMotion = useUiStore((s) => s.setRespectSystemReducedMotion);

  return (
    <div className="space-y-6">
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <SFPaintpalette size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Giao diện hệ thống
            </h3>
          </div>
          <div className="apple-badge-base apple-badge-info">
            <span>
              {theme === 'auto_time'
                ? `Tự động: ${resolveTheme(theme) === 'dark' ? 'Đang tối' : 'Đang sáng'}`
                : theme === 'system'
                ? `Hệ thống: ${resolveTheme(theme) === 'dark' ? 'Đang tối' : 'Đang sáng'}`
                : theme === 'light'
                ? 'Sáng'
                : 'Tối'}
            </span>
          </div>
        </div>

        <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
          Tùy chỉnh chế độ hiển thị sáng tối hoặc đồng bộ tự động theo thời gian thực.
        </p>

        <ThemeSegmentedControl />

        <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
          Tùy chọn giao diện được lưu tự động và nhớ qua các lần tải lại trang.
        </p>
      </div>

      {/* Low-Power Mode / Reduced Effects Card */}
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <SFBoltFill size={18} aria-hidden="true" className="text-amber-500 dark:text-amber-400 shrink-0" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Chế độ máy yếu
            </h3>
          </div>
          <AppleSwitch
            checked={lowPowerMode}
            onChange={setLowPowerMode}
            activeColor="green"
            label={<span className="sr-only">Chế độ máy yếu</span>}
            className="gap-0 shrink-0"
            title="Bật hoặc tắt Chế độ máy yếu"
          />
        </div>
        <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
          Khi bật: tắt toàn bộ hiệu ứng chuyển động và bóng đổ để ứng dụng chạy nhanh, mượt hơn trên máy cấu hình thấp. Khi tắt: giữ hiệu ứng chuyển động mặc định, trừ khi bạn chọn tôn trọng chế độ Giảm chuyển động của hệ thống.
        </p>
        <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-white">
              Tôn trọng chế độ Giảm chuyển động của hệ thống
            </div>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5">
              {respectSystemReducedMotion
                ? 'Đang tự động giảm chuyển động nếu hệ điều hành bật Reduce Motion.'
                : 'Đã tắt: giữ hiệu ứng Buyo kể cả khi hệ điều hành yêu cầu giảm chuyển động.'}
            </p>
          </div>
          <AppleSwitch
            checked={respectSystemReducedMotion}
            onChange={setRespectSystemReducedMotion}
            activeColor="green"
            label={<span className="sr-only">Tôn trọng chế độ Giảm chuyển động của hệ thống</span>}
            className="gap-0 shrink-0"
            title="Tôn trọng chế độ Giảm chuyển động của hệ thống"
          />
        </div>
      </div>
    </div>
  );
});
