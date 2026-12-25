import React, { useEffect, useRef, useState } from 'react';
import { SFEyedropper } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';

export interface HsvColor {
  /** Hue in [0, 360) */
  h: number;
  /** Saturation in [0, 1] */
  s: number;
  /** Value (brightness) in [0, 1] */
  v: number;
}

const STROKE_QUICK_SWATCHES = [
  { name: 'Đen', hex: '#000000' },
  { name: 'Trắng', hex: '#FFFFFF' },
  { name: 'Đỏ', hex: '#EF4444' },
  { name: 'Cam', hex: '#F97316' },
  { name: 'Vàng', hex: '#FACC15' },
  { name: 'Xanh lá', hex: '#22C55E' },
  { name: 'Xanh dương', hex: '#0A84FF' },
  { name: 'Tím', hex: '#AF52DE' },
];

export function normalizeHex(input: string, fallback = '#000000'): string {
  const cleaned = input.trim().replace(/^#/, '').replace(/[^0-9A-Fa-f]/g, '');
  if (cleaned.length === 6) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (cleaned.length === 3) {
    return `#${cleaned[0]}${cleaned[0]}${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}`.toUpperCase();
  }
  return fallback;
}

export function hexToHsv(hex: string, prevHue = 0): HsvColor {
  const norm = normalizeHex(hex, '#000000');
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = prevHue;
  if (delta > 0) {
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2);
    } else {
      h = 60 * ((r - g) / delta + 4);
    }
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : delta / max;
  const v = max;

  return { h, s, v };
}

