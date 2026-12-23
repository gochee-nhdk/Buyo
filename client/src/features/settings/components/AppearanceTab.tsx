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

  return (
    <div
      ref={themeTrackRef}
      role="tablist"
      aria-label="Tùy chọn giao diện hệ thống"
      className="relative p-1 sm:p-1.5 rounded-[16px] sm:rounded-[18px] bg-black/[0.04] dark:bg-[#161618] border border-black/[0.06] dark:border-white/10 shadow-[inset_0_1px_3px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)] grid grid-cols-4 gap-1 select-none"
    >
      <div
        ref={themePillRef}
        data-layout-id="theme-active-pill"
        aria-hidden="true"
        className="absolute inset-y-1 sm:inset-y-1.5 left-0 rounded-xl pointer-events-none z-0 bg-white dark:bg-[#48484c] shadow-fm-xs dark:shadow-[0_2px_6px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] border border-black/[0.06] dark:border-white/[0.22] origin-center opacity-0 transition-opacity duration-150"
      />

      <button
        type="button"
        role="tab"
        aria-selected={theme === 'light'}
        data-tab-id="light"
        onClick={(e) => toggleThemeWithIris('light', e)}
        className={`relative z-10 py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl transition-colors duration-160 cursor-pointer flex items-center justify-center gap-1 sm:gap-2 active:scale-[0.98] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
          theme === 'light'
            ? 'text-amber-700 dark:text-amber-400 font-semibold'
            : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
        }`}
      >
        <SFSunMaxFill size={13} aria-hidden="true" className={`transition-colors duration-160 shrink-0 ${theme === 'light' ? 'text-amber-600 dark:text-amber-400' : ''}`} />
        <span className="text-[11px] sm:text-[13px] whitespace-nowrap">Sáng</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={theme === 'dark'}
        data-tab-id="dark"
        onClick={(e) => toggleThemeWithIris('dark', e)}
        className={`relative z-10 py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl transition-colors duration-160 cursor-pointer flex items-center justify-center gap-1 sm:gap-2 active:scale-[0.98] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
          theme === 'dark'
            ? 'text-[#0071e3] dark:text-[#2997ff] font-semibold'
            : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
        }`}
      >
        <SFMoonFill size={13} aria-hidden="true" className={`transition-colors duration-160 shrink-0 ${theme === 'dark' ? 'text-[#0071e3] dark:text-[#2997ff]' : ''}`} />
        <span className="text-[11px] sm:text-[13px] whitespace-nowrap">Tối</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={theme === 'auto_time'}
        data-tab-id="auto_time"
        onClick={(e) => toggleThemeWithIris('auto_time', e)}
        className={`relative z-10 py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl transition-colors duration-160 cursor-pointer flex items-center justify-center gap-1 sm:gap-2 active:scale-[0.98] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
          theme === 'auto_time'
            ? 'text-purple-700 dark:text-purple-400 font-semibold'
            : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
        }`}
      >
        <SFClock size={13} aria-hidden="true" className={`transition-colors duration-160 shrink-0 ${theme === 'auto_time' ? 'text-purple-700 dark:text-purple-400' : ''}`} />
        <span className="text-[11px] sm:text-[13px] whitespace-nowrap">Theo giờ</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={theme === 'system'}
        data-tab-id="system"
        onClick={(e) => toggleThemeWithIris('system', e)}
        className={`relative z-10 py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl transition-colors duration-160 cursor-pointer flex items-center justify-center gap-1 sm:gap-2 active:scale-[0.98] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
          theme === 'system'
            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
            : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
        }`}
      >
        <SFDesktopcomputer size={13} aria-hidden="true" className={`transition-colors duration-160 shrink-0 ${theme === 'system' ? 'text-emerald-700 dark:text-emerald-400' : ''}`} />
        <span className="text-[11px] sm:text-[13px] whitespace-nowrap">Hệ thống</span>
      </button>
    </div>
  );
});

export const AppearanceTab: React.FC = React.memo(() => {
  const theme = useUiStore((s) => s.theme);
  const lowPowerMode = useUiStore((s) => s.lowPowerMode);
  const setLowPowerMode = useUiStore((s) => s.setLowPowerMode);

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
          Khi bật: tắt toàn bộ hiệu ứng chuyển động (animation/motion) và bóng đổ nổi để máy yếu chạy nhanh và mượt nhất. Khi tắt: bật đầy đủ 100% hiệu ứng chuyển động mượt mà chuẩn Apple.
        </p>
        <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
          {lowPowerMode
            ? 'Đang bật Chế độ máy yếu - ưu tiên hiệu năng & tiết kiệm pin.'
            : 'Tự động kích hoạt khi máy có <= 4 nhân CPU (hiệu ứng luôn chạy đầy đủ bất kể cài đặt Reduce Motion của hệ điều hành).'}
        </p>
      </div>
    </div>
  );
});
