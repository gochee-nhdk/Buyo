import React, { useState, useRef, useEffect, useCallback, useLayoutEffect, useId, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { SFChevronDown, SFCheckmark, SFPlus } from 'sf-symbols-lib';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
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
  align?: 'start' | 'end' | 'center';
  popoverWidth?: number;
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
  align = 'start',
  popoverWidth,
}) => {
  const triggerId = useId();
  const listboxId = useId();
  const errorId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const loopCycleHeightRef = useRef<number>(0);
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);

  // Normalize options into AppleListboxOption[]
  const normalizedOptions = useMemo<AppleListboxOption[]>(
    () =>
      options.map((opt) =>
        typeof opt === 'string' ? { value: opt, label: opt } : opt
      ),
    [options]
  );

  const totalOptionCount = normalizedOptions.length + (customOptionLabel ? 1 : 0);

  // Floating coordinates for portaled popover (layout-shift & scroll safe)
  const coords = useAnchoredPopover({
    active: Boolean(usePortal && shouldRender),
    anchorEl: triggerRef.current,
    popoverWidth: (anchorW) =>
      typeof popoverWidth === 'number' ? popoverWidth : Math.max(compact ? 180 : 0, anchorW),
    preferredHeight: 232,
    align,
    gap: 6,
    margin: 8,
    onAnchorHidden: isOpen ? () => setIsOpen(false) : undefined,
  });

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
    if (!isOpen) return;
    const selectedIdx = isCustomSelected && customOptionLabel
      ? normalizedOptions.length
      : normalizedOptions.findIndex((opt) => opt.value === value);
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : (totalOptionCount > 0 ? 0 : -1));

    const rafId = requestAnimationFrame(() => {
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
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, infiniteLoop, isCustomSelected, customOptionLabel, normalizedOptions, value, totalOptionCount]);

  // Keep keyboard-highlighted option scrolled into view
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    const container = popoverRef.current;
    if (!container) return;
    const selector = infiniteLoop
      ? `[data-loop-middle="true"][data-option-index="${highlightedIndex}"], [data-custom-option-index="${highlightedIndex}"]`
      : `[data-option-index="${highlightedIndex}"], [data-custom-option-index="${highlightedIndex}"]`;
    const activeEl = container.querySelector<HTMLElement>(selector);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, highlightedIndex, infiniteLoop]);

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

  // Participate in modal Escape stack so closing listbox never closes parent drawer/dialog
  useDialogA11y({
    active: isOpen,
    isExiting,
    containerRef: popoverRef,
    onEscape: () => {
      setIsOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    },
    closeOnEsc: true,
    lockScroll: false,
    trapFocus: false,
    initialFocus: false,
    restoreFocus: false,
  });

  // Strip leading '+' and whitespace in O(n) so callers passing '+ ...' never render '+ + ...' next to <SFPlus />.
  const normalizedCustomLabel = (() => {
    if (!customOptionLabel) return '';
    let start = 0;
    while (start < customOptionLabel.length) {
      const ch = customOptionLabel.charCodeAt(start);
      if (ch === 43 || ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 160) {
        start += 1;
      } else {
        break;
      }
    }
    return customOptionLabel.slice(start);
  })();

  const selectedOption = normalizedOptions.find((opt) => opt.value === value);
  const displayLabel = isCustomSelected
    ? (normalizedCustomLabel || 'Nhập nhóm mới...')
    : (selectedOption ? selectedOption.label : value || placeholder);

  const handleSelectOption = useCallback((optValue: string) => {
    onChange(optValue);
    setIsOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, [onChange]);

  const handleSelectCustom = useCallback(() => {
    if (onSelectCustom) {
      onSelectCustom();
    }
    setIsOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, [onSelectCustom]);

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (totalOptionCount > 0) {
        setHighlightedIndex((prev) => (prev < 0 ? 0 : (prev + 1) % totalOptionCount));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (totalOptionCount > 0) {
        setHighlightedIndex((prev) => (prev <= 0 ? totalOptionCount - 1 : prev - 1));
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (totalOptionCount > 0) setHighlightedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (totalOptionCount > 0) setHighlightedIndex(totalOptionCount - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < normalizedOptions.length) {
        handleSelectOption(normalizedOptions[highlightedIndex].value);
      } else if (customOptionLabel && highlightedIndex === normalizedOptions.length) {
        handleSelectCustom();
      } else {
        setIsOpen(false);
      }
    } else if (e.key === 'Tab') {
      setIsOpen(false);
    }
  };

  const activeDescendantId =
    isOpen && highlightedIndex >= 0 ? `${listboxId}-opt-${highlightedIndex}` : undefined;

  const popoverContent = shouldRender && (!usePortal || Boolean(coords)) ? (
    <div
      id={listboxId}
      ref={popoverRef}
      role="listbox"
      aria-label={label || placeholder}
      style={
        usePortal && coords
          ? {
              position: 'fixed',
              top: coords.placement === 'bottom' ? `${coords.top}px` : 'auto',
              bottom: coords.placement === 'top' ? `${coords.bottom}px` : 'auto',
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
              zIndex: zIndexTokens.picker,
              transformOrigin: `${coords.originX} ${coords.originY}`,
            }
          : undefined
      }
      className={cn(
        !usePortal && 'absolute left-0 right-0 top-full mt-1.5 z-50',
        'flex flex-col overflow-hidden rounded-[18px] bg-white dark:bg-[#272733] border border-[rgba(15,23,42,0.10)] dark:border-white/[0.14] p-1.5 shadow-fm-popover dark:shadow-fm-popover-dark select-none text-left',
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
        className="relative flex-1 min-h-0 max-h-[232px] pb-1.5 scroll-pb-2 overflow-y-auto overscroll-contain scroll-py-1 flex flex-col gap-0.5 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {(infiniteLoop && normalizedOptions.length > 0 ? [0, 1, 2] : [1]).map((copyIdx) =>
          normalizedOptions.map((opt, optIdx) => {
            const isSelected = !isCustomSelected && opt.value === value;
            const isMiddleCopy = copyIdx === 1;
            const isHighlighted = isMiddleCopy && highlightedIndex === optIdx;
            return (
              <button
                key={infiniteLoop ? `${copyIdx}:${opt.value}` : opt.value}
                id={isMiddleCopy ? `${listboxId}-opt-${optIdx}` : undefined}
                type="button"
                role="option"
                aria-selected={isSelected}
                aria-hidden={infiniteLoop && !isMiddleCopy ? true : undefined}
                tabIndex={-1}
                data-option-index={isMiddleCopy ? optIdx : undefined}
                data-loop-start={infiniteLoop && optIdx === 0 ? String(copyIdx) : undefined}
                data-loop-middle={infiniteLoop && isMiddleCopy ? 'true' : undefined}
                onMouseEnter={() => {
                  if (isMiddleCopy) setHighlightedIndex(optIdx);
                }}
                onClick={() => handleSelectOption(opt.value)}
                className={cn(
                  'w-full shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-140 ease-spring cursor-pointer text-left',
                  isSelected
                    ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0066cc] dark:text-[#4da6ff] font-semibold'
                    : isHighlighted
                    ? 'bg-black/[0.06] dark:bg-white/[0.11] text-[#1d1d1f] dark:text-[#f5f5f7] font-medium'
                    : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] font-normal'
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-4 flex items-center justify-center shrink-0">
                    {isSelected && (
                      <SFCheckmark size={11.5} className="text-[#0066cc] dark:text-[#4da6ff]" />
                    )}
                  </span>
                  <span className="truncate">{opt.label}</span>
                </span>

                {typeof opt.count === 'number' && (
                  <span
                    className={cn(
                      'text-[11.5px] tabular-nums min-w-[20px] text-right shrink-0',
                      isSelected
                        ? 'text-[#0066cc] dark:text-[#4da6ff] font-semibold'
                        : 'text-[#6e6e73] dark:text-[#98989f] font-medium'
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

      {/* Custom Option: "Nhập nhóm mới..." */}
      {customOptionLabel && (
        <div className="border-t border-black/[0.06] dark:border-white/[0.08] pt-1 mt-1">
          <button
            id={`${listboxId}-opt-${normalizedOptions.length}`}
            type="button"
            role="option"
            aria-selected={isCustomSelected}
            tabIndex={-1}
            data-custom-option-index={normalizedOptions.length}
            onMouseEnter={() => setHighlightedIndex(normalizedOptions.length)}
            onClick={handleSelectCustom}
            className={cn(
              'w-full flex items-center gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-140 ease-spring cursor-pointer text-left',
              isCustomSelected
                ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0066cc] dark:text-[#4da6ff] font-semibold'
                : highlightedIndex === normalizedOptions.length
                ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.16] text-[#0066cc] dark:text-[#4da6ff] font-medium'
                : 'text-[#0066cc] dark:text-[#4da6ff] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/[0.14] font-medium'
            )}
          >
            <span className="w-4 flex items-center justify-center shrink-0">
              <SFPlus size={12} />
            </span>
            <span className="truncate">{normalizedCustomLabel || customOptionLabel}</span>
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
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cn(
          'group w-full min-h-[44px] sm:min-h-0 flex items-center justify-between text-[16px] sm:text-sm font-medium active:scale-[0.98] transition-[transform,background-color,border-color,color] duration-hover ease-spring text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
          compact ? 'px-3 py-1.5 rounded-control text-[12.5px]' : 'px-3.5 py-2.5 rounded-control',
          disabled
            ? 'opacity-40 cursor-not-allowed bg-fm-parchment dark:bg-white/5 border-black/10 dark:border-white/10 text-[#6e6e73] dark:text-[#8e8e93]'
            : 'cursor-pointer border bg-[var(--fm-surface-input)] text-fm-textPrimary shadow-2xs',
          !disabled && isOpen
            ? 'border-[#0071e3] dark:border-[#2997ff] ring-2 ring-[#0071e3]/20 dark:ring-[#2997ff]/25'
            : !disabled && 'border-black/10 dark:border-white/12 hover:border-black/20 dark:hover:border-white/25',
          error ? 'border-[#d70015] dark:border-[#ff6961] focus-visible:ring-[#d70015]/40' : '',
          triggerClassName
        )}
      >
        <span className={cn('truncate', !value && !isCustomSelected && 'text-[#6e6e73] dark:text-[#98989f]')}>
          {displayLabel}
        </span>

        <div
          className={cn(
            'flex items-center gap-1.5 ml-2 shrink-0 text-current transition-opacity duration-hover ease-spring',
            isOpen ? 'opacity-100' : 'opacity-65 group-hover:opacity-100'
          )}
        >
          <SFChevronDown
            size={compact ? 11.5 : 13}
            className={cn(
              'transition-[transform,color] duration-modal ease-spring',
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
        <p id={errorId} role="alert" className="text-[11.5px] text-[#d70015] dark:text-[#ff6961] font-medium mt-1">
          {error}
        </p>
      )}
    </div>
  );
};