export function hsvToHex({ h, s, v }: HsvColor): string {
  const clampedH = ((h % 360) + 360) % 360;
  const clampedS = Math.max(0, Math.min(1, s));
  const clampedV = Math.max(0, Math.min(1, v));

  const c = clampedV * clampedS;
  const x = c * (1 - Math.abs(((clampedH / 60) % 2) - 1));
  const m = clampedV - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (clampedH < 60) {
    [r1, g1, b1] = [c, x, 0];
  } else if (clampedH < 120) {
    [r1, g1, b1] = [x, c, 0];
  } else if (clampedH < 180) {
    [r1, g1, b1] = [0, c, x];
  } else if (clampedH < 240) {
    [r1, g1, b1] = [0, x, c];
  } else if (clampedH < 300) {
    [r1, g1, b1] = [x, 0, c];
  } else {
    [r1, g1, b1] = [c, 0, x];
  }

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

interface AppleColorSpectrumProps {
  value: string;
  onChange: (hex: string) => void;
  showSwatches?: boolean;
  showHexRow?: boolean;
  supportsEyeDropper?: boolean;
  className?: string;
}

export const AppleColorSpectrum: React.FC<AppleColorSpectrumProps> = ({
  value,
  onChange,
  showSwatches = true,
  showHexRow = true,
  supportsEyeDropper = false,
  className,
}) => {
  const normalizedValue = normalizeHex(value, '#000000');
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(normalizedValue, 0));
  const [hexDraft, setHexDraft] = useState<string>(() => normalizedValue.slice(1));
  const [draggingTarget, setDraggingTarget] = useState<'sv' | 'hue' | null>(null);

  const svPadRef = useRef<HTMLDivElement | null>(null);
  const hueTrackRef = useRef<HTMLDivElement | null>(null);
  const hsvRef = useRef<HsvColor>(hsv);
  hsvRef.current = hsv;

  // Keep internal HSV & HEX draft in sync when prop changes externally (preserve hue on black/white)
  useEffect(() => {
    const currentHex = hsvToHex(hsvRef.current);
    if (currentHex !== normalizedValue) {
      setHsv((prev) => hexToHsv(normalizedValue, prev.h));
    }
    setHexDraft(normalizedValue.slice(1));
  }, [normalizedValue]);

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svPadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    const next: HsvColor = { h: hsvRef.current.h, s, v };
    hsvRef.current = next;
    setHsv(next);
    const nextHex = hsvToHex(next);
    setHexDraft(nextHex.slice(1));
    onChange(nextHex);
  };

  const updateHueFromPointer = (clientX: number) => {
    const el = hueTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;

    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const h = ratio >= 1 ? 359.9 : ratio * 360;
    const next: HsvColor = { ...hsvRef.current, h };
    hsvRef.current = next;
    setHsv(next);
    const nextHex = hsvToHex(next);
    setHexDraft(nextHex.slice(1));
    onChange(nextHex);
  };

  const handleSvPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingTarget('sv');
    updateSvFromPointer(e.clientX, e.clientY);
  };

  const handleSvPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTarget !== 'sv') return;
    e.preventDefault();
    updateSvFromPointer(e.clientX, e.clientY);
  };

  const handleHuePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingTarget('hue');
    updateHueFromPointer(e.clientX);
  };

  const handleHuePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTarget !== 'hue') return;
    e.preventDefault();
    updateHueFromPointer(e.clientX);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTarget) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDraggingTarget(null);
    }
  };

  const pureHueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const activeHex = hsvToHex(hsv);

  return (
    <div
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
      className={cn('flex flex-col gap-2.5 select-none', className)}
    >
      {/* 2D Saturation / Brightness Spectrum Pad */}
      <div
        ref={svPadRef}
        role="slider"
        aria-label="Bảng quang phổ màu sắc"
        aria-valuetext={activeHex}
        tabIndex={0}
        onPointerDown={handleSvPointerDown}
        onPointerMove={handleSvPointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        className="relative w-full h-[116px] rounded-[12px] overflow-hidden cursor-crosshair touch-none ring-1 ring-inset ring-white/16 shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)]"
        style={{
          backgroundColor: pureHueHex,
          backgroundImage:
            'linear-gradient(to top, #000000 0%, rgba(0,0,0,0) 100%), linear-gradient(to right, #FFFFFF 0%, rgba(255,255,255,0) 100%)',
        }}
      >
        <span
          className={cn(
            'absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-[2px] border-white pointer-events-none shadow-[0_2px_8px_rgba(0,0,0,0.65),0_0_0_1px_rgba(0,0,0,0.3)] transition-transform duration-150 ease-spring',
            draggingTarget === 'sv' ? 'scale-125' : 'scale-100'
          )}
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: activeHex,
          }}
        />
      </div>

      {/* Apple Rainbow Hue Slider */}
      <div
        ref={hueTrackRef}
        role="slider"
        aria-label="Thanh chọn tông màu (Hue)"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        tabIndex={0}
        onPointerDown={handleHuePointerDown}
        onPointerMove={handleHuePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        className="relative w-full h-3.5 rounded-full cursor-pointer touch-none ring-1 ring-inset ring-white/18 shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)]"
        style={{
          background:
            'linear-gradient(to right, #FF0000 0%, #FFFF00 17%, #00FF00 33%, #00FFFF 50%, #0000FF 67%, #FF00FF 83%, #FF0000 100%)',
        }}
      >
        <span
          className={cn(
            'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-[2px] border-white pointer-events-none shadow-[0_2px_6px_rgba(0,0,0,0.6),0_0_0_1px_rgba(0,0,0,0.28)] transition-transform duration-150 ease-spring',
            draggingTarget === 'hue' ? 'scale-120' : 'scale-100'
          )}
          style={{
            left: `${(hsv.h / 360) * 100}%`,
            backgroundColor: pureHueHex,
          }}
        />
      </div>

      {/* Quick Curated Swatches */}
      {showSwatches && (
        <div className="grid grid-cols-8 gap-1.5 pt-0.5 animate-in fade-in duration-150">
          {STROKE_QUICK_SWATCHES.map((swatch) => {
            const isSelected = normalizedValue === swatch.hex;
            return (
              <button
                key={swatch.hex}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onChange(swatch.hex)}
                aria-label={`Chọn màu ${swatch.name}`}
                aria-pressed={isSelected}
                title={swatch.name}
                className={cn(
                  'w-5 h-5 rounded-full border transition-[transform,border-color] duration-150 ease-spring hover:scale-110 active:scale-90 cursor-pointer mx-auto',
                  isSelected
                    ? 'border-white ring-[2px] ring-[#0A84FF] ring-offset-[1.5px] ring-offset-[#1c1c1e]'
                    : swatch.hex === '#000000'
                    ? 'border-white/35 hover:border-white/70'
                    : 'border-white/20 hover:border-white/60'
                )}
                style={{ backgroundColor: swatch.hex }}
              />
            );
          })}
        </div>
      )}

      {/* Live Preview + HEX Input + Native Eyedropper */}
      {showHexRow && (
        <div className="flex items-center gap-2 pt-0.5 animate-in fade-in duration-150">
          <span
            className="w-7 h-7 rounded-[9px] shrink-0 border border-white/25 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]"
            style={{ backgroundColor: activeHex }}
            title={`Màu hiện tại: ${activeHex}`}
          />

          <label className="flex-1 flex items-center gap-1 h-7 px-2.5 rounded-[9px] bg-white/[0.08] border border-white/12 focus-within:border-[#0A84FF] focus-within:bg-white/[0.12] focus-within:ring-2 focus-within:ring-[#0A84FF]/28 transition-[background-color,border-color] duration-180 ease-spring cursor-text">
            <span className="text-[11.5px] font-sans font-semibold text-white/50 select-none">#</span>
            <input
              type="text"
              aria-label="Nhập mã màu HEX"
              maxLength={6}
              value={hexDraft}
              onChange={(e) => {
                const cleaned = e.target.value.replace(/[^0-9A-Fa-f]/g, '').toUpperCase().slice(0, 6);
                setHexDraft(cleaned);
                if (cleaned.length === 6) {
                  onChange(`#${cleaned}`);
                } else if (cleaned.length === 3) {
                  onChange(normalizeHex(cleaned));
                }
              }}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => setHexDraft(normalizedValue.slice(1))}
              className="!border-0 !p-0 !m-0 !bg-transparent !shadow-none !ring-0 !outline-none appearance-none w-full h-5 leading-none text-[12px] font-sans font-semibold tabular-nums uppercase tracking-[0.04em] text-white placeholder:text-white/30"
              placeholder="000000"
            />
          </label>

          {supportsEyeDropper && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={async () => {
                try {
                  type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex?: string }> };
                  const EyeDropperApi = (window as Window & { EyeDropper?: EyeDropperCtor }).EyeDropper;
                  if (!EyeDropperApi) return;
                  const eyeDropper = new EyeDropperApi();
                  const result = await eyeDropper.open();
                  if (result?.sRGBHex) {
                    onChange(result.sRGBHex.toUpperCase());
                  }
                } catch {
                  // User cancelled eyedropper
                }
              }}
              aria-label="Hút màu từ màn hình"
              title="Hút màu từ màn hình"
              className="w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0 bg-white/[0.08] hover:bg-white/[0.16] border border-white/12 text-[#5AC8FA] active:scale-92 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
            >
              <SFEyedropper size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
