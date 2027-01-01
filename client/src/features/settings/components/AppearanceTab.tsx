import React, { useRef } from 'react';
import { SFSunMaxFill, SFMoonFill, SFPaintpalette,
  SFBoltFill, SFClock, SFDesktopcomputer } from '@/components/ui/AppleIcon';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { toggleThemeWithIris } from '@/lib/themeTransition';
import { motionTokens, useAppleTabSpring } from '@/lib/motion';

export const ThemeSegmentedControl: React.FC = React.memo(() => {
  const theme = useUiStore((s) => s.theme);
  const themeTrackRef = useRef<HTMLDivElement>(null);
  const themePillRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(themeTrackRef, themePillRef, theme, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  const themeOptions: Array<{
    id: 'light' | 'dark' | 'auto_time' | 'system';
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'light', label: 'Sáng', icon: <SFSunMaxFill size={13} aria-hidden="true" /> },
    { id: 'dark', label: 'Tối', icon: <SFMoonFill size={13} aria-hidden="true" /> },
    { id: 'auto_time', label: 'Theo giờ', icon: <SFClock size={13} aria-hidden="true" /> },
    { id: 'system', label: 'Hệ thống', icon: <SFDesktopcomputer size={13} aria-hidden="true" /> },
  ];

  return (
    <div
      ref={themeTrackRef}
      role="tablist"
      aria-label="Tùy chọn giao diện hệ thống"
      className="liquid-glass-segmented-track touch-manipulation p-[3px] flex w-full sm:inline-flex sm:w-fit max-w-full self-start items-center relative select-none"
    >
      <div
        ref={themePillRef}
        data-layout-id="theme-active-pill"
        aria-hidden="true"
        className="absolute inset-y-[3px] left-0 rounded-full pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring"
      />

      {themeOptions.map((opt) => {
        const isActive = theme === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-tab-id={opt.id}
            onClick={(e) => toggleThemeWithIris(opt.id, e)}
            className={`group relative z-10 flex-1 sm:flex-initial min-w-0 sm:min-w-[100px] h-full px-2 sm:px-3.5 rounded-full transition-[color,background-color,transform] duration-hover ease-spring cursor-pointer flex items-center justify-center gap-1 sm:gap-2 active:scale-[0.98] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
              isActive
                ? 'font-semibold text-[#0066cc] dark:text-white'
                : 'font-medium text-[#48484d] dark:text-[#c4c4ce] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
            }`}
          >
            <span
              className={`shrink-0 transition-[color,transform] duration-hover ease-spring group-hover:scale-[1.06] ${
                isActive
                  ? 'text-[#0071e3] dark:text-[#64b5ff]'
                  : 'text-[#636366] dark:text-[#9898a6] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
              }`}
            >
              {opt.icon}
            </span>
            <span className="text-[11px] sm:text-[13px] whitespace-nowrap">{opt.label}</span>
          </button>
        );
      })}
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
