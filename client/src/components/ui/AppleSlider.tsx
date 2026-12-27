import React, { useCallback, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export interface AppleSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  tone?: 'dark' | 'adaptive';
  'aria-label'?: string;
  'aria-valuetext'?: string;
  className?: string;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function snapToStep(val: number, min: number, max: number, step: number): number {
  const stepped = Math.round((val - min) / step) * step + min;
  const decimals = String(step).includes('.') ? String(step).split('.')[1].length : 0;
  return Number(clamp(stepped, min, max).toFixed(decimals));
}

export const AppleSlider: React.FC<AppleSliderProps> = React.memo(
  ({
    value,
    min,
    max,
    step = 1,
    onChange,
    disabled = false,
    tone = 'adaptive',
    'aria-label': ariaLabel,
    'aria-valuetext': ariaValueText,
    className,
  }) => {
    const trackRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState(false);

    const safeRange = max > min ? max - min : 1;
    const clampedValue = clamp(Number.isFinite(value) ? value : min, min, max);
    const pct = clamp(((clampedValue - min) / safeRange) * 100, 0, 100);

    const updateFromClientX = useCallback(
      (clientX: number) => {
        const track = trackRef.current;
        if (!track || disabled) return;
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
        const nextValue = snapToStep(min + ratio * safeRange, min, max, step);
        if (nextValue !== clampedValue) {
          onChange(nextValue);
        }
      },
      [clampedValue, disabled, max, min, onChange, safeRange, step]
    );

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (disabled) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setIsDragging(true);
        updateFromClientX(e.clientX);
      },
      [disabled, updateFromClientX]
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!isDragging || disabled) return;
        e.preventDefault();
        updateFromClientX(e.clientX);
      },
      [disabled, isDragging, updateFromClientX]
    );

    const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setIsDragging(false);
    }, []);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        const bigStep = Math.max(step, safeRange / 10);
        let next: number | null = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = clampedValue + step;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = clampedValue - step;
        else if (e.key === 'PageUp') next = clampedValue + bigStep;
        else if (e.key === 'PageDown') next = clampedValue - bigStep;
        else if (e.key === 'Home') next = min;
        else if (e.key === 'End') next = max;
        if (next !== null) {
          e.preventDefault();
          onChange(snapToStep(next, min, max, step));
        }
      },
      [clampedValue, disabled, max, min, onChange, safeRange, step]
    );

    const isDarkSurface = tone === 'dark';

    return (
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedValue}
        aria-valuetext={ariaValueText}
        aria-disabled={disabled || undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        className={cn(
          'group relative flex items-center w-full h-7 select-none touch-none cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#0a84ff]',
          disabled && 'opacity-40 cursor-not-allowed',
          className
        )}
      >
        {/* Track Background */}
        <div
          className={cn(
            'relative w-full h-1.5 rounded-full overflow-hidden',
            isDarkSurface
              ? 'bg-white/20'
              : 'bg-black/[0.10] dark:bg-white/[0.16]'
          )}
        >
          {/* Active Fill */}
          <div
            className={cn(
              'absolute inset-y-0 left-0 rounded-full will-change-transform',
              isDarkSurface ? 'bg-[#0a84ff]' : 'bg-[#0071e3] dark:bg-[#0a84ff]'
            )}
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Tactile Elevated Thumb */}
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.28),0_0_0_0.5px_rgba(0,0,0,0.08)] transition-transform duration-micro ease-spring transform-gpu',
            isDragging
              ? 'scale-[1.18] shadow-[0_2px_8px_rgba(0,113,227,0.38)]'
              : 'group-hover:scale-[1.10] group-active:scale-[1.16]'
          )}
          style={{ left: `${pct}%` }}
        />
      </div>
    );
  }
);

AppleSlider.displayName = 'AppleSlider';
