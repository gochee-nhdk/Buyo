import React, { useState, useRef, useEffect, useCallback, useLayoutEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { SFChevronDown, SFCheckmark, SFPlus } from 'sf-symbols-lib';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { zIndexTokens } from '@/lib/designTokens';

export interface AppleListboxOption {
  value: string;
  label: string;
  count?: number;
}

export interface AppleListboxProps {
  label?: string;
  /** @deprecated Header in popover removed per macOS HIG */
  headerTitle?: string;
  /** @deprecated Header in popover removed per macOS HIG */
  headerCountLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: (AppleListboxOption | string)[];
  customOptionLabel?: string;
  isCustomSelected?: boolean;
  onSelectCustom?: () => void;
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
  compact?: boolean;
  disabled?: boolean;
  error?: string;
  usePortal?: boolean;
  infiniteLoop?: boolean;
}

export const AppleListbox: React.FC<AppleListboxProps> = ({
  label,
  headerTitle: _headerTitle,
  headerCountLabel: _headerCountLabel,
  value,
  onChange,
  options,
  customOptionLabel,
  isCustomSelected = false,
  onSelectCustom,
  placeholder = 'Chọn phân nhóm...',
  className,
  triggerClassName,
  compact = false,
  disabled = false,
  error,
  usePortal = true,
  infiniteLoop = false,
}) => {
  const triggerId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const loopCycleHeightRef = useRef<number>(0);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);

  // Floating coordinates for portaled popover
  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  // Normalize options into AppleListboxOption[]
  const normalizedOptions: AppleListboxOption[] = options.map((opt) =>
    typeof opt === 'string' ? { value: opt, label: opt } : opt
  );

  const updateCoords = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const estimatedH = 240;

    const spaceBelow = viewportH - rect.bottom;
    const spaceAbove = rect.top;

    let placement: 'bottom' | 'top' = 'bottom';

    // If space below is not enough for the listbox and space above is larger, place on top
    if (spaceBelow < estimatedH && spaceAbove > spaceBelow) {
      placement = 'top';
    }

    const popoverWidth = Math.max(compact ? 180 : 0, rect.width);

    setCoords({
      top: placement === 'bottom' ? rect.bottom + 6 : undefined,
      bottom: placement === 'top' ? viewportH - rect.top + 6 : undefined,
      left: Math.max(8, Math.min(viewportW - popoverWidth - 8, rect.left)),
      width: popoverWidth,
      placement,
    });
  }, [compact]);

  const handleLoopScroll = useCallback(() => {
    if (!infiniteLoop) return;
    const el = listRef.current;
    const oneCycle = loopCycleHeightRef.current;
    if (!el || oneCycle <= 0) return;
    while (el.scrollTop < oneCycle * 0.35) {
      el.scrollTop += oneCycle;
    }
    while (el.scrollTop >= oneCycle * 1.65) {
      el.scrollTop -= oneCycle;
    }
  }, [infiniteLoop]);

  useLayoutEffect(() => {
    if (isOpen) {
      updateCoords();
      requestAnimationFrame(() => {
        const listEl = listRef.current;
        if (!listEl) return;
        if (infiniteLoop) {
          const copy0 = listEl.querySelector<HTMLElement>('[data-loop-start="0"]');
          const copy1 = listEl.querySelector<HTMLElement>('[data-loop-start="1"]');
          if (copy0 && copy1) {
            loopCycleHeightRef.current = copy1.offsetTop - copy0.offsetTop;
          }
          const target =
            listEl.querySelector<HTMLElement>('[data-loop-middle="true"][aria-selected="true"]') ||
            copy1;
          if (target) {
            listEl.scrollTop = Math.max(0, target.offsetTop - (listEl.clientHeight - target.offsetHeight) / 2);
          }
          return;
        }
        const selected = listEl.querySelector<HTMLElement>('[aria-selected="true"]');
        if (selected) {
          listEl.scrollTop = Math.max(0, selected.offsetTop - (listEl.clientHeight - selected.offsetHeight) / 2);
        }
      });
    }
  }, [isOpen, updateCoords, infiniteLoop]);

  useEffect(() => {
    if (!isOpen) return;
    const handleScrollOrResize = () => {
      updateCoords();
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen, updateCoords]);

  // Close on click outside
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  const selectedOption = normalizedOptions.find((opt) => opt.value === value);
  const displayLabel = isCustomSelected
    ? (customOptionLabel || '+ Nhập nhóm mới...')
    : (selectedOption ? selectedOption.label : value || placeholder);

  const handleSelectOption = (optValue: string) => {
    onChange(optValue);
    setIsOpen(false);
  };

  const handleSelectCustom = () => {
    if (onSelectCustom) {
      onSelectCustom();
    }
    setIsOpen(false);
  };

  const popoverContent = shouldRender ? (
    <div
      ref={popoverRef}
      role="listbox"
      style={
        usePortal && coords
          ? {
              position: 'fixed',
              top: coords.placement === 'bottom' ? `${coords.top}px` : 'auto',
              bottom: coords.placement === 'top' ? `${coords.bottom}px` : 'auto',
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              zIndex: zIndexTokens.dialog,
              transformOrigin: coords.placement === 'top' ? 'bottom center' : 'top center',
            }
          : undefined
      }
      className={cn(
        !usePortal && 'absolute left-0 right-0 top-full mt-1.5 z-50',
        'rounded-[18px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.14] p-1.5 shadow-[0_18px_44px_-8px_rgba(0,0,0,0.18),0_4px_14px_rgba(0,0,0,0.06),inset_0_1px_0.5px_rgba(255,255,255,0.9)] dark:shadow-[0_22px_54px_-8px_rgba(0,0,0,0.68),0_6px_18px_rgba(0,0,0,0.35),inset_0_1px_0.5px_rgba(255,255,255,0.12)] select-none text-left',
        isExiting
          ? coords?.placement === 'top'
            ? 'apple-picker-close-up pointer-events-none'
            : 'apple-picker-close pointer-events-none'
          : coords?.placement === 'top'
          ? 'apple-picker-open-up pointer-events-auto'
          : 'apple-picker-open pointer-events-auto'
      )}
    >
      {/* Scrollable Items List */}
      <div
        ref={listRef}
        onScroll={infiniteLoop ? handleLoopScroll : undefined}
        className="relative max-h-56 overflow-y-auto overscroll-contain flex flex-col gap-0.5 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {(infiniteLoop && normalizedOptions.length > 0 ? [0, 1, 2] : [1]).map((copyIdx) =>
          normalizedOptions.map((opt, optIdx) => {
            const isSelected = !isCustomSelected && opt.value === value;
            const isMiddleCopy = copyIdx === 1;
            return (
              <button
                key={infiniteLoop ? `${copyIdx}:${opt.value}` : opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                aria-hidden={infiniteLoop && !isMiddleCopy ? true : undefined}
                tabIndex={infiniteLoop && !isMiddleCopy ? -1 : undefined}
                data-loop-start={infiniteLoop && optIdx === 0 ? String(copyIdx) : undefined}
                data-loop-middle={infiniteLoop && isMiddleCopy ? 'true' : undefined}
                onClick={() => handleSelectOption(opt.value)}
                className={cn(
                  'w-full shrink-0 flex items-center justify-between gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-140 ease-spring cursor-pointer text-left',
                  isSelected
                    ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0071e3] dark:text-[#2997ff] font-semibold'
                    : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] font-normal'
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-4 flex items-center justify-center shrink-0">
                    {isSelected && (
                      <SFCheckmark size={11.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                    )}
                  </span>
                  <span className="truncate">{opt.label}</span>
                </span>

                {typeof opt.count === 'number' && (
                  <span
                    className={cn(
                      'text-[11.5px] tabular-nums min-w-[20px] text-right shrink-0',
                      isSelected
                        ? 'text-[#0071e3]/85 dark:text-[#2997ff]/90 font-semibold'
                        : 'text-[#86868b] dark:text-[#98989f] font-medium'
                    )}
                  >
                    {opt.count}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Custom Option: "+ Nhập nhóm mới..." */}
      {customOptionLabel && (
        <div className="border-t border-black/[0.06] dark:border-white/[0.08] pt-1 mt-1">
          <button
            type="button"
            onClick={handleSelectCustom}
            className={cn(
              'w-full flex items-center gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-140 ease-spring cursor-pointer text-left',
              isCustomSelected
                ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0071e3] dark:text-[#2997ff] font-semibold'
                : 'text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/[0.14] font-medium'
            )}
          >
            <span className="w-4 flex items-center justify-center shrink-0">
              <SFPlus size={12} />
            </span>
            <span className="truncate">{customOptionLabel}</span>
          </button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className={cn('relative w-full select-none font-sans', compact && 'w-auto inline-block', className)}>
      {label && (
        <label htmlFor={triggerId} className="block text-[12px] font-semibold text-fm-textPrimary tracking-tight mb-1.5">
          {label}
        </label>
      )}

      {/* Trigger Capsule Button */}
      <button
        id={triggerId}
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setIsOpen((prev) => !prev);
        }}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-invalid={error ? 'true' : undefined}
        className={cn(
          'w-full min-h-[44px] sm:min-h-0 flex items-center justify-between text-sm font-medium active:scale-[0.98] transition-[transform,background-color,border-color] duration-hover ease-spring text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50',
          compact ? 'px-3 py-1.5 rounded-control text-[12.5px]' : 'px-3.5 py-2.5 rounded-control',
          disabled
            ? 'opacity-40 cursor-not-allowed bg-fm-parchment dark:bg-white/5 border-black/10 dark:border-white/10 text-fm-textTertiary'
            : 'cursor-pointer border bg-white dark:bg-[#1c1c1e] text-fm-textPrimary shadow-2xs',
          !disabled && isOpen
            ? 'border-[#0071e3] dark:border-[#2997ff] ring-2 ring-[#0071e3]/20 dark:ring-[#2997ff]/25'
            : !disabled && 'border-black/10 dark:border-white/12 hover:border-black/20 dark:hover:border-white/25',
          error ? 'border-macos-red focus-visible:ring-macos-red/30 focus-visible:shadow-[0_0_12px_rgba(255,56,60,0.25)]' : '',
          triggerClassName
        )}
      >
        <span className={cn('truncate', !value && !isCustomSelected && 'text-fm-textTertiary')}>
          {displayLabel}
        </span>

        <div className="flex items-center gap-1.5 ml-2 text-fm-textTertiary shrink-0">
          <SFChevronDown
            size={compact ? 11.5 : 13}
            className={cn(
              'transition-transform duration-modal ease-spring',
              isOpen && 'rotate-180 text-[#0071e3] dark:text-[#2997ff]'
            )}
          />
        </div>
      </button>

      {/* Popover rendering (Portaled or inline) */}
      {usePortal && typeof document !== 'undefined'
        ? createPortal(popoverContent, document.body)
        : popoverContent}

      {error && (
        <p className="text-[11px] text-[#FF383C] dark:text-[#FF4245] font-medium mt-1">
          {error}
        </p>
      )}
    </div>
  );
};
