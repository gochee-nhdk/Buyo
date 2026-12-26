import React from 'react';
import { SFChevronDown } from '@/components/ui/AppleIcon';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { cn } from '@/lib/utils';
import { AppleColorSpectrum } from './AppleColorSpectrum';
import type { TextEffects } from './types';

export interface ImageEditorTextEffectsPopoverProps {
  isExiting: boolean;
  textEffects: TextEffects;
  isStrokeColorOpen: boolean;
  setIsStrokeColorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  updateTextEffects: (updater: (prev: TextEffects) => TextEffects) => void;
  sliderClassName: string;
  supportsEyeDropper: boolean;
}

export const ImageEditorTextEffectsPopover: React.FC<ImageEditorTextEffectsPopoverProps> = React.memo(
  ({
    isExiting,
    textEffects,
    isStrokeColorOpen,
    setIsStrokeColorOpen,
    updateTextEffects,
    sliderClassName,
    supportsEyeDropper,
  }) => {
    const hasAnyEffect = Boolean(
      textEffects.shadowEnabled || textEffects.strokeEnabled || textEffects.blurEnabled
    );
    const effectiveBlur = Math.max(1, textEffects.blurRadius || 2);
    const blurPct = Math.round(((effectiveBlur - 1) / 9) * 100);
    const activeStrokeHex = (textEffects.strokeColor || '#000000').toUpperCase();

    return (
      <div
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).tagName !== 'INPUT') {
            e.preventDefault();
          }
        }}
        className={cn(
          'absolute bottom-full mb-2.5 right-0 w-[304px] max-h-[min(72vh,460px)] overflow-y-auto overscroll-contain apple-thin-scrollbar rounded-[20px] bg-[#1c1c1e]/98 border border-white/14 shadow-[0_26px_64px_rgba(0,0,0,0.74),inset_0_0.5px_0_rgba(255,255,255,0.16)] p-3 z-50 text-white font-sans select-none',
          isExiting ? 'apple-popover-close-br' : 'apple-popover-br'
        )}
      >
        {/* Inspector Header */}
        <div className="flex items-center justify-between px-1 pb-2.5">
          <span className="text-[12px] font-semibold tracking-[-0.01em] text-white/92">
            Hiệu ứng chữ
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setIsStrokeColorOpen(false);
              updateTextEffects((prev) => ({
                ...prev,
                shadowEnabled: false,
                strokeEnabled: false,
                blurEnabled: false,
              }));
            }}
            disabled={!hasAnyEffect}
            className={cn(
              'h-6 px-2.5 rounded-full text-[11px] font-medium transition-[opacity,transform,background-color,color] duration-180 ease-spring',
              hasAnyEffect
                ? 'opacity-100 scale-100 bg-white/[0.08] hover:bg-white/[0.15] text-[#64D2FF] active:scale-95 cursor-pointer'
                : 'opacity-0 scale-95 pointer-events-none'
            )}
          >
            Đặt lại
          </button>
        </div>

        <div className="flex flex-col gap-2 text-[12.5px]">
          {/* 1. Drop Shadow Controls */}
          <div
            className={cn(
              'rounded-[14px] border px-3 py-2.5 transition-[background-color,border-color] duration-200 ease-spring',
              textEffects.shadowEnabled
                ? 'bg-white/[0.075] border-white/[0.12]'
                : 'bg-white/[0.045] border-white/[0.07]'
            )}
          >
            <div className="flex items-center justify-between font-semibold tracking-[-0.01em] text-white/95">
              <span>Đổ bóng</span>
              <AppleSwitch
                checked={textEffects.shadowEnabled || false}
                onChange={(checked) =>
                  updateTextEffects((prev) => ({ ...prev, shadowEnabled: checked }))
                }
                size="sm"
                title="Bật/tắt đổ bóng chữ"
              />
            </div>
            <div
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-240 ease-spring',
                textEffects.shadowEnabled
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0 pointer-events-none'
              )}
            >
              <div className="overflow-hidden">
                <div className="flex flex-col gap-2.5 pt-2.5 mt-2.5 border-t border-white/[0.08]">
                  <div className="grid grid-cols-[76px_1fr_36px] items-center gap-2.5">
                    <span className="text-[11.5px] font-medium text-white/65 truncate">Độ nhòe</span>
                    <input
                      type="range"
                      aria-label="Độ nhòe bóng chữ"
                      min={0}
                      max={20}
                      value={textEffects.shadowBlur ?? 6}
                      onChange={(e) =>
                        updateTextEffects((prev) => ({ ...prev, shadowBlur: Number(e.target.value) }))
                      }
                      style={{
                        background: `linear-gradient(to right, #0A84FF 0%, #0A84FF ${Math.round(((textEffects.shadowBlur ?? 6) / 20) * 100)}%, rgba(255,255,255,0.20) ${Math.round(((textEffects.shadowBlur ?? 6) / 20) * 100)}%, rgba(255,255,255,0.20) 100%)`,
                      }}
                      className={cn('w-full', sliderClassName)}
                    />
                    <span className="text-[11.5px] font-sans font-medium text-white/85 text-right tabular-nums">
                      {textEffects.shadowBlur ?? 6}px
                    </span>
                  </div>
                  <div className="grid grid-cols-[76px_1fr_36px] items-center gap-2.5">
                    <span className="text-[11.5px] font-medium text-white/65 truncate">Khoảng cách</span>
                    <input
                      type="range"
                      aria-label="Khoảng cách bóng chữ"
                      min={0}
                      max={15}
                      value={textEffects.shadowOffset ?? 2}
                      onChange={(e) =>
                        updateTextEffects((prev) => ({ ...prev, shadowOffset: Number(e.target.value) }))
                      }
                      style={{
                        background: `linear-gradient(to right, #0A84FF 0%, #0A84FF ${Math.round(((textEffects.shadowOffset ?? 2) / 15) * 100)}%, rgba(255,255,255,0.20) ${Math.round(((textEffects.shadowOffset ?? 2) / 15) * 100)}%, rgba(255,255,255,0.20) 100%)`,
                      }}
                      className={cn('w-full', sliderClassName)}
                    />
                    <span className="text-[11.5px] font-sans font-medium text-white/85 text-right tabular-nums">
                      {textEffects.shadowOffset ?? 2}px
                    </span>
                  </div>
                  <div className="grid grid-cols-[76px_1fr_36px] items-center gap-2.5">
                    <span className="text-[11.5px] font-medium text-white/65 truncate">Góc đổ</span>
                    <input
                      type="range"
                      aria-label="Góc đổ bóng chữ"
                      min={0}
                      max={360}
                      value={textEffects.shadowAngle ?? 45}
                      onChange={(e) =>
                        updateTextEffects((prev) => ({ ...prev, shadowAngle: Number(e.target.value) }))
                      }
                      style={{
                        background: `linear-gradient(to right, #0A84FF 0%, #0A84FF ${Math.round(((textEffects.shadowAngle ?? 45) / 360) * 100)}%, rgba(255,255,255,0.20) ${Math.round(((textEffects.shadowAngle ?? 45) / 360) * 100)}%, rgba(255,255,255,0.20) 100%)`,
                      }}
                      className={cn('w-full', sliderClassName)}
                    />
                    <span className="text-[11.5px] font-sans font-medium text-white/85 text-right tabular-nums">
                      {textEffects.shadowAngle ?? 45}°
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Text Outline / Stroke Controls */}
          <div
            className={cn(
              'rounded-[14px] border px-3 py-2.5 transition-[background-color,border-color] duration-200 ease-spring',
              textEffects.strokeEnabled
                ? 'bg-white/[0.075] border-white/[0.12]'
                : 'bg-white/[0.045] border-white/[0.07]'
            )}
          >
            <div className="flex items-center justify-between font-semibold tracking-[-0.01em] text-white/95">
              <span>Viền chữ</span>
              <AppleSwitch
                checked={textEffects.strokeEnabled || false}
                onChange={(checked) => {
                  if (!checked) setIsStrokeColorOpen(false);
                  updateTextEffects((prev) => ({ ...prev, strokeEnabled: checked }));
                }}
                size="sm"
                title="Bật/tắt viền chữ"
              />
            </div>
            <div
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-240 ease-spring',
                textEffects.strokeEnabled
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0 pointer-events-none'
              )}
            >
              <div className="overflow-hidden">
                <div className="flex flex-col gap-2.5 pt-2.5 mt-2.5 border-t border-white/[0.08]">
                  <div className="grid grid-cols-[76px_1fr_36px] items-center gap-2.5">
                    <span className="text-[11.5px] font-medium text-white/65 truncate">Độ dày</span>
                    <input
                      type="range"
                      aria-label="Độ dày viền chữ"
                      min={1}
                      max={8}
                      value={textEffects.strokeWidth ?? 2}
                      onChange={(e) =>
                        updateTextEffects((prev) => ({ ...prev, strokeWidth: Number(e.target.value) }))
                      }
                      style={{
                        background: `linear-gradient(to right, #0A84FF 0%, #0A84FF ${Math.round((((textEffects.strokeWidth ?? 2) - 1) / 7) * 100)}%, rgba(255,255,255,0.20) ${Math.round((((textEffects.strokeWidth ?? 2) - 1) / 7) * 100)}%, rgba(255,255,255,0.20) 100%)`,
                      }}
                      className={cn('w-full', sliderClassName)}
                    />
                    <span className="text-[11.5px] font-sans font-medium text-white/85 text-right tabular-nums">
                      {textEffects.strokeWidth ?? 2}px
                    </span>
                  </div>

                  {/* Apple Dark Studio Stroke Color Trigger */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-white/65">Màu viền</span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setIsStrokeColorOpen((prev) => !prev)}
                      aria-expanded={isStrokeColorOpen}
                      aria-label="Chọn màu viền chữ"
                      className={cn(
                        'h-7 pl-2 pr-2 rounded-full flex items-center gap-2 transition-[background-color,transform] duration-180 ease-spring active:scale-[0.97] cursor-pointer',
                        isStrokeColorOpen
                          ? 'bg-white/[0.16]'
                          : 'bg-white/[0.08] hover:bg-white/[0.12]'
                      )}
                    >
                      <span
                        className="w-4 h-4 rounded-full border border-white/35 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)] shrink-0"
                        style={{ backgroundColor: activeStrokeHex }}
                      />
                      <span className="text-[11.5px] font-sans font-semibold text-white/90 tabular-nums uppercase tracking-[0.03em]">
                        {activeStrokeHex}
                      </span>
                      <SFChevronDown
                        size={9.5}
                        className={cn(
                          'text-white/55 transition-transform duration-200 ease-spring',
                          isStrokeColorOpen ? 'rotate-180 text-[#64D2FF]' : 'rotate-0'
                        )}
                      />
                    </button>
                  </div>

                  {/* Smooth Apple Spring Disclosure for Inline Dark Studio Color Spectrum */}
                  <div
                    className={cn(
                      'grid transition-[grid-template-rows,opacity] duration-240 ease-spring',
                      isStrokeColorOpen
                        ? 'grid-rows-[1fr] opacity-100'
                        : 'grid-rows-[0fr] opacity-0 pointer-events-none -mt-2.5'
                    )}
                  >
                    <div className="overflow-hidden">
                      <div className="pt-2.5 border-t border-white/[0.08]">
                        <AppleColorSpectrum
                          value={activeStrokeHex}
                          onChange={(hex) =>
                            updateTextEffects((prev) => ({ ...prev, strokeColor: hex }))
                          }
                          showSwatches
                          showHexRow
                          supportsEyeDropper={supportsEyeDropper}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Text Blur Controls */}
          <div
            className={cn(
              'rounded-[14px] border px-3 py-2.5 transition-[background-color,border-color] duration-200 ease-spring',
              textEffects.blurEnabled
                ? 'bg-white/[0.075] border-white/[0.12]'
                : 'bg-white/[0.045] border-white/[0.07]'
            )}
          >
            <div className="flex items-center justify-between font-semibold tracking-[-0.01em] text-white/95">
              <span>Làm mờ</span>
              <AppleSwitch
                checked={textEffects.blurEnabled || false}
                onChange={(checked) =>
                  updateTextEffects((prev) => ({
                    ...prev,
                    blurEnabled: checked,
                    blurRadius: checked ? Math.max(1, prev.blurRadius || 2) : prev.blurRadius,
                  }))
                }
                size="sm"
                title="Bật/tắt làm mờ chữ"
              />
            </div>
            <div
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-240 ease-spring',
                textEffects.blurEnabled
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0 pointer-events-none'
              )}
            >
              <div className="overflow-hidden">
                <div className="grid grid-cols-[76px_1fr_36px] items-center gap-2.5 pt-2.5 mt-2.5 border-t border-white/[0.08]">
                  <span className="text-[11.5px] font-medium text-white/65 truncate">Mức mờ</span>
                  <input
                    type="range"
                    aria-label="Mức làm mờ chữ"
                    min={1}
                    max={10}
                    value={effectiveBlur}
                    onChange={(e) =>
                      updateTextEffects((prev) => ({ ...prev, blurRadius: Number(e.target.value) }))
                    }
                    style={{
                      background: `linear-gradient(to right, #0A84FF 0%, #0A84FF ${blurPct}%, rgba(255,255,255,0.20) ${blurPct}%, rgba(255,255,255,0.20) 100%)`,
                    }}
                    className={cn('w-full', sliderClassName)}
                  />
                  <span className="text-[11.5px] font-sans font-medium text-white/85 text-right tabular-nums">
                    {effectiveBlur}px
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);

ImageEditorTextEffectsPopover.displayName = 'ImageEditorTextEffectsPopover';
